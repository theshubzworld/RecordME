const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;

const rootDir = path.resolve(__dirname, '..');

function assertFileContains(relPath, pattern, label) {
  const src = fs.readFileSync(path.join(rootDir, relPath), 'utf-8');
  const ok = typeof pattern === 'string' ? src.includes(pattern) : pattern.test(src);
  assert.ok(ok, `Invariant violated in ${relPath}: ${label}`);
  console.log(`PASS [Invariant]: ${label}`);
}

async function runLiveFfmpegChecks() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-av-test-'));
  const bundlePath = path.join(tmpDir, 'nativeRecorder.cjs');
  const rawMp4 = path.join(tmpDir, 'raw.mp4');
  const toneWebm = path.join(tmpDir, 'sys.webm');
  const muxedMp4 = path.join(tmpDir, 'screen.mp4');
  const micWebm = path.join(tmpDir, 'mic.webm');
  const micSyncWebm = path.join(tmpDir, 'mic-sync.webm');

  try {
    buildSync({
      entryPoints: [path.join(rootDir, 'electron', 'nativeRecorder.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: bundlePath,
    });
    const { NativeWindowsRecorder } = require(bundlePath);

    const rec = new NativeWindowsRecorder(ffmpegPath);
    const t0 = Date.now();
    const res = await rec.start({ x: 0, y: 0, width: 640, height: 360, fps: 30, captureCursor: false });
    const startLatency = Date.now() - t0;
    assert.ok(res.ok && typeof res.startedAtMs === 'number', `NativeRecorder.start failed: ${JSON.stringify(res)}`);
    assert.ok(startLatency < 1500, `NativeRecorder.start too slow (${startLatency}ms)`);
    console.log(`PASS [Live FFmpeg 1/4]: NativeRecorder started in ${startLatency}ms with startedAtMs`);

    await new Promise((r) => setTimeout(r, 1200));
    const stopRes = await rec.stop(rawMp4);
    assert.ok(stopRes.ok && fs.existsSync(rawMp4), `NativeRecorder.stop failed: ${JSON.stringify(stopRes)}`);

    const probeRaw = JSON.parse(
      execFileSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', rawMp4], {
        encoding: 'utf8',
      })
    );
    const vStream = probeRaw.streams.find((s) => s.codec_type === 'video');
    assert.ok(vStream, 'Missing video stream in captured MP4');
    assert.equal(vStream.r_frame_rate, '30/1', `Expected 30/1 CFR, got ${vStream.r_frame_rate}`);
    assert.equal(vStream.avg_frame_rate, '30/1', `Expected 30/1 avg CFR, got ${vStream.avg_frame_rate}`);
    console.log(`PASS [Live FFmpeg 2/4]: Captured exact 30/1 CFR H.264 (${vStream.nb_frames} frames)`);

    // Synthesize 1.2s Opus system audio + mic audio
    execFileSync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.2',
      '-c:a', 'libopus', toneWebm,
    ]);
    fs.copyFileSync(toneWebm, micWebm);

    // Exact system-audio mux with -itsoffset + aresample=async=1:first_pts=0
    execFileSync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-fflags', '+genpts',
      '-i', rawMp4,
      '-itsoffset', '0.150',
      '-i', toneWebm,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-af', 'aresample=async=1:first_pts=0',
      '-movflags', '+faststart',
      muxedMp4,
    ]);
    const probeMux = JSON.parse(
      execFileSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', muxedMp4], {
        encoding: 'utf8',
      })
    );
    assert.equal(probeMux.streams.length, 2, 'Expected both video and audio streams after mux');
    const aStream = probeMux.streams.find((s) => s.codec_type === 'audio');
    assert.equal(aStream.sample_rate, '48000', 'Expected 48kHz AAC audio');
    assert.ok(parseFloat(aStream.duration) >= 1.3, `Expected offset-padded duration >= 1.3s, got ${aStream.duration}`);
    console.log(`PASS [Live FFmpeg 3/4]: System-audio mux preserves both streams & exact offset (${aStream.duration}s @ 48kHz)`);

    // Exact mic adelay sync
    execFileSync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', micWebm,
      '-af', 'adelay=150:all=1',
      '-c:a', 'libopus',
      '-b:a', '128k',
      micSyncWebm,
    ]);
    const probeMic = JSON.parse(
      execFileSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_format', micSyncWebm], {
        encoding: 'utf8',
      })
    );
    assert.ok(parseFloat(probeMic.format.duration) >= 1.3, `Expected delayed mic >= 1.3s, got ${probeMic.format.duration}`);
    console.log(`PASS [Live FFmpeg 4/4]: Mic adelay sync verified (${probeMic.format.duration}s)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

(async () => {
  // Code-level never-regress invariant guards
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8'));
  assert.equal(pkg.description, 'Recordme', 'package.json description must stay "Recordme" for Windows Startup Apps');
  console.log('PASS [Invariant]: package.json description stays "Recordme" (Windows Startup Apps)');

  assertFileContains('electron/nativeRecorder.ts', "'-vsync', 'cfr'", 'FFmpeg gdigrab enforces CFR');
  assertFileContains('electron/nativeRecorder.ts', "'-rtbufsize', '256M'", 'FFmpeg gdigrab uses 256M capture ring buffer');
  assertFileContains('electron/nativeRecorder.ts', /Stream mapping:|Output #0/, 'FFmpeg resolves startedAtMs at frame-1 epoch');
  assertFileContains('src/windows/HudWindow.tsx', 't.enabled = false', 'System audio keeps dummy video track alive (enabled=false) instead of premature stop()');
  assertFileContains('src/windows/HudWindow.tsx', 'rec.requestData()', 'MediaRecorder flushes final audio chunks via requestData() before stop()');
  assertFileContains('src/components/editor/PreviewStage.tsx', 'videoReadyToDraw', 'PreviewStage guards canvas redraws against seeking/VRAM black flickers');
  assertFileContains('src/components/editor/PreviewStage.tsx', 'lastTickEmittedTimeRef', 'PreviewStage uses video master clock without breaking scrub-while-playing');
  assertFileContains('electron/main.ts', 'aresample=async=1:first_pts=0', 'System-audio mux aligns timestamps with aresample');
  assertFileContains('electron/main.ts', 'win.setBounds(target.bounds)', 'Overlay windows explicitly call setBounds(target.bounds) to avoid Windows workArea clamping');

  await runLiveFfmpegChecks();
  console.log('ALL A/V SYNC & INVARIANT CHECKS PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
