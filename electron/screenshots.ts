import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { app, clipboard, desktopCapturer, dialog, nativeImage, screen, shell } from 'electron';
import { resolveFfmpegPath } from './ffmpeg';
import { loadAppSettings } from './settings';
import type {
  RegionRect,
  ScreenshotBeautification,
  ScreenshotProject,
  ScreenshotSummary,
} from '../shared/types';

const execFileAsync = promisify(execFile);

export const DEFAULT_SCREENSHOT_BEAUTIFICATION: ScreenshotBeautification = {
  enabled: false, // Opens in crisp Raw Mode by default (1-click toggle to Beautify)
  backgroundType: 'aurora',
  gradientId: 'macos-sequoia',
  solidColor: '#F4F5F8',
  padding: 56,
  borderRadius: 16,
  shadowIntensity: 0.72,
  deviceFrame: 'none',
  deviceFrameTitle: 'Recordme Capture',
  aspectRatio: 'native',
};

const META_DIR_NAME = '.recodme-meta';
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
let customScreenshotsDirOverride: string | null = null;

export function setScreenshotStorageOverride(screenshotsDir?: string) {
  customScreenshotsDirOverride = (screenshotsDir || '').trim() || null;
}

export function getScreenshotsRoot(): string {
  const configured = customScreenshotsDirOverride ?? (loadAppSettings().storage?.screenshotsDir || '').trim();
  const root = configured || path.join(app.getPath('videos'), 'Recordme', 'Screenshots');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getScreenshotExportsRoot(): string {
  // Save edited screenshot exports directly in the Screenshots folder (or Exports if preferred)
  const root = getScreenshotsRoot();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function getMetaDir(root = getScreenshotsRoot()): string {
  const dir = path.join(root, META_DIR_NAME);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    // Hide the sidecar metadata folder on Windows so Explorer shows ONLY clean PNG screenshots!
    if (process.platform === 'win32') {
      execFile('attrib', ['+h', dir], () => {});
    }
  }
  return dir;
}

function getMetaPathForImage(imageFile: string): string {
  const parent = path.dirname(imageFile);
  const metaDir = getMetaDir(parent);
  return path.join(metaDir, `${path.basename(imageFile)}.json`);
}

function isLegacyFolderShot(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function buildUniquePngPath(name?: string, root = getScreenshotsRoot()): { id: string; imageFile: string; title: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const localStamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const id = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rawName = (name || `Recordme_${localStamp}`)
    .replace(/\.(png|jpe?g|webp)$/i, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .trim();
  const base = rawName || `Recordme_${localStamp}`;

  let candidate = path.join(root, `${base}.png`);
  let suffix = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(root, `${base}_${suffix}.png`);
    suffix++;
  }
  const title = path.basename(candidate, path.extname(candidate));
  return { id, imageFile: candidate, title };
}

export function createScreenshotFromPngBuffer(pngBuffer: Buffer, name?: string): ScreenshotProject {
  const img = nativeImage.createFromBuffer(pngBuffer);
  const size = img.getSize();
  const width = Math.max(1, size.width || 1280);
  const height = Math.max(1, size.height || 720);
  const { id, imageFile, title } = buildUniquePngPath(name);
  fs.writeFileSync(imageFile, pngBuffer);

  const now = new Date().toISOString();
  const shot: ScreenshotProject = {
    id,
    name: title,
    createdAt: now,
    updatedAt: now,
    folderPath: imageFile, // Flat PNG path (backward compatible with every Studio IPC!)
    imageFile,
    width,
    height,
    crop: null,
    annotations: [],
    beautification: { ...DEFAULT_SCREENSHOT_BEAUTIFICATION },
  };
  return saveScreenshot(shot);
}

export function saveScreenshot(shot: ScreenshotProject): ScreenshotProject {
  const updated: ScreenshotProject = {
    ...shot,
    updatedAt: new Date().toISOString(),
  };

  // Legacy folder-based .recodme-shot
  if (isLegacyFolderShot(updated.folderPath)) {
    fs.writeFileSync(
      path.join(updated.folderPath, 'shot.json'),
      JSON.stringify(updated, null, 2),
      'utf-8'
    );
    return updated;
  }

  // Flat ShareX-style PNG with hidden .recodme-meta/<file>.json sidecar
  const imgPath = updated.imageFile || updated.folderPath;
  if (imgPath && fs.existsSync(imgPath)) {
    updated.folderPath = imgPath;
    updated.imageFile = imgPath;
    const metaPath = getMetaPathForImage(imgPath);
    fs.writeFileSync(metaPath + '.tmp', JSON.stringify(updated, null, 2), 'utf-8');
    fs.renameSync(metaPath + '.tmp', metaPath);
  } else throw new Error('Screenshot file missing');
  return updated;
}

export function loadScreenshot(targetPath: string): ScreenshotProject | null {
  if (!targetPath || !fs.existsSync(targetPath)) return null;

  // 1. Legacy .recodme-shot folder
  if (isLegacyFolderShot(targetPath)) {
    const file = path.join(targetPath, 'shot.json');
    if (!fs.existsSync(file)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as ScreenshotProject;
      parsed.folderPath = targetPath;
      if (!fs.existsSync(parsed.imageFile)) {
        const candidate = path.join(targetPath, 'raw.png');
        if (fs.existsSync(candidate)) parsed.imageFile = candidate;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  // 2. Flat image file (.png/.jpg/.webp) with optional hidden .recodme-meta sidecar
  const ext = path.extname(targetPath).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) return null;

  const metaPath = getMetaPathForImage(targetPath);
  if (fs.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ScreenshotProject;
      parsed.folderPath = targetPath;
      parsed.imageFile = targetPath;
      return parsed;
    } catch {
      return null; // never reveal a source if redaction metadata is corrupt
    }
  }

  try {
    const stat = fs.statSync(targetPath);
    const img = nativeImage.createFromPath(targetPath);
    const sz = img.getSize();
    const title = path.basename(targetPath, ext);
    return {
      id: `shot-flat-${Buffer.from(path.basename(targetPath)).toString('hex').slice(0, 12)}`,
      name: title,
      createdAt: stat.birthtime.toISOString(),
      updatedAt: stat.mtime.toISOString(),
      folderPath: targetPath,
      imageFile: targetPath,
      width: Math.max(1, sz.width || 1280),
      height: Math.max(1, sz.height || 720),
      crop: null,
      annotations: [],
      beautification: { ...DEFAULT_SCREENSHOT_BEAUTIFICATION },
    };
  } catch {
    return null;
  }
}

function getFolderSizeBytes(dirPath: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile()) total += fs.statSync(full).size;
      else if (entry.isDirectory()) total += getFolderSizeBytes(full);
    }
  } catch {
    // ignore transient errors
  }
  return total;
}

export function listScreenshots(): ScreenshotSummary[] {
  const root = getScreenshotsRoot();
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const results: ScreenshotSummary[] = [];

  for (const entry of entries) {
    if (entry.name === 'Exports' || entry.name === META_DIR_NAME) continue;
    const fullPath = path.join(root, entry.name);

    if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      const shot = loadScreenshot(fullPath);
      if (!shot) continue;
      let sizeBytes = 0;
      try {
        sizeBytes = fs.statSync(fullPath).size;
      } catch {
        // ignore
      }
      results.push({
        id: shot.id,
        name: shot.name,
        folderPath: shot.folderPath,
        imageFile: shot.imageFile,
        updatedAt: shot.updatedAt,
        width: shot.width,
        height: shot.height,
        sizeBytes,
      });
    } else if (entry.isDirectory()) {
      // Legacy .recodme-shot folder support
      const shot = loadScreenshot(fullPath);
      if (!shot) continue;
      results.push({
        id: shot.id,
        name: shot.name,
        folderPath: shot.folderPath,
        imageFile: shot.imageFile,
        updatedAt: shot.updatedAt,
        width: shot.width,
        height: shot.height,
        sizeBytes: getFolderSizeBytes(fullPath),
      });
    }
  }
  return results.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function renameScreenshotOnDisk(targetPath: string, newName: string): ScreenshotProject | null {
  const shot = loadScreenshot(targetPath);
  if (!shot) return null;
  const cleaned = newName.trim();
  if (!cleaned) return shot;

  // Legacy folder
  if (isLegacyFolderShot(targetPath)) {
    shot.name = cleaned;
    return saveScreenshot(shot);
  }

  // Flat PNG: actually rename the visible file + sidecar so Explorer matches!
  const ext = path.extname(targetPath) || '.png';
  const safeBase = cleaned.replace(/[<>:"/\\|?*]/g, '-').trim();
  if (!safeBase) return shot;
  const dir = path.dirname(targetPath);
  const oldMeta = getMetaPathForImage(targetPath);
  let nextPath = path.join(dir, `${safeBase}${ext}`);
  if (nextPath.toLowerCase() !== targetPath.toLowerCase() && fs.existsSync(nextPath)) {
    nextPath = path.join(dir, `${safeBase}_${Date.now().toString().slice(-4)}${ext}`);
  }
  if (nextPath !== targetPath) {
    try {
      fs.renameSync(targetPath, nextPath);
      if (fs.existsSync(oldMeta)) {
        fs.rmSync(oldMeta, { force: true });
      }
    } catch {
      nextPath = targetPath;
    }
  }
  shot.name = cleaned;
  shot.folderPath = nextPath;
  shot.imageFile = nextPath;
  return saveScreenshot(shot);
}

export function duplicateScreenshot(targetPath: string): ScreenshotProject | null {
  const orig = loadScreenshot(targetPath);
  if (!orig || !fs.existsSync(orig.imageFile)) return null;
  const { id, imageFile: destFile, title } = buildUniquePngPath(`${orig.name} Copy`);
  fs.copyFileSync(orig.imageFile, destFile);
  const now = new Date().toISOString();
  const cloned: ScreenshotProject = {
    ...orig,
    id,
    name: title,
    createdAt: now,
    updatedAt: now,
    folderPath: destFile,
    imageFile: destFile,
  };
  return saveScreenshot(cloned);
}

export async function deleteScreenshot(targetPath: string): Promise<boolean> {
  const root = path.resolve(getScreenshotsRoot());
  const target = path.resolve(targetPath);
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) {
    return false;
  }

  const isLegacyDir = isLegacyFolderShot(target);
  const metaPath = isLegacyDir ? null : getMetaPathForImage(target);

  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
      if (!fs.existsSync(target)) {
        if (metaPath && fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
        return true;
      }
    } catch {
      if (attempt === 11) {
        try {
          await shell.trashItem(target);
          if (metaPath && fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
          return !fs.existsSync(target);
        } catch {
          return false;
        }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  return !fs.existsSync(target);
}

/**
 * 1-click converter that flattens legacy `.recodme-shot` folders into clean visible `.png` files
 * right in the Screenshots folder while preserving all non-destructive Paint edits in `.recodme-meta/`.
 */
export function flattenLegacyScreenshotFolders(): { migrated: number; failed: number } {
  const root = getScreenshotsRoot();
  const entries = fs.readdirSync(root, { withFileTypes: true });
  let migrated = 0;
  let failed = 0;

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'Exports' || entry.name === META_DIR_NAME) continue;
    const legacyDir = path.join(root, entry.name);
    const shot = loadScreenshot(legacyDir);
    if (!shot || !fs.existsSync(shot.imageFile)) continue;
    try {
      const { imageFile: flatPng } = buildUniquePngPath(shot.name, root);
      fs.copyFileSync(shot.imageFile, flatPng);
      const nextShot: ScreenshotProject = {
        ...shot,
        folderPath: flatPng,
        imageFile: flatPng,
      };
      saveScreenshot(nextShot);
      fs.rmSync(legacyDir, { recursive: true, force: true });
      migrated++;
    } catch {
      failed++;
    }
  }

  return { migrated, failed };
}

/**
 * Grab a crisp single-frame PNG on Windows using bundled FFmpeg gdigrab (cursor-free by default),
 * with automatic fallback to Electron desktopCapturer for Window capture or non-interactive desktops.
 */
async function tryFfmpegGdigrabPng(
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  hideCursor: boolean
): Promise<Buffer | null> {
  if (process.platform !== 'win32') return null;
  const tmpPng = path.join(app.getPath('temp'), `recodme-snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
  try {
    const ffmpeg = resolveFfmpegPath();
    await execFileAsync(ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'gdigrab',
      '-draw_mouse',
      hideCursor ? '0' : '1',
      '-offset_x',
      String(Math.round(offsetX)),
      '-offset_y',
      String(Math.round(offsetY)),
      '-video_size',
      `${Math.max(16, Math.round(width))}x${Math.max(16, Math.round(height))}`,
      '-i',
      'desktop',
      '-frames:v',
      '1',
      tmpPng,
    ]);
    if (fs.existsSync(tmpPng)) {
      const buf = fs.readFileSync(tmpPng);
      fs.rmSync(tmpPng, { force: true });
      if (buf.length > 100) return buf;
    }
  } catch {
    try {
      fs.rmSync(tmpPng, { force: true });
    } catch {
      // ignore
    }
  }
  return null;
}

export interface FrozenDisplayCapture {
  image: Electron.NativeImage;
  previewDataUrl: string;
  display: Electron.Display;
  physWidth: number;
  physHeight: number;
}

/**
 * Ultra-fast freeze-frame capture of a full display into RAM.
 * Freezes hover menus, dropdowns, and videos instantaneously BEFORE showing the snip crosshair,
 * and encodes a fast JPEG preview while keeping the full lossless NativeImage in RAM for <5ms cropping!
 */
export async function captureFrozenDisplay(displayId?: number): Promise<FrozenDisplayCapture> {
  const displays = screen.getAllDisplays();
  const cursorPt = screen.getCursorScreenPoint();
  const disp =
    (displayId ? displays.find((d) => d.id === displayId) : undefined) ||
    screen.getDisplayNearestPoint(cursorPt) ||
    screen.getPrimaryDisplay();

  const scale = disp.scaleFactor || 1;
  const physW = Math.round(disp.bounds.width * scale);
  const physH = Math.round(disp.bounds.height * scale);
  const physX = Math.round(disp.bounds.x * scale);
  const physY = Math.round(disp.bounds.y * scale);

  // 1. Primary ultra-fast in-process desktopCapturer (~40-70ms, zero child process spawn!)
  let image: Electron.NativeImage | null = null;
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.max(physW, 1920), height: Math.max(physH, 1080) },
      fetchWindowIcons: false,
    });
    const matched = sources.find((s) => String(disp.id) === s.display_id) || sources[0];
    if (matched && !matched.thumbnail.isEmpty()) {
      image = matched.thumbnail;
    }
  } catch {
    // fall through to FFmpeg gdigrab
  }

  // 2. Fallback to bundled FFmpeg gdigrab if desktopCapturer unavailable
  if (!image || image.isEmpty()) {
    const buf = await tryFfmpegGdigrabPng(physX, physY, physW, physH, true);
    if (buf) {
      image = nativeImage.createFromBuffer(buf);
    }
  }

  if (!image || image.isEmpty()) {
    throw new Error('Could not freeze display frame for quick screenshot.');
  }

  const sz = image.getSize();
  // Fast JPEG preview for instant IPC transfer & 60fps canvas paint; lossless NativeImage stays in RAM!
  const previewDataUrl = `data:image/jpeg;base64,${image.toJPEG(92).toString('base64')}`;

  return {
    image,
    previewDataUrl,
    display: disp,
    physWidth: sz.width,
    physHeight: sz.height,
  };
}

/**
 * Losslessly crops the frozen display NativeImage in <5ms, copies immediately to Windows Clipboard,
 * and persists the editable .recodme-shot project folder on disk.
 */
export function finalizeFrozenCrop(
  frozen: FrozenDisplayCapture,
  normRect: { nx: number; ny: number; nw: number; nh: number }
): { shot: ScreenshotProject; thumbDataUrl: string } {
  const sz = frozen.image.getSize();
  const x = Math.max(0, Math.min(sz.width - 4, Math.round(normRect.nx * sz.width)));
  const y = Math.max(0, Math.min(sz.height - 4, Math.round(normRect.ny * sz.height)));
  const width = Math.max(4, Math.min(sz.width - x, Math.round(normRect.nw * sz.width)));
  const height = Math.max(4, Math.min(sz.height - y, Math.round(normRect.nh * sz.height)));

  const cropped = frozen.image.crop({ x, y, width, height });
  // Instant zero-latency copy to Windows Clipboard!
  clipboard.writeImage(cropped);

  const shot = createScreenshotFromPngBuffer(cropped.toPNG());
  const thumb = cropped.resize({ width: Math.min(360, width) });
  const thumbDataUrl = `data:image/jpeg;base64,${thumb.toJPEG(85).toString('base64')}`;
  return { shot, thumbDataUrl };
}

export async function captureScreenshot(opts: {
  mode: 'screen' | 'region' | 'window';
  displayId?: number;
  region?: RegionRect;
  sourceId?: string;
  hideCursor?: boolean;
}): Promise<ScreenshotProject> {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const disp =
    opts.mode === 'region' && opts.region
      ? displays.find((d) => d.id === opts.region?.displayId) || primary
      : opts.displayId
        ? displays.find((d) => d.id === opts.displayId) || primary
        : primary;

  const scale = disp.scaleFactor || 1;
  const physDispX = Math.round(disp.bounds.x * scale);
  const physDispY = Math.round(disp.bounds.y * scale);
  const physDispW = Math.round(disp.bounds.width * scale);
  const physDispH = Math.round(disp.bounds.height * scale);
  const hideCursor = opts.hideCursor !== false;

  // 1. Try crisp cursor-free FFmpeg gdigrab first for Full Screen & Area captures
  if (opts.mode === 'screen') {
    const buf = await tryFfmpegGdigrabPng(physDispX, physDispY, physDispW, physDispH, hideCursor);
    if (buf) return createScreenshotFromPngBuffer(buf);
  } else if (opts.mode === 'region' && opts.region) {
    const logicalW = Math.max(1, opts.region.viewportWidth || disp.bounds.width);
    const logicalH = Math.max(1, opts.region.viewportHeight || disp.bounds.height);
    const nx = Math.max(0, Math.min(1, opts.region.x / logicalW));
    const ny = Math.max(0, Math.min(1, opts.region.y / logicalH));
    const nw = Math.max(0.01, Math.min(1 - nx, opts.region.width / logicalW));
    const nh = Math.max(0.01, Math.min(1 - ny, opts.region.height / logicalH));
    const pxX = physDispX + Math.round(nx * physDispW);
    const pxY = physDispY + Math.round(ny * physDispH);
    const pxW = Math.max(16, Math.round(nw * physDispW));
    const pxH = Math.max(16, Math.round(nh * physDispH));
    const buf = await tryFfmpegGdigrabPng(pxX, pxY, pxW, pxH, hideCursor);
    if (buf) return createScreenshotFromPngBuffer(buf);
  }

  // 2. Fallback / Window capture via Electron desktopCapturer at full physical resolution
  const sources = await desktopCapturer.getSources({
    types: opts.mode === 'window' ? ['window'] : ['screen'],
    thumbnailSize: { width: Math.max(physDispW, 1920), height: Math.max(physDispH, 1080) },
    fetchWindowIcons: false,
  });

  const picked = opts.mode === 'window'
    ? sources.find(s => s.id === opts.sourceId)
    : sources.find(s => s.display_id && String(disp.id) === s.display_id) ||
      (displays.length === 1 && sources.length === 1 ? sources[0] : sources[displays.indexOf(disp)]);

  if (!picked || picked.thumbnail.isEmpty()) {
    throw new Error('Could not capture screen image — no capture source available.');
  }

  let img = picked.thumbnail;
  if (opts.mode === 'region' && opts.region) {
    const sz = img.getSize();
    const logicalW = Math.max(1, opts.region.viewportWidth || disp.bounds.width);
    const logicalH = Math.max(1, opts.region.viewportHeight || disp.bounds.height);
    const cx = Math.max(0, Math.min(sz.width - 16, Math.round((opts.region.x / logicalW) * sz.width)));
    const cy = Math.max(0, Math.min(sz.height - 16, Math.round((opts.region.y / logicalH) * sz.height)));
    const cw = Math.max(16, Math.min(sz.width - cx, Math.round((opts.region.width / logicalW) * sz.width)));
    const ch = Math.max(16, Math.min(sz.height - cy, Math.round((opts.region.height / logicalH) * sz.height)));
    img = img.crop({ x: cx, y: cy, width: cw, height: ch });
  }

  return createScreenshotFromPngBuffer(
    img.toPNG(),
    opts.mode === 'window' && picked.name ? `${picked.name.slice(0, 42)} Shot` : undefined
  );
}

export async function importImageAsScreenshot(): Promise<ScreenshotProject | null> {
  const res = await dialog.showOpenDialog({
    title: 'Open Image in Recordme Paint Studio',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const srcPath = res.filePaths[0];
  const img = nativeImage.createFromPath(srcPath);
  if (img.isEmpty()) throw new Error('Selected file could not be decoded as an image.');
  const baseName = path.basename(srcPath, path.extname(srcPath));
  return createScreenshotFromPngBuffer(img.toPNG(), baseName);
}

export function createScreenshotFromClipboard(): ScreenshotProject | null {
  const img = clipboard.readImage();
  if (img.isEmpty()) return null;
  return createScreenshotFromPngBuffer(img.toPNG(), 'Clipboard Capture');
}

export function copyImageDataUrlToClipboard(dataUrl: string): boolean {
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return false;
  clipboard.writeImage(img);
  return true;
}

export async function exportScreenshotDataUrl(params: {
  dataUrl: string;
  baseName: string;
  format: 'png' | 'jpg' | 'webp';
  saveAs?: boolean;
}): Promise<{ outputPath: string } | null> {
  const safe =
    (params.baseName || 'recodme-screenshot').replace(/[^a-zA-Z0-9-_ ]/g, '').trim() || 'recodme-screenshot';
  const ext = params.format === 'jpg' ? 'jpg' : params.format === 'webp' ? 'webp' : 'png';
  let outPath = path.join(getScreenshotExportsRoot(), `${safe}-${Date.now()}.${ext}`);

  if (params.saveAs) {
    const picked = await dialog.showSaveDialog({
      title: 'Save Annotated Screenshot',
      defaultPath: outPath,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    outPath = picked.filePath;
  }

  const base64 = params.dataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  fs.writeFileSync(outPath, Buffer.from(base64, 'base64'));
  return { outputPath: outPath };
}
