import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveFfmpegPath } from './ffmpeg';

const execFileAsync = promisify(execFile);

export interface NativeRecStartOptions {
  mode: 'screen' | 'region' | 'window';
  offsetX?: number;
  offsetY?: number;
  width?: number;
  height?: number;
  windowTitle?: string;
  fps?: number;
}

export class NativeWindowsRecorder {
  private proc: ChildProcess | null = null;
  private segments: string[] = [];
  private activeOptions: NativeRecStartOptions | null = null;
  private sessionDir = '';
  private paused = false;
  private stderrBuf = '';

  private lastProgress = 0;
  private lastFrame = 0;
  private closing: Promise<void> | null = null;
  private managed = false;
  private failure = '';

  async confirmFrames(): Promise<boolean> {
    const proc = this.proc;
    for (let i = 0; i < 70 && proc && this.proc === proc && !this.failure; i++) {
      if (this.lastFrame > 0) return true;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
  }

  health() {
    if (this.failure) return this.failure;
    if (this.proc && Date.now() - this.lastProgress > 7000) return 'Video stopped advancing';
    return '';
  }

  async start(opts: NativeRecStartOptions, directory?: string): Promise<{ ok: boolean; startedAtMs?: number; error?: string }> {
    if (this.activeOptions || this.closing) return { ok: false, error: 'Finish the previous recording first' };
    this.managed = Boolean(directory);
    this.activeOptions = opts;
    this.sessionDir = directory || path.join(os.tmpdir(), `recodme-native-${Date.now()}`);
    fs.mkdirSync(this.sessionDir, { recursive: true });
    this.segments = [];
    this.paused = false;
    const result = await this.spawnSegment().catch(err => ({ok:false,error:String(err)}));
    if (!result.ok) this.cleanup();
    return result;
  }

  private buildGdiArgs(opts: NativeRecStartOptions, outPath: string): string[] {
    const fps = opts.fps || 30;
    const args: string[] = [
      '-y',
      '-hide_banner',
      '-loglevel', 'info',
      '-thread_queue_size', '1024',
      '-rtbufsize', '256M',
      '-f', 'gdigrab',
      '-framerate', String(fps),
      '-draw_mouse', '0', // Hide Windows OS cursor from capture — Recordme draws its own smooth vector cursor!
    ];

    if (opts.mode === 'window' && opts.windowTitle) {
      args.push('-i', `title=${opts.windowTitle}`);
    } else {
      const ox = Math.round(opts.offsetX || 0);
      const oy = Math.round(opts.offsetY || 0);
      const w = Math.max(64, Math.round(opts.width || 1920));
      const h = Math.max(64, Math.round(opts.height || 1080));
      const evenW = w - (w % 2);
      const evenH = h - (h % 2);
      args.push(
        '-offset_x', String(ox),
        '-offset_y', String(oy),
        '-video_size', `${evenW}x${evenH}`,
        '-i', 'desktop'
      );
    }

    args.push(
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-vsync', 'cfr',
      '-r', String(fps),
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-tune', 'zerolatency',
      '-g', String(fps * 2),
      '-keyint_min', String(fps),
      '-sc_threshold', '0',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outPath
    );
    return args;
  }

  private async spawnSegment(): Promise<{ ok: boolean; startedAtMs?: number; error?: string }> {
    if (!this.activeOptions) return { ok: false, error: 'Missing recorder options' };
    const ffmpeg = resolveFfmpegPath();
    const segPath = path.join(this.sessionDir, `seg-${this.segments.length}.mp4`);
    const args = this.buildGdiArgs(this.activeOptions, segPath);
    this.stderrBuf = '';
    this.failure = '';
    this.lastFrame = 0;
    this.lastProgress = Date.now();

    const spawnEpoch = Date.now();
    const proc = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    this.proc = proc;
    proc.stdin?.on('error', () => {});

    // Resolve the exact instant FFmpeg opens Output #0 / Stream mapping (frame #1 grab begins immediately!)
    // so system-audio / mic MediaRecorders start within ~15ms of video t=0.000s.
    const started = await new Promise<{ ok: boolean; startedAtMs?: number; error?: string }>((resolve) => {
      let settled = false;
      let streamMappedEpoch: number | null = null;
      const done = (res: { ok: boolean; startedAtMs?: number; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        resolve(res);
      };
      proc.stderr?.on('data', (d) => {
        const text = d.toString();
        if (this.proc !== proc) return;
        this.stderrBuf = (this.stderrBuf + text).slice(-4096);
        for (const match of text.matchAll(/frame=\s*(\d+)/gi)) {
          if (Number(match[1]) > this.lastFrame) {
            this.lastFrame = Number(match[1]);
            this.lastProgress = Date.now();
          }
        }
        if (!settled) {
          if (/Stream mapping:|Output #0/i.test(text)) {
            streamMappedEpoch = Date.now();
            done({ ok: true, startedAtMs: streamMappedEpoch });
            return;
          }
          const fm = text.match(/frame=\s*(\d+)/i);
          if (fm && Number(fm[1]) > 0) {
            const grabbedFrames = Number(fm[1]) || 0;
            const fps = Math.max(15, this.activeOptions?.fps || 60);
            const estimatedStart = Math.max(spawnEpoch, Date.now() - Math.round((grabbedFrames / fps) * 1000));
            done({ ok: true, startedAtMs: streamMappedEpoch ?? estimatedStart });
          }
        }
      });
      proc.once('error', (err) => done({ ok: false, error: err.message }));
      proc.once('close', (code) => {
        if (settled && this.proc === proc) this.failure = 'Video encoder stopped unexpectedly';
        done({ ok: false, error: this.stderrBuf.trim() || `FFmpeg exited early with code ${code}` });
      });
      const fallbackTimer = setTimeout(() => {
        done({ ok: false, error: 'Timed out waiting for the video encoder' });
        proc.kill();
      }, 5000);
    });

    if (!started.ok) {
      this.proc = null;
      return started;
    }

    this.segments.push(segPath);
    return { ok: true, startedAtMs: started.startedAtMs || spawnEpoch };
  }

  seal(): Promise<void> {
    if (!this.closing) this.closing = this.stopCurrentSegment().finally(() => { this.closing = null; });
    return this.closing;
  }

  private async stopCurrentSegment(): Promise<void> {
    const proc = this.proc;
    this.proc = null;
    if (!proc || proc.exitCode !== null) return;

    await new Promise<void>((resolve) => {
      const killer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 4500);

      proc.once('close', () => {
        clearTimeout(killer);
        resolve();
      });

      try {
        proc.stdin?.write('q\n');
        proc.stdin?.end();
      } catch {
        try {
          proc.kill('SIGINT');
        } catch {
          // ignore
        }
      }
    });
  }

  async pause(): Promise<boolean> {
    if (!this.proc || this.paused || this.failure || this.proc.exitCode !== null) return false;
    this.paused = true;
    await this.seal();
    return true;
  }

  async resume(): Promise<boolean> {
    if (!this.paused || !this.activeOptions) return false;
    if (this.closing || this.proc) return false;
    const res = await this.spawnSegment().catch(() => ({ok:false}));
    this.paused = !res.ok;
    return res.ok;
  }

  async stop(destMp4Path: string): Promise<{ ok: boolean; outputPath?: string; error?: string }> {
    await this.seal();
    const validSegs = this.segments.filter((s) => fs.existsSync(s) && fs.statSync(s).size > 256);
    if (validSegs.length < this.segments.length && validSegs.length) throw new Error('One or more segments failed. Check recovery files.');
    if (validSegs.length === 0) {
      const err = this.stderrBuf.trim() || 'No video frames were captured';
      this.cleanup();
      return { ok: false, error: err };
    }

    fs.mkdirSync(path.dirname(destMp4Path), { recursive: true });
    if (validSegs.length === 1) {
      fs.copyFileSync(validSegs[0], destMp4Path);
    } else {
      const ffmpeg = resolveFfmpegPath();
      const listPath = path.join(this.sessionDir, 'concat.txt');
      const content = validSegs.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n');
      fs.writeFileSync(listPath, content, 'utf-8');
      await execFileAsync(ffmpeg, [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'concat',
        '-safe', '0',
        '-i', listPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        destMp4Path,
      ]);
    }

    this.cleanup();
    return { ok: true, outputPath: destMp4Path };
  }

  cleanup() {
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.paused = false;
    this.segments = [];
    this.activeOptions = null;
    this.failure = '';
    if (!this.managed && this.sessionDir && fs.existsSync(this.sessionDir)) {
      fs.rmSync(this.sessionDir, { recursive: true, force: true });
    }
    this.sessionDir = '';
  }
}
