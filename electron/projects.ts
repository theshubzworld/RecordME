import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import type { ProjectSummary, RecodmeProject, RecordingTelemetry } from '../shared/types';
import {
  DEFAULT_AUDIO,
  DEFAULT_BEAUTIFICATION,
  DEFAULT_CAPTIONS,
  DEFAULT_CURSOR,
  DEFAULT_KEYSTROKES,
  DEFAULT_WEBCAM,
} from '../shared/presets';

import { loadAppSettings } from './settings';

let customProjectsDirOverride: string | null = null;
let customExportsDirOverride: string | null = null;

export function setProjectStorageOverrides(opts: { projectsDir?: string; exportsDir?: string }) {
  customProjectsDirOverride = (opts.projectsDir || '').trim() || null;
  customExportsDirOverride = (opts.exportsDir || '').trim() || null;
}

export function getProjectsRoot(): string {
  const configured = customProjectsDirOverride ?? (loadAppSettings().storage?.projectsDir || '').trim();
  const root = configured || path.join(app.getPath('videos'), 'Recordme', 'Projects');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getExportsRoot(): string {
  const configured = customExportsDirOverride ?? (loadAppSettings().storage?.exportsDir || '').trim();
  const root = configured || path.join(app.getPath('videos'), 'Recordme', 'Exports');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function createProjectFolder(name?: string): { id: string; folderPath: string; title: string } {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const id = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const safeName = (name || `Recording ${stamp}`).replace(/[<>:"/\\|?*]/g, '-');
  const folderPath = path.join(getProjectsRoot(), `${safeName}-${id.slice(-4)}.recodme`);
  fs.mkdirSync(folderPath, { recursive: true });
  return { id, folderPath, title: safeName };
}

export function buildNewProject(params: {
  id: string;
  name: string;
  folderPath: string;
  screenFile: string;
  micFile: string | null;
  webcamFile: string | null;
  durationMs: number;
  width: number;
  height: number;
  telemetry: RecordingTelemetry;
  embeddedOsCursor?: boolean;
}): RecodmeProject {
  const now = new Date().toISOString();
  const autoZooms = generateInitialAutoZooms(params.telemetry, params.durationMs);
  return {
    id: params.id,
    name: params.name,
    createdAt: now,
    updatedAt: now,
    folderPath: params.folderPath,
    media: {
      screenFile: params.screenFile,
      micFile: params.micFile,
      webcamFile: params.webcamFile,
      durationMs: params.durationMs,
      width: params.width,
      height: params.height,
    },
    telemetry: params.telemetry,
    beautification: { ...DEFAULT_BEAUTIFICATION },
    // Only show Recodme's smooth vector cursor by default when OS cursor was hidden during capture
    cursor: { ...DEFAULT_CURSOR, show: !params.embeddedOsCursor },
    keystrokes: { ...DEFAULT_KEYSTROKES },
    webcam: { ...DEFAULT_WEBCAM, enabled: Boolean(params.webcamFile) },
    captions: { ...DEFAULT_CAPTIONS },
    audio: { ...DEFAULT_AUDIO },
    clips: [
      {
        id: 'clip-1',
        sourceStartMs: 0,
        sourceEndMs: params.durationMs,
        label: 'Main Recording',
      },
    ],
    trimRegions: [],
    zoomRegions: autoZooms,
    speedRegions: [],
    webcamScenes: [],
    annotations: [],
    captionCues: [],
  };
}

function isEdgeUtilityClick(x: number, y: number): boolean {
  return x < 0.03 || x > 0.97 || y < 0.03 || y > 0.96;
}

function generateInitialAutoZooms(telemetry: RecordingTelemetry, durationMs: number) {
  const clicks = telemetry.clicks.filter((c) => c.kind === 'down');
  if (clicks.length === 0 || durationMs < 1500) return [];

  // Cluster clicks across the ENTIRE recording (not capped at the first 12 clicks!)
  type Cluster = {
    startMs: number;
    endMs: number;
    sumX: number;
    sumY: number;
    count: number;
    allEdge: boolean;
  };
  const clusters: Cluster[] = [];
  for (const click of clicks) {
    const startMs = Math.max(0, click.t - 350);
    const endMs = Math.min(durationMs, click.t + 1900);
    const edge = isEdgeUtilityClick(click.x, click.y);
    const prev = clusters[clusters.length - 1];
    if (prev && startMs < prev.endMs + 750) {
      prev.endMs = Math.min(durationMs, Math.max(prev.endMs, endMs));
      prev.sumX += click.x;
      prev.sumY += click.y;
      prev.count += 1;
      prev.allEdge = prev.allEdge && edge;
      continue;
    }
    clusters.push({
      startMs,
      endMs,
      sumX: click.x,
      sumY: click.y,
      count: 1,
      allEdge: edge,
    });
  }

  // Drop isolated single-click taskbar/scrollbar/corner edge hits (keep multi-click clusters or interior clicks)
  const meaningful = clusters.filter((c) => !(c.count === 1 && c.allEdge));
  const pool = meaningful.length > 0 ? meaningful : clusters;

  // Duration-scaled budget so long recordings keep smart zooms from start to finish
  const maxZooms = Math.min(60, Math.max(12, Math.round(durationMs / 18000)));
  let selected = pool;
  if (pool.length > maxZooms) {
    // Evenly pick the strongest clusters across time buckets so the whole video stays covered
    selected = [];
    const bucketMs = durationMs / maxZooms;
    for (let b = 0; b < maxZooms; b++) {
      const bStart = b * bucketMs;
      const bEnd = (b + 1) * bucketMs;
      const inBucket = pool.filter((c) => c.startMs >= bStart && c.startMs < bEnd);
      if (inBucket.length === 0) continue;
      inBucket.sort((a, z) => z.count - a.count || (z.endMs - z.startMs) - (a.endMs - a.startMs));
      selected.push(inBucket[0]);
    }
    selected.sort((a, b) => a.startMs - b.startMs);
  }

  return selected.map((c, idx) => ({
    id: `zoom-auto-${Math.round(c.startMs)}-${idx}`,
    startMs: c.startMs,
    endMs: c.endMs,
    scale: 1.75,
    focusX: Math.max(0.05, Math.min(0.95, c.sumX / c.count)),
    focusY: Math.max(0.05, Math.min(0.95, c.sumY / c.count)),
    mode: 'auto' as const,
    easing: 'smooth' as const,
    inDurationMs: 420,
    outDurationMs: 460,
    followCursor: true,
  }));
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, payload, 'utf-8');
  // Retry transient Windows Defender / indexer EPERM/EBUSY locks on atomic rename
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
      const until = Date.now() + 25 * (attempt + 1);
      while (Date.now() < until) { /* brief sync backoff for Windows file lock */ }
    }
  }
  // Safe fallback: write directly to destination if rename remained locked, then remove tmp
  try {
    fs.writeFileSync(filePath, payload, 'utf-8');
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  } catch {
    throw lastErr;
  }
}

export function saveProject(project: RecodmeProject): RecodmeProject {
  const updated: RecodmeProject = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(updated.folderPath, { recursive: true });
  atomicWriteJson(path.join(updated.folderPath, 'project.json'), updated);
  return updated;
}

export function loadProject(folderPath: string): RecodmeProject | null {
  const file = path.join(folderPath, 'project.json');
  const tmpFile = path.join(folderPath, 'project.json.tmp');

  const tryRead = (p: string): RecodmeProject | null => {
    if (!fs.existsSync(p)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as RecodmeProject;
      if (!parsed || !parsed.id || !parsed.media?.screenFile) return null;
      parsed.folderPath = folderPath;
      return parsed;
    } catch {
      return null;
    }
  };

  const direct = tryRead(file);
  if (direct) return direct;

  // Auto-recover interrupted atomic save when valid project.json.tmp & screen video exist
  const recovered = tryRead(tmpFile);
  if (recovered && fs.existsSync(recovered.media.screenFile)) {
    try {
      fs.renameSync(tmpFile, file);
    } catch {
      try { fs.copyFileSync(tmpFile, file); } catch { /* ignore */ }
    }
    try {
      fs.rmSync(path.join(folderPath, 'recording-in-progress.json'), { force: true });
    } catch { /* ignore */ }
    return recovered;
  }
  return null;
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
    // ignore transient access errors
  }
  return total;
}

export function listProjects(): ProjectSummary[] {
  const root = getProjectsRoot();
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const results: ProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folderPath = path.join(root, entry.name);
    const proj = loadProject(folderPath);
    if (!proj) continue;
    results.push({
      id: proj.id,
      name: proj.name,
      folderPath: proj.folderPath,
      screenFile: proj.media.screenFile,
      micFile: proj.media.micFile,
      audio: proj.audio,
      updatedAt: proj.updatedAt,
      durationMs: proj.media.durationMs,
      width: proj.media.width,
      height: proj.media.height,
      sizeBytes: getFolderSizeBytes(folderPath),
    });
  }
  return results.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export async function deleteProject(folderPath: string): Promise<boolean> {
  const root = path.resolve(getProjectsRoot());
  const target = path.resolve(folderPath);
  // Safety guard: only allow deleting inside the Recodme Projects directory
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) {
    return false;
  }

  // On Windows, recently-closed <video>/<audio> handles can linger for 50-400ms (EBUSY/EPERM).
  // Retry with short backoff, and fall back to moving to Windows Recycle Bin if still locked.
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
      if (!fs.existsSync(target)) return true;
    } catch (err) {
      if (attempt === 11) {
        try {
          await shell.trashItem(target);
          return !fs.existsSync(target);
        } catch (trashErr) {
          console.error('[Recodme] Failed to delete project folder:', target, err, trashErr);
          return false;
        }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  return !fs.existsSync(target);
}

export function renameProjectOnDisk(folderPath: string, newName: string): RecodmeProject | null {
  const proj = loadProject(folderPath);
  if (!proj) return null;
  const cleaned = newName.trim();
  if (!cleaned) return proj;
  proj.name = cleaned;
  return saveProject(proj);
}

export function duplicateProject(folderPath: string): RecodmeProject | null {
  const orig = loadProject(folderPath);
  if (!orig) return null;
  const { id, folderPath: destDir, title } = createProjectFolder(`${orig.name} Copy`);
  fs.mkdirSync(destDir, { recursive: true });
  // Skip transient/leftover recording temp files so duplicates never waste hundreds of MB
  for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
    if (
      entry.name === 'screen-video-only.mp4' ||
      entry.name === 'recording-in-progress.json' ||
      entry.name === 'project.json.tmp' ||
      /^seg-\d+\.mp4$|^concat\.txt$/.test(entry.name)
    ) {
      continue;
    }
    fs.cpSync(path.join(folderPath, entry.name), path.join(destDir, entry.name), { recursive: true });
  }

  const remapFile = (p: string | null) => {
    if (!p) return null;
    const base = path.basename(p);
    const candidate = path.join(destDir, base);
    return fs.existsSync(candidate) ? candidate : p;
  };

  const now = new Date().toISOString();
  const cloned: RecodmeProject = {
    ...orig,
    id,
    name: title,
    createdAt: now,
    updatedAt: now,
    folderPath: destDir,
    media: {
      ...orig.media,
      screenFile: remapFile(orig.media.screenFile) || orig.media.screenFile,
      micFile: remapFile(orig.media.micFile),
      webcamFile: remapFile(orig.media.webcamFile),
    },
  };
  return saveProject(cloned);
}
