import { audioEdits, type EditSpan } from '../shared/audioPlan';
import { probeMedia } from './recordingFiles';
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

export type HardwareEncoderKind = 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'libx264';

let cachedEncoder: HardwareEncoderKind | null = null;
let encoderProbePromise: Promise<HardwareEncoderKind> | null = null;

export function encoderDisplayLabel(enc: HardwareEncoderKind): string {
  if (enc === 'h264_nvenc') return 'NVENC GPU';
  if (enc === 'h264_amf') return 'AMF GPU';
  if (enc === 'h264_qsv') return 'QSV GPU';
  return 'CPU x264';
}

export async function detectHardwareH264Encoder(): Promise<HardwareEncoderKind> {
  if (cachedEncoder) return cachedEncoder;
  if (encoderProbePromise) return encoderProbePromise;
  encoderProbePromise = (async () => {
    const ffmpeg = resolveFfmpegPath();
    const candidates: HardwareEncoderKind[] =
      process.platform === 'win32'
        ? ['h264_nvenc', 'h264_amf', 'h264_qsv']
        : [];
    for (const enc of candidates) {
      try {
        await execFileAsync(
          ffmpeg,
          [
            '-hide_banner',
            '-loglevel', 'error',
            '-f', 'lavfi',
            '-i', 'color=c=black:s=128x128:d=0.04:r=30',
            '-frames:v', '1',
            '-c:v', enc,
            '-pix_fmt', 'yuv420p',
            '-f', 'null',
            '-',
          ],
          { timeout: 4000 }
        );
        cachedEncoder = enc;
        return enc;
      } catch {
        // try next hardware encoder
      }
    }
    cachedEncoder = 'libx264';
    return 'libx264';
  })();
  return encoderProbePromise;
}

function videoEncoderArgs(encoder: HardwareEncoderKind, quality: ExportSessionOptions['quality']): string[] {
  if (encoder === 'h264_nvenc') {
    const cq = quality === 'studio' ? '16' : quality === 'high' ? '20' : '24';
    const preset = quality === 'studio' ? 'p5' : 'p4';
    return ['-c:v', 'h264_nvenc', '-preset', preset, '-rc', 'vbr', '-cq', cq, '-b:v', '0', '-pix_fmt', 'yuv420p'];
  }
  if (encoder === 'h264_amf') {
    const qp = quality === 'studio' ? '16' : quality === 'high' ? '20' : '24';
    return ['-c:v', 'h264_amf', '-quality', quality === 'studio' ? 'quality' : 'speed', '-rc', 'cqp', '-qp_i', qp, '-qp_p', qp, '-pix_fmt', 'yuv420p'];
  }
  if (encoder === 'h264_qsv') {
    const q = quality === 'studio' ? '17' : quality === 'high' ? '21' : '25';
    return ['-c:v', 'h264_qsv', '-preset', 'faster', '-global_quality', q, '-pix_fmt', 'yuv420p'];
  }
  return [
    '-c:v', 'libx264',
    '-preset', quality === 'studio' ? 'medium' : 'veryfast',
    '-crf', crfForQuality(quality),
    '-pix_fmt', 'yuv420p',
  ];
}

export interface ExportSessionOptions {
  width: number;
  height: number;
  fps: number;
  format: 'mp4' | 'gif';
  quality: 'standard' | 'high' | 'studio';
  outputPath: string;
  forceCpu?: boolean;
}

export interface ActiveExportSession {
  id: string;
  options: ExportSessionOptions;
  encoder: HardwareEncoderKind;
  tempVideoPath: string;
  proc: ChildProcess;
  stderr: string;
  donePromise: Promise<void>;
  writeChain: Promise<void>;
  frames: number;
  abort: AbortController;
}

export interface ActiveH264Session {
  id: string;
  options: ExportSessionOptions;
  tempH264Path: string;
  stream: fs.WriteStream;
  writeChain: Promise<void>;
  frames: number;
  abort: AbortController;
}

const sessions = new Map<string, ActiveExportSession>();
const h264Sessions = new Map<string, ActiveH264Session>();
export const hasActiveExports = () => sessions.size > 0 || h264Sessions.size > 0;

function crfForQuality(q: ExportSessionOptions['quality']): string {
  if (q === 'studio') return '15';
  if (q === 'high') return '18';
  return '22';
}

export async function startFrameExportSession(
  options: ExportSessionOptions
): Promise<{ sessionId: string; encoder: string }> {
  const ffmpeg = resolveFfmpegPath();
  const encoder: HardwareEncoderKind =
    options.forceCpu || options.format === 'gif' ? 'libx264' : await detectHardwareH264Encoder();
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
    ...videoEncoderArgs(encoder, options.quality),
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
      else reject(new Error(`FFmpeg (${encoder}) exited with code ${code}: ${stderr.trim()}`));
    });
  });

  donePromise.catch(() => {}); // finish awaits this promise, cancellation may close first
  proc.stdin?.on('error', () => {});
  sessions.set(id, {
    frames: 0,
    abort: new AbortController(),
    id,
    options: { ...options, width: evenW, height: evenH },
    encoder,
    tempVideoPath,
    proc,
    stderr,
    donePromise,
    writeChain: Promise.resolve(),
  });

  return { sessionId: id, encoder: encoderDisplayLabel(encoder) };
}

export async function writeExportFrame(sessionId: string, rgbaData: Uint8Array): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session || !session.proc.stdin || session.proc.stdin.destroyed) {
    throw new Error('Export session not active');
  }
  const buf = Buffer.from(rgbaData.buffer, rgbaData.byteOffset, rgbaData.byteLength);
  // Serialize stdin writes in strict arrival order while allowing renderer IPC pipelining
  const next = session.writeChain.then(
    () =>
      new Promise<void>((resolve, reject) => {
        if (!session.proc.stdin || session.proc.stdin.destroyed) {
          reject(new Error('Export session closed'));
          return;
        }
        const ok = session.proc.stdin.write(buf, (err) => (err ? reject(err) : undefined));
        session.frames++;
        if (ok) resolve();
        else session.proc.stdin.once('drain', resolve);
      })
  );
  session.writeChain = next.catch(() => {});
  return next;
}

export async function finishExportSession(
  sessionId: string,
  audioContext: {
    screenPath?: string | null;
    micPath?: string | null;
    audioSettings: AudioSettings;
    spans: EditSpan[];
    hasSystemAudio?: boolean;
  }
): Promise<{ outputPath: string }> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error('Export session not found');
  const graph = session.tempVideoPath + '.filters';
  const palettePath = session.tempVideoPath + '.png';
  const signal = session.abort.signal;
  try {
    await session.writeChain;
    session.proc.stdin?.end();
    await session.donePromise;

    const ffmpeg = resolveFfmpegPath();
    const { options, tempVideoPath } = session;
    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

    if (options.format === 'gif') {

      const gifFps = Math.min(options.fps, 24);
      const scaleFilter = `fps=${gifFps},scale=${Math.min(options.width, 1080)}:-1:flags=lanczos`;
      await execFileAsync(ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', tempVideoPath,
        '-vf', `${scaleFilter},palettegen=stats_mode=diff`,
        palettePath,
      ], {signal});
      await execFileAsync(ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', tempVideoPath,
        '-i', palettePath,
        '-lavfi', `${scaleFilter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4`,
        options.outputPath,
      ], {signal});
      fs.rmSync(palettePath, { force: true });
      fs.rmSync(tempVideoPath, { force: true });
      return { outputPath: options.outputPath };
    }

    // MP4: mux processed audio tracks if present
    const { screenPath, micPath, audioSettings, spans } = audioContext;
    const duration = (session.frames / options.fps).toFixed(8);
    if (!audioSettings.micMuted && audioSettings.micVolume > 0 && micPath && !fs.existsSync(micPath))
      throw new Error('Microphone file missing. Restore it or mute Mic to export.');
    if (audioSettings.musicVolume > 0 && audioSettings.musicPath && !fs.existsSync(audioSettings.musicPath))
      throw new Error('Background music file missing. Relink or remove it to export.');
    const inputs: string[] = ['-i', tempVideoPath];
    const filterParts: string[] = [];
    const mixLabels: string[] = [];

    const hasMic = Boolean(micPath && fs.existsSync(micPath) && !audioSettings.micMuted && audioSettings.micVolume > 0);
    const hasMusic = Boolean(audioSettings.musicPath && fs.existsSync(audioSettings.musicPath) && audioSettings.musicVolume > 0);
    const hasScreenAudio = Boolean(screenPath && fs.existsSync(screenPath) && !audioSettings.systemMuted && audioSettings.systemVolume > 0);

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
      filterParts.push(`[${idx}:a]${chain.join(',')}[mic_raw]`, ...audioEdits('[mic_raw]', 'mic', spans));
      mixLabels.push('[mic]');
    }

    if (hasScreenAudio && screenPath) {
      const info = await probeMedia(screenPath);
      if (info.audio) {
        inputs.push('-i', screenPath);
        const idx = nextIdx++;
        filterParts.push(`[${idx}:a]volume=${audioSettings.systemVolume.toFixed(2)}[sys_raw]`, ...audioEdits('[sys_raw]', 'sys', spans));
        mixLabels.push('[sys]');
      } else if (audioContext.hasSystemAudio) {
        throw new Error('System audio missing. Check the original or mute System to export.');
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
      filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2[amixed]`);
      audioMap = '[amixed]';
    }
    filterParts.push(audioMap + 'apad=whole_dur=' + duration + ',atrim=duration=' + duration + '[final]');
    fs.writeFileSync(graph, filterParts.join(';'));
    await execFileAsync(ffmpeg, [
      '-y','-hide_banner','-loglevel','error', ...inputs, '-filter_complex_script', graph,
      '-map','0:v:0','-map','[final]', '-c:v','copy','-c:a','aac','-b:a','192k',
      '-movflags','+faststart',options.outputPath,
    ], {signal});
    const output = await probeMedia(options.outputPath);
    if (!output.audio || !output.video || Math.abs(output.durationMs - Number(duration)*1000) > 100)
      throw new Error('Export duration or audio verification failed');
    return { outputPath: options.outputPath };
  } finally {
    sessions.delete(sessionId);
    for (const file of [session.tempVideoPath, graph, palettePath]) {
      try { fs.rmSync(file, {force:true}); } catch { /* locked temporary file */ }
    }
  }
}

export function startH264ExportSession(options: ExportSessionOptions): { sessionId: string; encoder: string } {
  const id = `exp-wc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const evenW = options.width - (options.width % 2);
  const evenH = options.height - (options.height % 2);
  const tempH264Path = path.join(os.tmpdir(), `recodme-${id}.h264`);
  const stream = fs.createWriteStream(tempH264Path);
  stream.on('error', () => {});
  h264Sessions.set(id, {
    id,
    options: { ...options, width: evenW, height: evenH },
    tempH264Path,
    stream,
    writeChain: Promise.resolve(),
    frames: 0,
    abort: new AbortController(),
  });
  return { sessionId: id, encoder: 'WebCodecs GPU' };
}

export async function writeH264ExportChunk(sessionId: string, annexB: Uint8Array, frameCount: number): Promise<void> {
  const session = h264Sessions.get(sessionId);
  if (!session || session.stream.destroyed) throw new Error('H264 export session not active');
  const buf = Buffer.from(annexB.buffer, annexB.byteOffset, annexB.byteLength);
  const next = session.writeChain.then(
    () =>
      new Promise<void>((resolve, reject) => {
        if (session.stream.destroyed) {
          reject(new Error('H264 export session closed'));
          return;
        }
        const ok = session.stream.write(buf, (err) => (err ? reject(err) : undefined));
        session.frames += frameCount;
        if (ok) resolve();
        else session.stream.once('drain', resolve);
      })
  );
  session.writeChain = next.catch(() => {});
  return next;
}

export async function finishH264ExportSession(
  sessionId: string,
  audioContext: {
    screenPath?: string | null;
    micPath?: string | null;
    audioSettings: AudioSettings;
    spans: EditSpan[];
    hasSystemAudio?: boolean;
  }
): Promise<{ outputPath: string }> {
  const session = h264Sessions.get(sessionId);
  if (!session) throw new Error('H264 export session not found');
  const graph = session.tempH264Path + '.filters';
  const signal = session.abort.signal;
  try {
    await session.writeChain;
    await new Promise<void>((resolve, reject) => {
      session.stream.once('error', reject);
      session.stream.end(() => resolve());
    });

    const ffmpeg = resolveFfmpegPath();
    const { options, tempH264Path } = session;
    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

    const { screenPath, micPath, audioSettings, spans } = audioContext;
    const duration = (session.frames / options.fps).toFixed(8);
    if (!audioSettings.micMuted && audioSettings.micVolume > 0 && micPath && !fs.existsSync(micPath))
      throw new Error('Microphone file missing. Restore it or mute Mic to export.');
    if (audioSettings.musicVolume > 0 && audioSettings.musicPath && !fs.existsSync(audioSettings.musicPath))
      throw new Error('Background music file missing. Relink or remove it to export.');

    const inputs: string[] = ['-r', String(options.fps), '-f', 'h264', '-i', tempH264Path];
    const filterParts: string[] = [];
    const mixLabels: string[] = [];

    const hasMic = Boolean(micPath && fs.existsSync(micPath) && !audioSettings.micMuted && audioSettings.micVolume > 0);
    const hasMusic = Boolean(audioSettings.musicPath && fs.existsSync(audioSettings.musicPath) && audioSettings.musicVolume > 0);
    const hasScreenAudio = Boolean(screenPath && fs.existsSync(screenPath) && !audioSettings.systemMuted && audioSettings.systemVolume > 0);

    let nextIdx = 1;
    if (hasMic && micPath) {
      inputs.push('-i', micPath);
      const idx = nextIdx++;
      const chain = [`volume=${audioSettings.micVolume.toFixed(2)}`];
      if (audioSettings.noiseReduction) chain.push('highpass=f=80', 'lowpass=f=10000', 'afftdn=nr=10:nf=-45:tn=1');
      if (audioSettings.voiceNormalize) chain.push('speechnorm=p=0.92:e=12:c=2', 'alimiter=limit=0.95');
      filterParts.push(`[${idx}:a]${chain.join(',')}[mic_raw]`, ...audioEdits('[mic_raw]', 'mic', spans));
      mixLabels.push('[mic]');
    }

    if (hasScreenAudio && screenPath) {
      const info = await probeMedia(screenPath);
      if (info.audio) {
        inputs.push('-i', screenPath);
        const idx = nextIdx++;
        filterParts.push(`[${idx}:a]volume=${audioSettings.systemVolume.toFixed(2)}[sys_raw]`, ...audioEdits('[sys_raw]', 'sys', spans));
        mixLabels.push('[sys]');
      } else if (audioContext.hasSystemAudio) {
        throw new Error('System audio missing. Check the original or mute System to export.');
      }
    }

    if (hasMusic && audioSettings.musicPath) {
      inputs.push('-stream_loop', '-1', '-i', audioSettings.musicPath);
      const idx = nextIdx++;
      if (audioSettings.autoDuckMusic && hasMic) {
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
      await execFileAsync(
        ffmpeg,
        [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-r', String(options.fps), '-f', 'h264', '-i', tempH264Path,
          '-c:v', 'copy', '-movflags', '+faststart', options.outputPath,
        ],
        { signal }
      );
      return { outputPath: options.outputPath };
    }

    let audioMap = mixLabels[0];
    if (mixLabels.length > 1) {
      filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2[amixed]`);
      audioMap = '[amixed]';
    }
    filterParts.push(audioMap + 'apad=whole_dur=' + duration + ',atrim=duration=' + duration + '[final]');
    fs.writeFileSync(graph, filterParts.join(';'));
    await execFileAsync(
      ffmpeg,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        ...inputs,
        '-filter_complex_script', graph,
        '-map', '0:v:0', '-map', '[final]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart', options.outputPath,
      ],
      { signal }
    );
    return { outputPath: options.outputPath };
  } finally {
    h264Sessions.delete(sessionId);
    for (const file of [session.tempH264Path, graph]) {
      try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
    }
  }
}

export function cancelExportSession(sessionId: string) {
  const h264 = h264Sessions.get(sessionId);
  if (h264) {
    h264Sessions.delete(sessionId);
    h264.abort.abort();
    try { h264.stream.destroy(); } catch { /* ignore */ }
    try { fs.rmSync(h264.tempH264Path, { force: true }); } catch { /* ignore */ }
    return;
  }
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  session.abort.abort();
  try {
    session.proc.kill('SIGKILL');
  } catch {
    // ignore
  }
  void session.donePromise.catch(() => {}).then(() => fs.promises.rm(session.tempVideoPath, {force:true})).catch(() => {});
}

export interface DirectExportOptions {
  screenPath: string;
  micPath?: string | null;
  audioSettings: AudioSettings;
  spans: EditSpan[];
  hasSystemAudio?: boolean;
  width: number;
  height: number;
  fps: number;
  quality: 'standard' | 'high' | 'studio';
  outputPath: string;
}

/**
 * Zero-IPC Direct FFmpeg Fast-Path (ShutDaCut-inspired):
 * When a project has no per-frame canvas overlays (no zooms, cursor, annotations, webcam PiP,
 * captions, or backdrop padding), encode video + audio in a single hardware-accelerated FFmpeg pass.
 */
export async function runDirectFfmpegExport(
  opts: DirectExportOptions
): Promise<{ outputPath: string; encoder: string }> {
  const ffmpeg = resolveFfmpegPath();
  const evenW = Math.max(2, opts.width - (opts.width % 2));
  const evenH = Math.max(2, opts.height - (opts.height % 2));
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });

  const totalOutSec = opts.spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0);
  const duration = totalOutSec.toFixed(8);
  const graphPath = path.join(os.tmpdir(), `recodme-direct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.filters`);

  const runWithEncoder = async (enc: HardwareEncoderKind) => {
    const inputs: string[] = ['-i', opts.screenPath];
    const filterParts: string[] = [];

    // Video segments (trim + speed setpts + concat + scale/pad to exact target dims + target fps)
    const vSplitLabels = opts.spans.map((_, i) => `[vin${i}]`);
    filterParts.push(`[0:v]split=${opts.spans.length}${vSplitLabels.join('')}`);
    const vOutLabels = opts.spans.map(({ from, to, rate }, i) => {
      const out = `[vout${i}]`;
      filterParts.push(
        `${vSplitLabels[i]}trim=start=${(from / 1000).toFixed(6)}:end=${(to / 1000).toFixed(6)},setpts=(PTS-STARTPTS)/${rate.toFixed(6)}${out}`
      );
      return out;
    });
    filterParts.push(
      `${vOutLabels.join('')}concat=n=${vOutLabels.length}:v=1:a=0,fps=${opts.fps},scale=${evenW}:${evenH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${evenW}:${evenH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[vfinal]`
    );

    // Audio tracks (reuses the exact same audioEdits graph as the compositor path)
    const { audioSettings, micPath, screenPath, spans } = opts;
    const mixLabels: string[] = [];
    const hasMic = Boolean(micPath && fs.existsSync(micPath) && !audioSettings.micMuted && audioSettings.micVolume > 0);
    const hasMusic = Boolean(audioSettings.musicPath && fs.existsSync(audioSettings.musicPath) && audioSettings.musicVolume > 0);
    const hasScreenAudio = Boolean(screenPath && fs.existsSync(screenPath) && !audioSettings.systemMuted && audioSettings.systemVolume > 0);

    let nextIdx = 1;
    if (hasMic && micPath) {
      inputs.push('-i', micPath);
      const idx = nextIdx++;
      const chain = [`volume=${audioSettings.micVolume.toFixed(2)}`];
      if (audioSettings.noiseReduction) chain.push('highpass=f=80', 'lowpass=f=10000', 'afftdn=nr=10:nf=-45:tn=1');
      if (audioSettings.voiceNormalize) chain.push('speechnorm=p=0.92:e=12:c=2', 'alimiter=limit=0.95');
      filterParts.push(`[${idx}:a]${chain.join(',')}[mic_raw]`, ...audioEdits('[mic_raw]', 'mic', spans));
      mixLabels.push('[mic]');
    }

    if (hasScreenAudio && screenPath) {
      const info = await probeMedia(screenPath);
      if (info.audio) {
        filterParts.push(`[0:a]volume=${audioSettings.systemVolume.toFixed(2)}[sys_raw]`, ...audioEdits('[sys_raw]', 'sys', spans));
        mixLabels.push('[sys]');
      }
    }

    if (hasMusic && audioSettings.musicPath) {
      inputs.push('-stream_loop', '-1', '-i', audioSettings.musicPath);
      const idx = nextIdx++;
      if (audioSettings.autoDuckMusic && hasMic) {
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

    const mapArgs = ['-map', '[vfinal]'];
    if (mixLabels.length > 0) {
      let audioMap = mixLabels[0];
      if (mixLabels.length > 1) {
        filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2[amixed]`);
        audioMap = '[amixed]';
      }
      filterParts.push(`${audioMap}apad=whole_dur=${duration},atrim=duration=${duration}[afinal]`);
      mapArgs.push('-map', '[afinal]', '-c:a', 'aac', '-b:a', '192k');
    } else {
      mapArgs.push('-an');
    }

    fs.writeFileSync(graphPath, filterParts.join(';'));
    await execFileAsync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      ...inputs,
      '-filter_complex_script', graphPath,
      ...mapArgs,
      ...videoEncoderArgs(enc, opts.quality),
      '-movflags', '+faststart',
      opts.outputPath,
    ]);
  };

  const preferred = await detectHardwareH264Encoder();
  try {
    try {
      await runWithEncoder(preferred);
      return { outputPath: opts.outputPath, encoder: `${encoderDisplayLabel(preferred)} · Direct` };
    } catch (err) {
      if (preferred === 'libx264') throw err;
      // Automatic fallback to CPU x264 on GPU/driver error (ShutDaCut safety pattern)
      cachedEncoder = 'libx264';
      await runWithEncoder('libx264');
      return { outputPath: opts.outputPath, encoder: 'CPU x264 · Direct' };
    }
  } finally {
    try { fs.rmSync(graphPath, { force: true }); } catch { /* ignore */ }
  }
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
