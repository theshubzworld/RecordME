import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { app, clipboard, desktopCapturer, dialog, nativeImage, screen, shell } from 'electron';
import { resolveFfmpegPath } from './ffmpeg';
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
  deviceFrameTitle: 'Recodme Capture',
  aspectRatio: 'native',
};

export function getScreenshotsRoot(): string {
  const root = path.join(app.getPath('videos'), 'Recodme', 'Screenshots');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getScreenshotExportsRoot(): string {
  const root = path.join(getScreenshotsRoot(), 'Exports');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function createScreenshotFolder(name?: string): { id: string; folderPath: string; title: string } {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const id = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const safeName = (name || `Screenshot ${stamp}`).replace(/[<>:"/\\|?*]/g, '-').trim() || `Screenshot ${stamp}`;
  const folderPath = path.join(getScreenshotsRoot(), `${safeName}-${id.slice(-4)}.recodme-shot`);
  fs.mkdirSync(folderPath, { recursive: true });
  return { id, folderPath, title: safeName };
}

export function createScreenshotFromPngBuffer(pngBuffer: Buffer, name?: string): ScreenshotProject {
  const img = nativeImage.createFromBuffer(pngBuffer);
  const size = img.getSize();
  const width = Math.max(1, size.width || 1280);
  const height = Math.max(1, size.height || 720);
  const { id, folderPath, title } = createScreenshotFolder(name);
  const imageFile = path.join(folderPath, 'raw.png');
  fs.writeFileSync(imageFile, pngBuffer);

  const now = new Date().toISOString();
  const shot: ScreenshotProject = {
    id,
    name: title,
    createdAt: now,
    updatedAt: now,
    folderPath,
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
  if (!fs.existsSync(updated.folderPath)) {
    fs.mkdirSync(updated.folderPath, { recursive: true });
  }
  fs.writeFileSync(
    path.join(updated.folderPath, 'shot.json'),
    JSON.stringify(updated, null, 2),
    'utf-8'
  );
  return updated;
}

export function loadScreenshot(folderPath: string): ScreenshotProject | null {
  const file = path.join(folderPath, 'shot.json');
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as ScreenshotProject;
    parsed.folderPath = folderPath;
    if (!fs.existsSync(parsed.imageFile)) {
      const candidate = path.join(folderPath, 'raw.png');
      if (fs.existsSync(candidate)) parsed.imageFile = candidate;
    }
    return parsed;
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
    if (!entry.isDirectory() || entry.name === 'Exports') continue;
    const folderPath = path.join(root, entry.name);
    const shot = loadScreenshot(folderPath);
    if (!shot) continue;
    results.push({
      id: shot.id,
      name: shot.name,
      folderPath: shot.folderPath,
      imageFile: shot.imageFile,
      updatedAt: shot.updatedAt,
      width: shot.width,
      height: shot.height,
      sizeBytes: getFolderSizeBytes(folderPath),
    });
  }
  return results.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function renameScreenshotOnDisk(folderPath: string, newName: string): ScreenshotProject | null {
  const shot = loadScreenshot(folderPath);
  if (!shot) return null;
  const cleaned = newName.trim();
  if (!cleaned) return shot;
  shot.name = cleaned;
  return saveScreenshot(shot);
}

export function duplicateScreenshot(folderPath: string): ScreenshotProject | null {
  const orig = loadScreenshot(folderPath);
  if (!orig) return null;
  const { id, folderPath: destDir, title } = createScreenshotFolder(`${orig.name} Copy`);
  fs.cpSync(folderPath, destDir, { recursive: true });
  const imageFile = path.join(destDir, path.basename(orig.imageFile));
  const now = new Date().toISOString();
  const cloned: ScreenshotProject = {
    ...orig,
    id,
    name: title,
    createdAt: now,
    updatedAt: now,
    folderPath: destDir,
    imageFile: fs.existsSync(imageFile) ? imageFile : orig.imageFile,
  };
  return saveScreenshot(cloned);
}

export async function deleteScreenshot(folderPath: string): Promise<boolean> {
  const root = path.resolve(getScreenshotsRoot());
  const target = path.resolve(folderPath);
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) {
    return false;
  }
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
      if (!fs.existsSync(target)) return true;
    } catch {
      if (attempt === 11) {
        try {
          await shell.trashItem(target);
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

  let picked =
    (opts.sourceId ? sources.find((s) => s.id === opts.sourceId) : undefined) ||
    sources.find((s) => String(disp.id) === s.display_id) ||
    sources[0];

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
    title: 'Open Image in Recodme Paint Studio',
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
