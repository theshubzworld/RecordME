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

function generateInitialAutoZooms(telemetry: RecordingTelemetry, durationMs: number) {
  const clicks = telemetry.clicks.filter((c) => c.kind === 'down');
  if (clicks.length === 0 || durationMs < 1500) return [];
  const zooms = [];
  let lastEnd = -1000;
  for (const click of clicks) {
    const startMs = Math.max(0, click.t - 350);
    const endMs = Math.min(durationMs, click.t + 1900);
    if (startMs < lastEnd + 700) {
      // Extend previous zoom if clicks are clustered
      if (zooms.length > 0) {
        const prev = zooms[zooms.length - 1];
        prev.endMs = Math.min(durationMs, Math.max(prev.endMs, endMs));
        lastEnd = prev.endMs;
      }
      continue;
    }
    zooms.push({
      id: `zoom-auto-${click.t}-${zooms.length}`,
      startMs,
      endMs,
      scale: 1.75,
      focusX: click.x,
      focusY: click.y,
      mode: 'auto' as const,
      easing: 'smooth' as const,
      inDurationMs: 420,
      outDurationMs: 460,
      followCursor: true,
    });
    lastEnd = endMs;
    if (zooms.length >= 12) break;
  }
  return zooms;
}

export function saveProject(project: RecodmeProject): RecodmeProject {
  const updated: RecodmeProject = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(updated.folderPath, { recursive: true });
  fs.writeFileSync(
    path.join(updated.folderPath, 'project.json.tmp'),
    JSON.stringify(updated, null, 2),
    'utf-8'
  );
  fs.renameSync(path.join(updated.folderPath,'project.json.tmp'),path.join(updated.folderPath,'project.json'));
  return updated;
}

export function loadProject(folderPath: string): RecodmeProject | null {
  const file = path.join(folderPath, 'project.json');
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as RecodmeProject;
    parsed.folderPath = folderPath;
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
  fs.cpSync(folderPath, destDir, { recursive: true });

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
