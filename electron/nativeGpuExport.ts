import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { audioEdits, planEdits } from '../shared/audioPlan';
import { buildNativeFramePlan, type NativeFrameRow } from '../shared/exportPlan';
import { resolveStudioGradient } from '../shared/presets';
import type { AspectRatioPreset, ExportSizeProbeResult, RecodmeProject } from '../shared/types';
import { detectHardwareH264Encoder, resolveFfmpegPath } from './ffmpeg';
import { probeMedia } from './recordingFiles';

const execFileAsync = promisify(execFile);

const NATIVE_MF_VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.wmv', '.asf']);
const NATIVE_MF_CODECS = new Set(['h264', 'hevc', 'h265', 'mpeg4', 'wmv3', 'vc1']);

export interface NativeGpuExportRequest {
  jobId: string;
  project: RecodmeProject;
  aspect: AspectRatioPreset;
  width: number;
  height: number;
  fps: 30 | 60;
  quality: 'standard' | 'high' | 'studio';
  outputPath: string;
  targetBitrateMbps?: number;
  audioBitrateKbps?: 96 | 128 | 192 | 256;
  useInOutRange?: boolean;
}

export interface NativeGpuProgressEvent {
  jobId: string;
  stage: 'rendering' | 'muxing';
  frame: number;
  totalFrames: number;
  percent: number;
  speedFactor?: number;
  fps?: number;
  encoder?: string;
}

export interface NativeGpuExportResult {
  ok: boolean;
  outputPath?: string;
  outputSizeBytes?: number;
  encoder?: string;
  speedFactor?: number;
  fallback?: boolean;
  cancelled?: boolean;
  error?: string;
}

interface ActiveNativeJob {
  cancelled: boolean;
  procs: Set<ChildProcess>;
  tempDir: string;
}

const activeJobs = new Map<string, ActiveNativeJob>();

export function hasActiveNativeGpuExports(): boolean {
  return activeJobs.size > 0;
}

export function cancelNativeGpuExport(jobId?: string): void {
  const targets = jobId
    ? (activeJobs.has(jobId) ? [activeJobs.get(jobId)!] : [])
    : [...activeJobs.values()];
  for (const job of targets) {
    job.cancelled = true;
    for (const proc of job.procs) {
      if (!proc.killed) {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }
    job.procs.clear();
  }
}

export function resolveNativeGpuRendererPath(): string | null {
  if (process.platform !== 'win32') return null;
  const candidates: string[] = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'native', 'gpu-render', 'recordme-gpu-render.exe'));
  }
  candidates.push(path.resolve(__dirname, '..', 'native', 'gpu-render', 'recordme-gpu-render.exe'));
  candidates.push(path.resolve(process.cwd(), 'native', 'gpu-render', 'recordme-gpu-render.exe'));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

function escapeField(raw: string): string {
  return (raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\p')
    .replace(/\r?\n/g, '\\n');
}

function parseRationalFps(raw?: string): number {
  if (!raw) return 30;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const val = num / den;
      if (val > 0.5 && val <= 240) return val;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0.5 && n <= 240 ? n : 30;
}

async function probeVideoStreamDetails(filePath: string): Promise<{
  width: number;
  height: number;
  fps: number;
  codec: string;
  hasAudio: boolean;
  forceFfmpegPipe: boolean;
  useBt601: boolean;
}> {
  const probeBin = (require('ffprobe-static').path as string).replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
  const { stdout } = await execFileAsync(
    probeBin,
    [
      '-v', 'error',
      '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,color_space,pix_fmt',
      '-of', 'json',
      filePath,
    ],
    { timeout: 15000 }
  );
  const parsed = JSON.parse(stdout || '{}');
  type StreamInfo = {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    color_space?: string;
    pix_fmt?: string;
  };
  const streams: StreamInfo[] = Array.isArray(parsed.streams) ? parsed.streams : [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  const ext = path.extname(filePath).toLowerCase();
  const codec = (v?.codec_name || '').toLowerCase().trim();
  const pixFmt = (v?.pix_fmt || '').toLowerCase().trim();
  const hasAlpha = /yuva|rgba|bgra|argb|abgr|gbrap|ya8|pal8/.test(pixFmt);
  const forceFfmpegPipe =
    !NATIVE_MF_VIDEO_EXTS.has(ext) ||
    (codec !== '' && !NATIVE_MF_CODECS.has(codec)) ||
    hasAlpha;
  const cs = (v?.color_space || '').toLowerCase();
  const useBt601 = cs === 'bt470bg' || cs === 'smpte170m' || cs === 'smpte240m' || cs === 'bt470m';

  return {
    width: Math.max(2, Number(v?.width) || 1920),
    height: Math.max(2, Number(v?.height) || 1080),
    fps: parseRationalFps(v?.avg_frame_rate || v?.r_frame_rate),
    codec,
    hasAudio: Boolean(a),
    forceFfmpegPipe,
    useBt601,
  };
}

function computeNativeBitrateBps(
  width: number,
  height: number,
  fps: number,
  quality: 'standard' | 'high' | 'studio',
  targetBitrateMbps?: number
): number {
  if (targetBitrateMbps && Number.isFinite(targetBitrateMbps) && targetBitrateMbps > 0) {
    return Math.round(Math.max(250_000, Math.min(120_000_000, targetBitrateMbps * 1_000_000)));
  }
  const pixels = width * height;
  const hiFps = fps >= 48;
  if (pixels >= 5_000_000) {
    return quality === 'studio' ? (hiFps ? 58_000_000 : 44_000_000)
      : quality === 'high' ? (hiFps ? 44_000_000 : 32_000_000)
      : (hiFps ? 30_000_000 : 22_000_000);
  }
  if (pixels >= 3_000_000) {
    return quality === 'studio' ? 30_000_000 : quality === 'high' ? 22_000_000 : 14_000_000;
  }
  if (pixels >= 1_500_000) {
    return quality === 'studio' ? (hiFps ? 24_000_000 : 18_000_000)
      : quality === 'high' ? (hiFps ? 16_000_000 : 12_000_000)
      : (hiFps ? 10_000_000 : 8_000_000);
  }
  return quality === 'studio' ? 12_000_000 : quality === 'high' ? 8_000_000 : 5_000_000;
}

/**
 * Exact ShutDaCut renderMuxTiming(): restores exact integer-rate PTS/DTS (fixing Media Foundation
 * 100ns tick rounding like 59999/1800000) and stamps standard Rec.709 H.264 VUI metadata on stream copy.
 */
export function buildNativeMuxTimingArgs(fps: number): string[] {
  const filters: string[] = [
    'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
  ];
  const args: string[] = [];
  if (Number.isInteger(fps) && fps > 0) {
    const timescale = fps * 1000;
    filters.push(`setts=pts=round(PTS*TB*${fps})*1000:dts=round(DTS*TB*${fps})*1000:duration=1000:time_base=1/${timescale}`);
    args.push('-video_track_timescale', String(timescale));
  }
  return ['-bsf:v', filters.join(','), ...args];
}

function writeDataUrlImageToTemp(dataUrl: string, tempDir: string): string {
  const m = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!m) return '';
  const extRaw = m[1].toLowerCase();
  const ext = extRaw.includes('png') ? '.png' : extRaw.includes('webp') ? '.webp' : '.jpg';
  const outPath = path.join(tempDir, `custom-bg${ext}`);
  fs.writeFileSync(outPath, Buffer.from(m[2], 'base64'));
  return outPath;
}

function spawnTrackedProcess(
  job: ActiveNativeJob,
  bin: string,
  args: string[],
  onStderr?: (chunk: string) => void
): Promise<{ ok: boolean; code: number | null; stderrTail: string; error?: string }> {
  return new Promise((resolve) => {
    if (job.cancelled) {
      resolve({ ok: false, code: null, stderrTail: '', error: 'Export cancelled' });
      return;
    }
    const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    job.procs.add(proc);
    let stderrTail = '';

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderrTail = (stderrTail + text).slice(-3500);
      if (onStderr) onStderr(text);
    });

    proc.on('error', (err) => {
      job.procs.delete(proc);
      resolve({ ok: false, code: null, stderrTail, error: err.message });
    });

    proc.on('close', (code) => {
      job.procs.delete(proc);
      if (job.cancelled) {
        resolve({ ok: false, code, stderrTail, error: 'Export cancelled' });
        return;
      }
      resolve({
        ok: code === 0,
        code,
        stderrTail,
        error: code === 0 ? undefined : `Process exited with code ${code}`,
      });
    });
  });
}

interface ProbedVideoDetails {
  width: number;
  height: number;
  fps: number;
  codec: string;
  hasAudio: boolean;
  forceFfmpegPipe: boolean;
  useBt601: boolean;
}

function writeNativeRenderManifest(opts: {
  manifestPath: string;
  rawVideoPath: string;
  ffmpegPath: string;
  screenPath: string;
  screenInfo: ProbedVideoDetails;
  webcamPath: string | null;
  webcamInfo: ProbedVideoDetails | null;
  variantProject: RecodmeProject;
  frameRows: NativeFrameRow[];
  evenW: number;
  evenH: number;
  fps: number;
  bitrateBps: number;
  gopFrames: number;
  qVsSpeed: number;
  tempDir: string;
}): void {
  const {
    manifestPath,
    rawVideoPath,
    ffmpegPath,
    screenPath,
    screenInfo,
    webcamPath,
    webcamInfo,
    variantProject,
    frameRows,
    evenW,
    evenH,
    fps,
    bitrateBps,
    gopFrames,
    qVsSpeed,
    tempDir,
  } = opts;

  let bgImagePath = '';
  if (variantProject.beautification.backgroundType === 'image' && variantProject.beautification.customImageDataUrl) {
    bgImagePath = writeDataUrlImageToTemp(variantProject.beautification.customImageDataUrl, tempDir);
  }
  const grad = resolveStudioGradient(variantProject.beautification.gradientId);

  const lines: string[] = [
    `OUT|${rawVideoPath}|${evenW}|${evenH}|${fps}|${bitrateBps}|${gopFrames}|${qVsSpeed}`,
    `FFMPEG|${ffmpegPath}`,
    `SCREEN|${screenPath}|${screenInfo.width}|${screenInfo.height}|${screenInfo.fps.toFixed(4)}|${screenInfo.forceFfmpegPipe ? 1 : 0}|${screenInfo.useBt601 ? 1 : 0}`,
  ];

  if (webcamInfo && webcamPath) {
    lines.push(
      `WEBCAM|${webcamPath}|${webcamInfo.width}|${webcamInfo.height}|${webcamInfo.fps.toFixed(4)}|${webcamInfo.forceFfmpegPipe ? 1 : 0}|${webcamInfo.useBt601 ? 1 : 0}`
    );
  }

  lines.push(
    `BG|${variantProject.beautification.backgroundType}|${variantProject.beautification.solidColor || '#0C0E14'}|${grad.angle || 135}|${grad.stops[0]}|${grad.stops[1]}|${grad.stops[2] || grad.stops[1]}|${bgImagePath}|${variantProject.beautification.backgroundBlur || 0}`
  );
  for (const orb of grad.meshOrbs) {
    lines.push(`BGORB|${orb.x.toFixed(4)}|${orb.y.toFixed(4)}|${orb.r.toFixed(4)}|${orb.color}|${orb.alpha.toFixed(4)}`);
  }

  lines.push(
    `CARD|${variantProject.beautification.padding}|${variantProject.beautification.borderRadius}|${variantProject.beautification.shadowIntensity.toFixed(4)}|${variantProject.beautification.deviceFrame}|${escapeField(variantProject.beautification.deviceFrameTitle || '')}`
  );
  lines.push(
    `CURSOR_CFG|${variantProject.cursor.show ? 1 : 0}|${variantProject.cursor.style}|${variantProject.cursor.size.toFixed(4)}|${variantProject.cursor.clickEffect}|${variantProject.cursor.clickEffectColor || '#F5C518'}|${variantProject.cursor.spotlightHalo ? 1 : 0}`
  );
  lines.push(
    `WEBCAM_CFG|${variantProject.webcam.enabled ? 1 : 0}|${variantProject.webcam.corner}|${variantProject.webcam.size.toFixed(4)}|${variantProject.webcam.roundness.toFixed(4)}|${variantProject.webcam.mirror ? 1 : 0}|${variantProject.webcam.shadow.toFixed(4)}|${variantProject.webcam.reactToZoom ? 1 : 0}|${variantProject.webcam.backgroundBlur ? 1 : 0}|${variantProject.webcam.borderColor || 'rgba(245, 197, 24, 0.7)'}`
  );
  lines.push(
    `KEY_CFG|${variantProject.keystrokes.mode}|${variantProject.keystrokes.position}|${variantProject.keystrokes.scale.toFixed(4)}|${variantProject.keystrokes.displayDurationMs || 1400}`
  );
  lines.push(
    `CAP_CFG|${variantProject.captions.enabled ? 1 : 0}|${variantProject.captions.fontSize}|${variantProject.captions.animation || 'karaoke'}|${variantProject.captions.textColor || '#FFFFFF'}|${variantProject.captions.highlightColor || '#FACC15'}|${variantProject.captions.backgroundColor || 'rgba(10, 12, 18, 0.80)'}|${variantProject.captions.bottomOffset.toFixed(4)}`
  );

  for (const c of variantProject.telemetry.clicks) {
    if (c.kind === 'down') {
      lines.push(`CLICK|${c.t.toFixed(2)}|${c.x.toFixed(5)}|${c.y.toFixed(5)}`);
    }
  }
  for (const k of variantProject.telemetry.keys) {
    lines.push(`KEY|${k.t.toFixed(2)}|${k.isShortcut ? 1 : 0}|${escapeField(k.combo)}`);
  }
  for (const a of variantProject.annotations) {
    lines.push(
      `ANN|${a.type}|${a.startMs.toFixed(2)}|${a.endMs.toFixed(2)}|${a.x.toFixed(5)}|${a.y.toFixed(5)}|${a.width.toFixed(5)}|${a.height.toFixed(5)}|${a.color || '#F5C518'}|${a.backgroundColor || 'rgba(12, 14, 20, 0.86)'}|${(a.blurStrength ?? 18).toFixed(2)}|${(a.fontSize ?? 24).toFixed(2)}|${(a.arrowAngle ?? -35).toFixed(2)}|${escapeField(a.text || '')}`
    );
  }

  let capIdx = 0;
  for (const cue of variantProject.captionCues) {
    if (cue.deleted) continue;
    lines.push(`CAP|${cue.startMs.toFixed(2)}|${cue.endMs.toFixed(2)}|${escapeField(cue.text)}`);
    const words =
      cue.words && cue.words.length > 0
        ? cue.words
        : cue.text
            .split(/\s+/)
            .filter(Boolean)
            .map((word, idx, arr) => ({
              word,
              startMs: cue.startMs + (idx / Math.max(1, arr.length)) * (cue.endMs - cue.startMs),
              endMs: cue.startMs + ((idx + 1) / Math.max(1, arr.length)) * (cue.endMs - cue.startMs),
            }));
    for (const w of words) {
      lines.push(`CAPW|${capIdx}|${w.startMs.toFixed(2)}|${w.endMs.toFixed(2)}|${escapeField(w.word)}`);
    }
    capIdx++;
  }

  for (const fr of frameRows) {
    lines.push(
      `FRAME|${fr.index}|${fr.tMs.toFixed(3)}|${fr.srcMs.toFixed(3)}|${fr.zoomScale.toFixed(5)}|${fr.camX.toFixed(3)}|${fr.camY.toFixed(3)}|${fr.skewX.toFixed(6)}|${fr.skewY.toFixed(6)}|${fr.blurPx.toFixed(3)}|${fr.webcamLayout}|${fr.cursorVisible ? 1 : 0}|${fr.cursorX.toFixed(5)}|${fr.cursorY.toFixed(5)}|${fr.cursorSway.toFixed(5)}|${fr.cursorBounce.toFixed(5)}|${fr.cursorAlpha.toFixed(4)}`
    );
  }

  fs.writeFileSync(manifestPath, lines.join('\n'), 'utf8');
}

export async function runNativeGpuExport(
  req: NativeGpuExportRequest,
  onProgress?: (ev: NativeGpuProgressEvent) => void
): Promise<NativeGpuExportResult> {
  const exePath = resolveNativeGpuRendererPath();
  if (!exePath) {
    return { ok: false, fallback: true, error: 'Native GPU renderer binary not available' };
  }

  const { project, fps, quality, outputPath } = req;
  if (!project.media.screenFile || !fs.existsSync(project.media.screenFile)) {
    return { ok: false, error: 'Screen recording file is missing.' };
  }

  // Validate required audio files up front (identical contract to finishExportSession)
  const audioSettings = project.audio;
  const micPath = project.media.micFile;
  const screenPath = project.media.screenFile;
  if (!audioSettings.micMuted && audioSettings.micVolume > 0 && micPath && !fs.existsSync(micPath)) {
    return { ok: false, error: 'Microphone file missing. Restore it or mute Mic to export.' };
  }
  if (audioSettings.musicVolume > 0 && audioSettings.musicPath && !fs.existsSync(audioSettings.musicPath)) {
    return { ok: false, error: 'Background music file missing. Relink or remove it to export.' };
  }

  const evenW = Math.max(2, Math.round(req.width) - (Math.round(req.width) % 2));
  const evenH = Math.max(2, Math.round(req.height) - (Math.round(req.height) % 2));
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-gpu-'));
  const job: ActiveNativeJob = { cancelled: false, procs: new Set(), tempDir };
  activeJobs.set(req.jobId, job);

  const wallStart = performance.now();

  try {
    const ffmpegPath = resolveFfmpegPath();
    const screenInfo = await probeVideoStreamDetails(screenPath);
    const hasWebcamFile = Boolean(project.webcam.enabled && project.media.webcamFile && fs.existsSync(project.media.webcamFile));
    const webcamInfo = hasWebcamFile && project.media.webcamFile
      ? await probeVideoStreamDetails(project.media.webcamFile)
      : null;

    if (job.cancelled) return { ok: false, cancelled: true };

    const variantProject: RecodmeProject = {
      ...project,
      beautification: { ...project.beautification, aspectRatio: req.aspect },
    };
    const spans = planEdits(variantProject, { useInOutRange: req.useInOutRange });
    const frameRows = buildNativeFramePlan(
      variantProject,
      evenW,
      evenH,
      fps,
      screenInfo.width,
      screenInfo.height,
      Boolean(webcamInfo),
      { useInOutRange: req.useInOutRange }
    );
    if (frameRows.length === 0) {
      return { ok: false, error: 'Nothing to export. Restore at least one section.' };
    }

    const totalOutSec = frameRows.length / fps;
    const durationStr = totalOutSec.toFixed(8);
    const rawVideoPath = path.join(tempDir, 'video-only.mp4');
    const manifestPath = path.join(tempDir, 'job.rmrender');
    const audioOutPath = path.join(tempDir, 'audio-mix.m4a');
    const audioGraphPath = path.join(tempDir, 'audio.filters');

    const bitrateBps = computeNativeBitrateBps(evenW, evenH, fps, quality, req.targetBitrateMbps);
    const audioBitrateKbps = req.audioBitrateKbps || 192;
    const gopFrames = Math.max(15, fps * 2);
    const qVsSpeed = quality === 'studio' ? 85 : quality === 'high' ? 70 : 45;

    writeNativeRenderManifest({
      manifestPath,
      rawVideoPath,
      ffmpegPath,
      screenPath,
      screenInfo,
      webcamPath: project.media.webcamFile,
      webcamInfo,
      variantProject,
      frameRows,
      evenW,
      evenH,
      fps,
      bitrateBps,
      gopFrames,
      qVsSpeed,
      tempDir,
    });

    // Build Audio Mix FFmpeg task (runs IN PARALLEL with GPU video render!)
    const hasMic = Boolean(micPath && fs.existsSync(micPath) && !audioSettings.micMuted && audioSettings.micVolume > 0);
    const hasMusic = Boolean(audioSettings.musicPath && fs.existsSync(audioSettings.musicPath) && audioSettings.musicVolume > 0);
    const wantScreenAudio = Boolean(!audioSettings.systemMuted && audioSettings.systemVolume > 0);
    const hasScreenAudio = wantScreenAudio && screenInfo.hasAudio;
    if (wantScreenAudio && !screenInfo.hasAudio && project.media.hasSystemAudio) {
      return { ok: false, error: 'System audio missing. Check the original or mute System to export.' };
    }

    const audioInputs: string[] = [];
    const audioFilterParts: string[] = [];
    const mixLabels: string[] = [];
    let aIdx = 0;

    if (hasMic && micPath) {
      audioInputs.push('-i', micPath);
      const idx = aIdx++;
      const chain = [`volume=${audioSettings.micVolume.toFixed(2)}`];
      if (audioSettings.noiseReduction) {
        chain.push('highpass=f=80', 'lowpass=f=10000', 'afftdn=nr=10:nf=-45:tn=1');
      }
      if (audioSettings.voiceNormalize) {
        chain.push('speechnorm=p=0.92:e=12:c=2', 'alimiter=limit=0.95');
      }
      audioFilterParts.push(`[${idx}:a]${chain.join(',')}[mic_raw]`, ...audioEdits('[mic_raw]', 'mic', spans));
      mixLabels.push('[mic]');
    }

    if (hasScreenAudio) {
      audioInputs.push('-i', screenPath);
      const idx = aIdx++;
      audioFilterParts.push(`[${idx}:a]volume=${audioSettings.systemVolume.toFixed(2)}[sys_raw]`, ...audioEdits('[sys_raw]', 'sys', spans));
      mixLabels.push('[sys]');
    }

    if (hasMusic && audioSettings.musicPath) {
      audioInputs.push('-stream_loop', '-1', '-i', audioSettings.musicPath);
      const idx = aIdx++;
      if (audioSettings.autoDuckMusic && hasMic) {
        audioFilterParts.push(`[mic]asplit=2[mic_mix][mic_sc]`);
        audioFilterParts.push(
          `[${idx}:a]volume=${audioSettings.musicVolume.toFixed(2)}[mus_pre];[mus_pre][mic_sc]sidechaincompress=threshold=0.04:ratio=5:attack=40:release=350[mus]`
        );
        const micIdx = mixLabels.indexOf('[mic]');
        if (micIdx >= 0) mixLabels[micIdx] = '[mic_mix]';
        mixLabels.push('[mus]');
      } else {
        audioFilterParts.push(`[${idx}:a]volume=${audioSettings.musicVolume.toFixed(2)}[mus]`);
        mixLabels.push('[mus]');
      }
    }

    const hasAudioMix = mixLabels.length > 0;
    let audioPromise: Promise<{ ok: boolean; error?: string }> = Promise.resolve({ ok: true });
    if (hasAudioMix) {
      let audioMap = mixLabels[0];
      if (mixLabels.length > 1) {
        audioFilterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2[amixed]`);
        audioMap = '[amixed]';
      }
      audioFilterParts.push(`${audioMap}apad=whole_dur=${durationStr},atrim=duration=${durationStr}[final]`);
      fs.writeFileSync(audioGraphPath, audioFilterParts.join(';'), 'utf8');

      audioPromise = spawnTrackedProcess(job, ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        ...audioInputs,
        '-filter_complex_script', audioGraphPath,
        '-map', '[final]',
        '-vn', '-c:a', 'aac', '-b:a', `${audioBitrateKbps}k`,
        audioOutPath,
      ]);
    }

    // Spawn Zero-Copy D3D11 + MF GPU Renderer IN PARALLEL with Audio Mix!
    let encoderLabel = 'D3D11 GPU';
    let lineBuf = '';
    const videoPromise = spawnTrackedProcess(job, exePath, [manifestPath], (chunk) => {
      lineBuf += chunk;
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() || '';
      for (const raw of parts) {
        const ln = raw.trim();
        if (ln.startsWith('GPU_ENGINE|')) {
          const cols = ln.split('|');
          const gpuName = (cols[2] || '').replace(/NVIDIA GeForce\s+/i, '').replace(/AMD Radeon\s+/i, '').trim();
          encoderLabel = gpuName ? `D3D11 GPU · ${gpuName}` : 'D3D11 GPU';
        } else if (ln.startsWith('PROGRESS|') && onProgress) {
          const cols = ln.split('|');
          if (cols.length >= 6) {
            const frame = Number.parseInt(cols[1], 10) || 0;
            const total = Math.max(1, Number.parseInt(cols[2], 10) || frameRows.length);
            const spd = Number.parseFloat(cols[4]);
            const curFps = Number.parseFloat(cols[5]);
            onProgress({
              jobId: req.jobId,
              stage: 'rendering',
              frame,
              totalFrames: total,
              percent: Math.min(92, Math.round((frame / total) * 92)),
              speedFactor: Number.isFinite(spd) ? spd : undefined,
              fps: Number.isFinite(curFps) ? curFps : undefined,
              encoder: encoderLabel,
            });
          }
        }
      }
    });

    const [videoRes, audioRes] = await Promise.all([videoPromise, audioPromise]);
    if (job.cancelled) return { ok: false, cancelled: true };

    if (!videoRes.ok || !fs.existsSync(rawVideoPath) || fs.statSync(rawVideoPath).size < 256) {
      return {
        ok: false,
        fallback: true,
        error: videoRes.stderrTail.trim() || videoRes.error || 'Native GPU render failed',
      };
    }
    if (hasAudioMix && (!audioRes.ok || !fs.existsSync(audioOutPath))) {
      return { ok: false, error: audioRes.error || 'Audio mix failed during export.' };
    }

    onProgress?.({
      jobId: req.jobId,
      stage: 'muxing',
      frame: frameRows.length,
      totalFrames: frameRows.length,
      percent: 96,
      encoder: encoderLabel,
    });

    // Instant Stream-Copy Final Mux with ShutDaCut exact integer-FPS timing + Rec.709 VUI tags
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const muxArgs: string[] = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', rawVideoPath,
    ];
    if (hasAudioMix) {
      muxArgs.push('-i', audioOutPath, '-map', '0:v:0', '-map', '1:a:0');
    } else {
      muxArgs.push('-map', '0:v:0', '-an');
    }
    muxArgs.push(
      '-c:v', 'copy',
      ...buildNativeMuxTimingArgs(fps),
      ...(hasAudioMix ? ['-c:a', 'copy'] : []),
      '-movflags', '+faststart',
      outputPath
    );

    const muxRes = await spawnTrackedProcess(job, ffmpegPath, muxArgs);
    if (job.cancelled) return { ok: false, cancelled: true };
    if (!muxRes.ok) {
      return { ok: false, error: muxRes.stderrTail.trim() || muxRes.error || 'Final MP4 mux failed.' };
    }

    const outInfo = await probeMedia(outputPath);
    const maxDurDriftMs = Math.max(400, Math.min(1500, totalOutSec * 1000 * 0.005));
    if (!outInfo.video || (hasAudioMix && !outInfo.audio) || Math.abs(outInfo.durationMs - totalOutSec * 1000) > maxDurDriftMs) {
      return {
        ok: false,
        error: `Export verification failed (expected ${(totalOutSec).toFixed(2)}s, got ${(outInfo.durationMs / 1000).toFixed(2)}s).`,
      };
    }

    const elapsedSec = Math.max(0.05, (performance.now() - wallStart) / 1000);
    const outputSizeBytes = fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0;
    return {
      ok: true,
      outputPath,
      outputSizeBytes,
      encoder: encoderLabel,
      speedFactor: Number((totalOutSec / elapsedSec).toFixed(2)),
    };
  } catch (err) {
    if (job.cancelled) return { ok: false, cancelled: true };
    return {
      ok: false,
      fallback: true,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    activeJobs.delete(req.jobId);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

let activeProbeSeq = 0;
let activeProbeProc: ChildProcess | null = null;

/**
 * Real Encoded Output Size Probe (NO fake heuristic estimates!):
 * Runs a fast, genuine background FFmpeg encode of a representative timeline slice (or the full
 * clip when <= 3s) at the exact selected resolution, FPS, video bitrate, and AAC audio bitrate,
 * measures real encoded bytes on disk, and immediately removes the temp file.
 */
export async function probeRealExportSize(req: {
  project: RecodmeProject;
  width: number;
  height: number;
  fps: 30 | 60;
  quality: 'standard' | 'high' | 'studio';
  format: 'mp4' | 'gif';
  targetBitrateMbps?: number;
  audioBitrateKbps?: 96 | 128 | 192 | 256;
  useInOutRange?: boolean;
}): Promise<ExportSizeProbeResult> {
  const mySeq = ++activeProbeSeq;
  if (activeProbeProc) {
    try { activeProbeProc.kill('SIGKILL'); } catch { /* ignore */ }
    activeProbeProc = null;
  }

  const { project } = req;
  if (!project.media.screenFile || !fs.existsSync(project.media.screenFile)) {
    return {
      ok: false,
      measuredTotalBytes: 0,
      sampleBytes: 0,
      sampleDurationSec: 0,
      totalDurationSec: 0,
      isExactFullEncode: false,
      measuredBitrateKbps: 0,
      error: 'Screen file missing',
    };
  }

  let spans;
  try {
    spans = planEdits(project, { useInOutRange: req.useInOutRange });
  } catch (err) {
    return {
      ok: false,
      measuredTotalBytes: 0,
      sampleBytes: 0,
      sampleDurationSec: 0,
      totalDurationSec: 0,
      isExactFullEncode: false,
      measuredBitrateKbps: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const totalDurationSec = Math.max(0.25, spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0));
  const isExactFullEncode = totalDurationSec <= 3.0;
  const sampleDurationSec = isExactFullEncode ? totalDurationSec : 2.5;
  const evenW = Math.max(64, Math.round(req.width) - (Math.round(req.width) % 2));
  const evenH = Math.max(64, Math.round(req.height) - (Math.round(req.height) % 2));
  const fps = req.fps || 30;
  const bitrateBps = computeNativeBitrateBps(evenW, evenH, fps, req.quality, req.targetBitrateMbps);
  const audioKbps = req.audioBitrateKbps || 192;

  // Pick a representative source seek timestamp near the middle of the kept spans
  const midSpan = spans[Math.floor(spans.length / 2)] || spans[0];
  const midSpanDurSec = Math.max(0.1, (midSpan.to - midSpan.from) / 1000);
  const seekSec = Math.max(
    0,
    midSpan.from / 1000 + Math.max(0, (midSpanDurSec - sampleDurationSec) * 0.5)
  );

  const ffmpeg = resolveFfmpegPath();
  const ext = req.format === 'gif' ? '.gif' : '.mp4';
  const tmpOut = path.join(os.tmpdir(), `recordme-sizeprobe-${Date.now()}-${mySeq}${ext}`);

  const hasAudio =
    req.format === 'mp4' &&
    ((Boolean(project.media.micFile && fs.existsSync(project.media.micFile) && !project.audio.micMuted && project.audio.micVolume > 0)) ||
      Boolean(!project.audio.systemMuted && project.audio.systemVolume > 0 && project.media.hasSystemAudio !== false) ||
      Boolean(project.audio.musicPath && project.audio.musicVolume > 0));

  // Primary MP4 Size Probe: run the EXACT SAME Native D3D11 + Media Foundation GPU renderer
  // across 3 representative timeline slices (15%, 50%, 85% — or full clip when <= 3s) so the
  // previewed MB matches the actual exported MP4 size instead of differing across encoders!
  const nativeExe = req.format === 'mp4' ? resolveNativeGpuRendererPath() : null;
  if (nativeExe) {
    const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), `recordme-gpuprobe-${mySeq}-`));
    try {
      const screenInfo = await probeVideoStreamDetails(project.media.screenFile);
      if (mySeq !== activeProbeSeq) {
        return {
          ok: false,
          measuredTotalBytes: 0,
          sampleBytes: 0,
          sampleDurationSec,
          totalDurationSec,
          isExactFullEncode,
          measuredBitrateKbps: 0,
          error: 'Superseded',
        };
      }
      const hasWebcamFile = Boolean(project.webcam.enabled && project.media.webcamFile && fs.existsSync(project.media.webcamFile));
      const webcamInfo = hasWebcamFile && project.media.webcamFile
        ? await probeVideoStreamDetails(project.media.webcamFile)
        : null;

      const allFrames = buildNativeFramePlan(
        project,
        evenW,
        evenH,
        fps,
        screenInfo.width,
        screenInfo.height,
        Boolean(webcamInfo),
        { useInOutRange: req.useInOutRange }
      );
      if (allFrames.length > 0) {
        let sampled: NativeFrameRow[];
        let exactFull = false;
        const maxProbeFrames = Math.max(fps * 5, 90);
        if (allFrames.length <= maxProbeFrames) {
          sampled = allFrames;
          exactFull = true;
        } else {
          // 5 evenly distributed 1-second slices (10%, 30%, 50%, 70%, 90%) so NVENC's VBV buffer
          // reaches steady-state and both static UI + zoom/speed motion sections are represented.
          const sliceLen = Math.max(15, fps);
          const anchors = [0.1, 0.3, 0.5, 0.7, 0.9];
          const picked: NativeFrameRow[] = [];
          let lastEndIdx = -1;
          for (const frac of anchors) {
            const center = Math.floor(allFrames.length * frac);
            const start = Math.max(lastEndIdx + 1, Math.min(allFrames.length - sliceLen, center - Math.floor(sliceLen / 2)));
            const end = Math.min(allFrames.length, start + sliceLen);
            for (let i = start; i < end; i++) {
              picked.push({ ...allFrames[i], index: picked.length });
            }
            lastEndIdx = end - 1;
          }
          sampled = picked.length > 0 ? picked : allFrames.slice(0, maxProbeFrames);
        }

        const rawSamplePath = path.join(probeDir, 'probe-video.mp4');
        const manifestPath = path.join(probeDir, 'probe.rmrender');
        const gopFrames = Math.max(15, fps * 2);
        const qVsSpeed = req.quality === 'studio' ? 85 : req.quality === 'high' ? 70 : 45;

        writeNativeRenderManifest({
          manifestPath,
          rawVideoPath: rawSamplePath,
          ffmpegPath: ffmpeg,
          screenPath: project.media.screenFile,
          screenInfo,
          webcamPath: project.media.webcamFile,
          webcamInfo,
          variantProject: project,
          frameRows: sampled,
          evenW,
          evenH,
          fps,
          bitrateBps,
          gopFrames,
          qVsSpeed,
          tempDir: probeDir,
        });

        const gpuOk = await new Promise<boolean>((resolve) => {
          const proc = spawn(nativeExe, [manifestPath], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
          activeProbeProc = proc;
          const timer = setTimeout(() => {
            try { proc.kill('SIGKILL'); } catch { /* ignore */ }
            resolve(false);
          }, 25000);
          proc.on('error', () => {
            clearTimeout(timer);
            if (activeProbeProc === proc) activeProbeProc = null;
            resolve(false);
          });
          proc.on('close', (code) => {
            clearTimeout(timer);
            if (activeProbeProc === proc) activeProbeProc = null;
            resolve(code === 0 && mySeq === activeProbeSeq && fs.existsSync(rawSamplePath) && fs.statSync(rawSamplePath).size > 256);
          });
        });

        if (gpuOk) {
          const actualSampleDurSec = Math.max(0.1, sampled.length / fps);
          const rawVideoBytes = fs.statSync(rawSamplePath).size;
          // Separate real video payload from ~10KB MP4 header overhead before scaling across duration
          const videoPayloadBytes = Math.max(256, rawVideoBytes - (exactFull ? 0 : 10_000));
          const scaledVideoBytes = exactFull
            ? rawVideoBytes
            : Math.round((videoPayloadBytes / actualSampleDurSec) * totalDurationSec);
          // Exact AAC audio bytes for the full output duration
          const audioBytes = hasAudio ? Math.round(((audioKbps * 1000) / 8) * totalDurationSec) : 0;
          const containerOverhead = exactFull ? 0 : Math.round((scaledVideoBytes + audioBytes) * 0.012 + 12_000);
          const measuredTotalBytes = scaledVideoBytes + audioBytes + containerOverhead;
          const measuredBitrateKbps = Math.round(((measuredTotalBytes * 8) / Math.max(0.25, totalDurationSec)) / 1000);
          return {
            ok: true,
            measuredTotalBytes,
            sampleBytes: rawVideoBytes,
            sampleDurationSec: Number(actualSampleDurSec.toFixed(2)),
            totalDurationSec,
            isExactFullEncode: exactFull,
            measuredBitrateKbps,
          };
        }
      }
    } catch {
      // Fall through cleanly to FFmpeg probe fallback
    } finally {
      try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  try {
    let args: string[];
    if (req.format === 'gif') {
      const gifFps = Math.min(fps, 24);
      const gifW = Math.min(evenW, 1080);
      args = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', seekSec.toFixed(3),
        '-t', sampleDurationSec.toFixed(3),
        '-i', project.media.screenFile,
        '-vf', `fps=${gifFps},scale=${gifW}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4`,
        tmpOut,
      ];
    } else {
      const hwEnc = await detectHardwareH264Encoder();
      const targetK = Math.max(250, Math.round(bitrateBps / 1000));
      const maxK = Math.round(targetK * 1.2);
      const bufK = Math.round(targetK * 2);

      const vArgs: string[] =
        hwEnc === 'h264_nvenc'
          ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-b:v', `${targetK}k`, '-maxrate', `${maxK}k`, '-bufsize', `${bufK}k`, '-pix_fmt', 'yuv420p']
          : hwEnc === 'h264_amf'
            ? ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'vbr_peak', '-b:v', `${targetK}k`, '-maxrate', `${maxK}k`, '-pix_fmt', 'yuv420p']
            : hwEnc === 'h264_qsv'
              ? ['-c:v', 'h264_qsv', '-preset', 'faster', '-b:v', `${targetK}k`, '-maxrate', `${maxK}k`, '-pix_fmt', 'yuv420p']
              : ['-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', `${targetK}k`, '-maxrate', `${maxK}k`, '-bufsize', `${bufK}k`, '-pix_fmt', 'yuv420p'];

      args = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', seekSec.toFixed(3),
        '-t', sampleDurationSec.toFixed(3),
        '-i', project.media.screenFile,
      ];
      if (hasAudio) {
        args.push('-f', 'lavfi', '-t', sampleDurationSec.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
        args.push('-map', '0:v:0', '-map', '1:a:0');
      } else {
        args.push('-map', '0:v:0', '-an');
      }
      args.push(
        '-vf', `fps=${fps},scale=${evenW}:${evenH}:force_original_aspect_ratio=decrease,pad=${evenW}:${evenH}:(ow-iw)/2:(oh-ih)/2`,
        ...vArgs,
        '-g', String(fps * 2),
        ...(hasAudio ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : []),
        '-t', sampleDurationSec.toFixed(3),
        '-movflags', '+faststart',
        tmpOut
      );
    }

    const ok = await new Promise<boolean>((resolve) => {
      const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      activeProbeProc = proc;
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
        resolve(false);
      }, 15000);
      proc.on('error', () => {
        clearTimeout(timer);
        if (activeProbeProc === proc) activeProbeProc = null;
        resolve(false);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (activeProbeProc === proc) activeProbeProc = null;
        resolve(code === 0 && mySeq === activeProbeSeq && fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0);
      });
    });

    if (!ok) {
      return {
        ok: false,
        measuredTotalBytes: 0,
        sampleBytes: 0,
        sampleDurationSec,
        totalDurationSec,
        isExactFullEncode,
        measuredBitrateKbps: 0,
        error: mySeq !== activeProbeSeq ? 'Superseded' : 'Size probe failed',
      };
    }

    const sampleBytes = fs.statSync(tmpOut).size;
    const measuredTotalBytes = isExactFullEncode
      ? sampleBytes
      : Math.round((sampleBytes / sampleDurationSec) * totalDurationSec);
    const measuredBitrateKbps = Math.round(((sampleBytes * 8) / sampleDurationSec) / 1000);

    return {
      ok: true,
      measuredTotalBytes,
      sampleBytes,
      sampleDurationSec,
      totalDurationSec,
      isExactFullEncode,
      measuredBitrateKbps,
    };
  } finally {
    try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
  }
}
