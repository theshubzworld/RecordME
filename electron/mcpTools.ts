import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RecodmeProject } from '../shared/types';
import { resolveFfmpegPath } from './ffmpeg';
import { probeMedia } from './recordingFiles';

const execFileAsync = promisify(execFile);

export interface ExtractedVideoFrame {
  index: number;
  timeMs: number;
  mimeType: 'image/jpeg';
  base64: string;
}

export interface InspectVideoFramesResult {
  videoPath: string;
  durationMs: number;
  width: number;
  startMs: number;
  endMs: number;
  frames: ExtractedVideoFrame[];
}

export async function extractVideoFramesForMcp(opts: {
  videoPath: string;
  startMs?: number;
  endMs?: number;
  count?: number;
  width?: number;
}): Promise<InspectVideoFramesResult> {
  const videoPath = opts.videoPath;
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const probe = await probeMedia(videoPath);
  const durationMs = Math.max(500, Math.round(probe.durationMs || 0));
  const rawStart = opts.startMs !== undefined ? Number(opts.startMs) : 0;
  const rawEnd = opts.endMs !== undefined ? Number(opts.endMs) : durationMs;
  const startMs = Math.max(0, Math.min(durationMs - 100, Number.isFinite(rawStart) ? rawStart : 0));
  const endMs = Math.max(startMs + 100, Math.min(durationMs, Number.isFinite(rawEnd) ? rawEnd : durationMs));
  const count = Math.max(1, Math.min(12, Math.round(Number(opts.count ?? 6))));
  const width = Math.max(320, Math.min(1280, Math.round(Number(opts.width ?? 960))));
  const evenW = width - (width % 2);

  const timestamps: number[] = [];
  if (count === 1) {
    timestamps.push(Math.round((startMs + endMs) / 2));
  } else {
    const span = Math.max(100, endMs - startMs);
    for (let i = 0; i < count; i++) {
      const ratio = i / (count - 1);
      // Keep last sample slightly inside the end so FFmpeg always decodes a valid frame
      const t = Math.min(Math.max(0, durationMs - 150), Math.round(startMs + ratio * span));
      timestamps.push(t);
    }
  }

  const ffmpeg = resolveFfmpegPath();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-inspect-'));

  try {
    const frames: ExtractedVideoFrame[] = [];
    // Process in batches of 4 for fast parallel extraction without saturating disk/CPU
    const concurrency = 4;
    for (let i = 0; i < timestamps.length; i += concurrency) {
      const slice = timestamps.slice(i, i + concurrency);
      const batch = await Promise.all(
        slice.map(async (timeMs, localIdx) => {
          const idx = i + localIdx;
          const outFile = path.join(tmpDir, `frame-${String(idx).padStart(2, '0')}.jpg`);
          const sec = (timeMs / 1000).toFixed(3);
          await execFileAsync(
            ffmpeg,
            [
              '-hide_banner',
              '-loglevel', 'error',
              '-ss', sec,
              '-i', videoPath,
              '-frames:v', '1',
              '-vf', `scale=${evenW}:-2`,
              '-q:v', '4',
              '-y',
              outFile,
            ],
            { windowsHide: true, timeout: 25_000 }
          );
          if (!fs.existsSync(outFile)) return null;
          const base64 = fs.readFileSync(outFile).toString('base64');
          return {
            index: idx,
            timeMs,
            mimeType: 'image/jpeg' as const,
            base64,
          };
        })
      );
      for (const item of batch) {
        if (item) frames.push(item);
      }
    }

    return {
      videoPath,
      durationMs,
      width: evenW,
      startMs,
      endMs,
      frames,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }
}

export interface ClickClusterSummary {
  startMs: number;
  endMs: number;
  count: number;
  avgX: number;
  avgY: number;
}

export interface TimeRangeSummary {
  startMs: number;
  endMs: number;
  durationMs: number;
}

export interface AnalyzeRecordingResult {
  projectId: string;
  name: string;
  durationMs: number;
  width: number;
  height: number;
  totalClicks: number;
  totalKeystrokes: number;
  clickClusters: ClickClusterSummary[];
  idleRanges: TimeRangeSummary[];
  silenceRanges: TimeRangeSummary[];
}

export function computeClickClustersAndIdle(
  project: RecodmeProject,
  opts?: { minIdleMs?: number; clusterGapMs?: number }
): { clickClusters: ClickClusterSummary[]; idleRanges: TimeRangeSummary[] } {
  const minIdleMs = Math.max(1000, Number(opts?.minIdleMs ?? 5000));
  const clusterGapMs = Math.max(300, Number(opts?.clusterGapMs ?? 2000));
  const durationMs = Math.max(500, project.media.durationMs || 0);

  // 1. Click clusters
  const clicks = [...(project.telemetry?.clicks || [])].sort((a, b) => a.t - b.t);
  const clickClusters: ClickClusterSummary[] = [];
  for (const c of clicks) {
    const prev = clickClusters[clickClusters.length - 1];
    if (prev && c.t - prev.endMs <= clusterGapMs) {
      const nextCount = prev.count + 1;
      prev.avgX = Math.round(((prev.avgX * prev.count + c.x) / nextCount) * 1000) / 1000;
      prev.avgY = Math.round(((prev.avgY * prev.count + c.y) / nextCount) * 1000) / 1000;
      prev.endMs = c.t;
      prev.count = nextCount;
    } else {
      clickClusters.push({
        startMs: c.t,
        endMs: c.t,
        count: 1,
        avgX: Math.round(c.x * 1000) / 1000,
        avgY: Math.round(c.y * 1000) / 1000,
      });
    }
  }

  // 2. Idle ranges (minimal cursor movement + no clicks or keys)
  const activityTimes: number[] = [0];
  for (const c of clicks) activityTimes.push(c.t);
  for (const k of project.telemetry?.keys || []) activityTimes.push(k.t);

  const cursor = [...(project.telemetry?.cursor || [])].sort((a, b) => a.t - b.t);
  let lastMoveX = cursor[0]?.x ?? 0.5;
  let lastMoveY = cursor[0]?.y ?? 0.5;
  for (const pt of cursor) {
    const dist = Math.hypot(pt.x - lastMoveX, pt.y - lastMoveY);
    if (dist >= 0.015) {
      activityTimes.push(pt.t);
      lastMoveX = pt.x;
      lastMoveY = pt.y;
    }
  }
  activityTimes.push(durationMs);
  activityTimes.sort((a, b) => a - b);

  const idleRanges: TimeRangeSummary[] = [];
  for (let i = 1; i < activityTimes.length; i++) {
    const gap = activityTimes[i] - activityTimes[i - 1];
    if (gap >= minIdleMs) {
      idleRanges.push({
        startMs: Math.round(activityTimes[i - 1]),
        endMs: Math.round(activityTimes[i]),
        durationMs: Math.round(gap),
      });
    }
  }

  return { clickClusters, idleRanges };
}

export async function analyzeRecordingForMcp(
  project: RecodmeProject,
  opts?: { minIdleMs?: number; minSilenceMs?: number; silenceNoiseDb?: number; clusterGapMs?: number }
): Promise<AnalyzeRecordingResult> {
  const { clickClusters, idleRanges } = computeClickClustersAndIdle(project, opts);
  const minSilenceMs = Math.max(500, Number(opts?.minSilenceMs ?? 2500));
  const noiseDb = Number.isFinite(Number(opts?.silenceNoiseDb)) ? Number(opts?.silenceNoiseDb) : -38;

  const silenceRanges: TimeRangeSummary[] = [];
  const audioSource =
    project.media.micFile && fs.existsSync(project.media.micFile)
      ? project.media.micFile
      : project.media.screenFile && fs.existsSync(project.media.screenFile)
        ? project.media.screenFile
        : null;

  if (audioSource) {
    try {
      const ffmpeg = resolveFfmpegPath();
      const { stderr } = await execFileAsync(
        ffmpeg,
        [
          '-hide_banner',
          '-i', audioSource,
          '-af', `silencedetect=noise=${noiseDb}dB:d=${(minSilenceMs / 1000).toFixed(2)}`,
          '-f', 'null',
          '-',
        ],
        { windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
      );
      let openStartMs: number | null = null;
      for (const line of String(stderr || '').split(/\r?\n/)) {
        const sMatch = line.match(/silence_start:\s*([0-9.]+)/);
        if (sMatch) {
          openStartMs = Math.round(parseFloat(sMatch[1]) * 1000);
          continue;
        }
        const eMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
        if (eMatch) {
          const endMs = Math.round(parseFloat(eMatch[1]) * 1000);
          const durMs = Math.round(parseFloat(eMatch[2]) * 1000);
          const startMs = openStartMs !== null ? openStartMs : Math.max(0, endMs - durMs);
          silenceRanges.push({ startMs, endMs, durationMs: durMs });
          openStartMs = null;
        }
      }
      if (openStartMs !== null && project.media.durationMs - openStartMs >= minSilenceMs) {
        silenceRanges.push({
          startMs: openStartMs,
          endMs: Math.round(project.media.durationMs),
          durationMs: Math.round(project.media.durationMs - openStartMs),
        });
      }
    } catch {
      // Non-fatal: source video may have no audio track
    }
  }

  return {
    projectId: project.id,
    name: project.name,
    durationMs: Math.round(project.media.durationMs),
    width: project.media.width,
    height: project.media.height,
    totalClicks: project.telemetry?.clicks?.length || 0,
    totalKeystrokes: project.telemetry?.keys?.length || 0,
    clickClusters,
    idleRanges,
    silenceRanges,
  };
}
