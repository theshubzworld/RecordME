import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import type { AudioSettings, CaptionCue } from '../shared/types';

const execFileAsync = promisify(execFile);

/**
 * Fast-remuxes Chromium MediaRecorder WebM files with FFmpeg (-c copy)
 * so EBML duration and cue points exist -> eliminates video.duration === Infinity
 * and makes timeline scrubbing & export seeking instantaneous.
 */
export async function remuxSeekableWebm(filePath: string): Promise<void> {
  if (!filePath || !fs.existsSync(filePath)) return;
  const ffmpeg = resolveFfmpegPath();
  const tmpOut = `${filePath}.seekable.webm`;
  try {
    await execFileAsync(ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      filePath,
      '-c',
      'copy',
      tmpOut,
    ]);
    if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0) {
      fs.renameSync(tmpOut, filePath);
    }
  } catch {
    fs.rmSync(tmpOut, { force: true });
  }
}

export function resolveFfmpegPath(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const staticPath = require('ffmpeg-static');
    if (typeof staticPath === 'string') {
      const unpacked = staticPath.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
      if (fs.existsSync(unpacked)) return unpacked;
      if (fs.existsSync(staticPath)) return staticPath;
    }
  } catch {
    // fallback to system ffmpeg
  }
  const winDefault = 'C:\\ffmpeg\\bin\\ffmpeg.exe';
  if (fs.existsSync(winDefault)) return winDefault;
  return 'ffmpeg';
}

export interface ExportSessionOptions {
  width: number;
  height: number;
  fps: number;
  format: 'mp4' | 'gif';
  quality: 'standard' | 'high' | 'studio';
  outputPath: string;
}

export interface ActiveExportSession {
  id: string;
  options: ExportSessionOptions;
  tempVideoPath: string;
  proc: ChildProcess;
  stderr: string;
  donePromise: Promise<void>;
}

const sessions = new Map<string, ActiveExportSession>();

function crfForQuality(q: ExportSessionOptions['quality']): string {
  if (q === 'studio') return '15';
  if (q === 'high') return '18';
  return '22';
}

export function startFrameExportSession(options: ExportSessionOptions): { sessionId: string } {
  const ffmpeg = resolveFfmpegPath();
  const id = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const evenW = options.width - (options.width % 2);
  const evenH = options.height - (options.height % 2);
  const tempVideoPath = path.join(os.tmpdir(), `recodme-${id}-video.mp4`);

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'rawvideo',
    '-pixel_format', 'rgba',
    '-video_size', `${evenW}x${evenH}`,
    '-framerate', String(options.fps),
    '-i', 'pipe:0',
    '-c:v', 'libx264',
    '-preset', options.quality === 'studio' ? 'slow' : 'veryfast',
    '-crf', crfForQuality(options.quality),
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    tempVideoPath,
  ];

  const proc = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const donePromise = new Promise<void>((resolve, reject) => {
    proc.once('error', reject);
    proc.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });

  sessions.set(id, {
    id,
    options: { ...options, width: evenW, height: evenH },
    tempVideoPath,
    proc,
    stderr,
    donePromise,
  });

  return { sessionId: id };
}

export async function writeExportFrame(sessionId: string, rgbaData: Uint8Array): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session || !session.proc.stdin || session.proc.stdin.destroyed) {
    throw new Error('Export session not active');
  }
  const buf = Buffer.from(rgbaData.buffer, rgbaData.byteOffset, rgbaData.byteLength);
  if (!session.proc.stdin.write(buf)) {
    await new Promise<void>((resolve) => session.proc.stdin!.once('drain', resolve));
  }
}

export async function finishExportSession(
  sessionId: string,
  audioContext: {
    screenPath?: string | null;
    micPath?: string | null;
    audioSettings: AudioSettings;
    trimRegions: { startMs: number; endMs: number }[];
  }
): Promise<{ outputPath: string }> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error('Export session not found');
  sessions.delete(sessionId);

  session.proc.stdin?.end();
  await session.donePromise;

  const ffmpeg = resolveFfmpegPath();
  const { options, tempVideoPath } = session;
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  if (options.format === 'gif') {
    const palettePath = path.join(os.tmpdir(), `recodme-${sessionId}-palette.png`);
    const gifFps = Math.min(options.fps, 24);
    const scaleFilter = `fps=${gifFps},scale=${Math.min(options.width, 1080)}:-1:flags=lanczos`;
    await execFileAsync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', tempVideoPath,
      '-vf', `${scaleFilter},palettegen=stats_mode=diff`,
      palettePath,
    ]);
    await execFileAsync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', tempVideoPath,
      '-i', palettePath,
      '-lavfi', `${scaleFilter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4`,
      options.outputPath,
    ]);
    fs.rmSync(palettePath, { force: true });
    fs.rmSync(tempVideoPath, { force: true });
    return { outputPath: options.outputPath };
  }

  // MP4: mux processed audio tracks if present
  const { screenPath, micPath, audioSettings } = audioContext;
  const inputs: string[] = ['-i', tempVideoPath];
  const filterParts: string[] = [];
  const mixLabels: string[] = [];

  const hasMic = Boolean(micPath && fs.existsSync(micPath) && !audioSettings.micMuted && audioSettings.micVolume > 0.01);
  const hasMusic = Boolean(audioSettings.musicPath && fs.existsSync(audioSettings.musicPath) && audioSettings.musicVolume > 0.01);
  const hasScreenAudio = Boolean(screenPath && fs.existsSync(screenPath) && !audioSettings.systemMuted && audioSettings.systemVolume > 0.01);

  let nextIdx = 1;
  if (hasMic && micPath) {
    inputs.push('-i', micPath);
    const idx = nextIdx++;
    const chain = [`volume=${audioSettings.micVolume.toFixed(2)}`];
    if (audioSettings.noiseReduction) {
      chain.push('highpass=f=80', 'lowpass=f=10000', 'afftdn=nr=10:nf=-45:tn=1');
    }
    if (audioSettings.voiceNormalize) {
      chain.push('speechnorm=p=0.92:e=12:c=2', 'alimiter=limit=0.95');
    }
    filterParts.push(`[${idx}:a]${chain.join(',')}[mic]`);
    mixLabels.push('[mic]');
  }

  if (hasScreenAudio && screenPath) {
    // Check if screen file actually has an audio stream before mapping
    try {
      await execFileAsync(ffmpeg, ['-hide_banner', '-i', screenPath, '-map', '0:a:0', '-t', '0.05', '-f', 'null', '-']);
      inputs.push('-i', screenPath);
      const idx = nextIdx++;
      filterParts.push(`[${idx}:a]volume=${audioSettings.systemVolume.toFixed(2)}[sys]`);
      mixLabels.push('[sys]');
    } catch {
      // screen recording has no system audio stream
    }
  }

  if (hasMusic && audioSettings.musicPath) {
    inputs.push('-stream_loop', '-1', '-i', audioSettings.musicPath);
    const idx = nextIdx++;
    if (audioSettings.autoDuckMusic && hasMic) {
      // Sidechain duck background music smoothly whenever microphone speech is active
      filterParts.push(`[mic]asplit=2[mic_mix][mic_sc]`);
      filterParts.push(
        `[${idx}:a]volume=${audioSettings.musicVolume.toFixed(2)}[mus_pre];[mus_pre][mic_sc]sidechaincompress=threshold=0.04:ratio=5:attack=40:release=350[mus]`
      );
      const micIdx = mixLabels.indexOf('[mic]');
      if (micIdx >= 0) mixLabels[micIdx] = '[mic_mix]';
      mixLabels.push('[mus]');
    } else {
      filterParts.push(`[${idx}:a]volume=${audioSettings.musicVolume.toFixed(2)}[mus]`);
      mixLabels.push('[mus]');
    }
  }

  if (mixLabels.length === 0) {
    fs.copyFileSync(tempVideoPath, options.outputPath);
    fs.rmSync(tempVideoPath, { force: true });
    return { outputPath: options.outputPath };
  }

  let audioMap = mixLabels[0];
  if (mixLabels.length > 1) {
    filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=2[amixed]`);
    audioMap = '[amixed]';
  }

  // Keep audio 100% lip-synced with any trimmed/cut video segments (e.g. AI Silence Removal)
  const sortedTrims = [...(audioContext.trimRegions || [])]
    .filter((r) => Number.isFinite(r.startMs) && Number.isFinite(r.endMs) && r.endMs > r.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (sortedTrims.length > 0) {
    // Build kept intervals [startSec, endSec?]
    const kept: { start: number; end?: number }[] = [];
    let cursor = 0;
    for (const tr of sortedTrims) {
      const s = tr.startMs / 1000;
      const e = tr.endMs / 1000;
      if (s > cursor + 0.02) {
        kept.push({ start: cursor, end: s });
      }
      cursor = Math.max(cursor, e);
    }
    kept.push({ start: cursor });

    if (kept.length > 0) {
      const splitOuts = kept.map((_, i) => `[aspl${i}]`).join('');
      filterParts.push(`${audioMap}asplit=${kept.length}${splitOuts}`);
      const segLabels: string[] = [];
      kept.forEach((seg, i) => {
        const trimExpr =
          seg.end !== undefined
            ? `atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)}`
            : `atrim=start=${seg.start.toFixed(3)}`;
        filterParts.push(`[aspl${i}]${trimExpr},asetpts=PTS-STARTPTS[aseg${i}]`);
        segLabels.push(`[aseg${i}]`);
      });
      if (segLabels.length === 1) {
        audioMap = segLabels[0];
      } else {
        filterParts.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=0:a=1[aout]`);
        audioMap = '[aout]';
      }
    }
  }

  await execFileAsync(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...inputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '0:v:0',
    '-map', audioMap,
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    '-movflags', '+faststart',
    options.outputPath,
  ]);

  fs.rmSync(tempVideoPath, { force: true });
  return { outputPath: options.outputPath };
}

export function cancelExportSession(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  try {
    session.proc.kill('SIGKILL');
  } catch {
    // ignore
  }
  fs.rmSync(session.tempVideoPath, { force: true });
}

export async function copyFileToWindowsClipboard(filePath: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const escaped = filePath.replace(/'/g, "''");
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Set-Clipboard -LiteralPath '${escaped}'`,
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function runLocalWhisper(
  audioPath: string,
  whisperExePath: string,
  modelPath: string
): Promise<CaptionCue[]> {
  const ffmpeg = resolveFfmpegPath();
  const wavPath = path.join(os.tmpdir(), `recodme-whisper-${Date.now()}.wav`);
  const outPrefix = path.join(os.tmpdir(), `recodme-whisper-out-${Date.now()}`);

  try {
    await execFileAsync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', audioPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath,
    ]);

    await execFileAsync(whisperExePath, [
      '-m', modelPath,
      '-f', wavPath,
      '-oj',
      '-of', outPrefix,
    ]);

    const jsonFile = `${outPrefix}.json`;
    const raw = JSON.parse(fs.readFileSync(jsonFile, 'utf-8'));
    const transcription = Array.isArray(raw?.transcription) ? raw.transcription : [];
    const cues: CaptionCue[] = transcription
      .map((item: { offsets?: { from?: number; to?: number }; text?: string }, i: number) => {
        const startMs = Number(item?.offsets?.from ?? 0);
        const endMs = Number(item?.offsets?.to ?? startMs + 1000);
        const text = String(item?.text ?? '').trim();
        if (!text) return null;
        const wordsRaw = text.split(/\s+/);
        const span = Math.max(100, endMs - startMs);
        const step = span / Math.max(1, wordsRaw.length);
        const words = wordsRaw.map((word, wi) => ({
          word,
          startMs: Math.round(startMs + wi * step),
          endMs: Math.round(startMs + (wi + 1) * step),
        }));
        return {
          id: `cap-${i}-${startMs}`,
          startMs,
          endMs,
          text,
          words,
        };
      })
      .filter(Boolean);

    fs.rmSync(jsonFile, { force: true });
    return cues;
  } finally {
    fs.rmSync(wavPath, { force: true });
  }
}
