import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type RecordedTrack = 'screen' | 'system' | 'mic' | 'webcam';
const exec = promisify(execFile);

export async function probeMedia(file: string) {
  const probe = (require('ffprobe-static').path as string).replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
  const { stdout } = await exec(probe, ['-v','error','-show_entries',
    'stream=codec_type,width,height,duration:format=duration','-of','json', file], {timeout: 30000});
  const info = JSON.parse(stdout);
  type Stream = { codec_type: string; width?: number; height?: number; duration?: string };
  const streams: Stream[] = info.streams || [];
  const video = streams.find(s => s.codec_type === 'video');
  const audio = streams.find(s => s.codec_type === 'audio');
  const duration = Number(video?.duration) || Number(info.format?.duration);
  return {video, audio, durationMs: Number.isFinite(duration) ? Math.round(duration * 1000) : 0};
}

// Each take owns a new folder. Its marker survives a crash or failed finalization.
export class RecordingFiles {
  readonly marker: string;
  private writes = Promise.resolve();
  private sealed = false;
  private failure = '';
  constructor(readonly project: {folderPath: string; id: string; title: string}) {
    this.marker = path.join(project.folderPath, 'recording-in-progress.json');
    fs.writeFileSync(this.marker, JSON.stringify({...project, started: Date.now()}), {flag:'wx'});
  }

  file(track: RecordedTrack) {
    if (!['screen','system','mic','webcam'].includes(track)) throw new Error('Unknown track');
    return path.join(this.project.folderPath, track + '.webm');
  }

  append(track: RecordedTrack, bytes: Uint8Array) {
    if (this.sealed) throw new Error('Recording is closed');
    const file = this.file(track);
    this.writes = this.writes.then(async () => {
      if (this.failure) throw new Error(this.failure);
      await fs.promises.appendFile(file, bytes);
    }).catch(err => { this.failure = String(err.message || err); });
    return this.writes.then(() => { if (this.failure) throw new Error(this.failure); });
  }

  async seal() {
    this.sealed = true;
    await this.writes;
    if (this.failure) throw new Error(this.failure);
  }

  finish() {
    fs.rmSync(this.marker, {force:true});
    for (const name of fs.readdirSync(this.project.folderPath)) {
      if (/^seg-\d+\.mp4$|^concat\.txt$/.test(name)) {
        try { fs.unlinkSync(path.join(this.project.folderPath, name)); } catch { /* leave recovery copy */ }
      }
    }
  }
}
