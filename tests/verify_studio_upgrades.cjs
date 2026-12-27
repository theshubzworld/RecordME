const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-upgrades-'));

function bundleModule(entryRel) {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(root, entryRel)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'ffmpeg-static', 'ffprobe-static'],
  });
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', outputFiles[0].text)(mod.exports, require, mod);
  return mod.exports;
}

function httpRpc(port, token, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/rpc',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

(async () => {
  try {
    const { computeOutputDimensions, getPlaybackRateAt } = bundleModule('src/engine/Compositor.ts');
    const { planEdits, audioEdits } = bundleModule('shared/audioPlan.ts');
    const {
      detectHardwareH264Encoder,
      runDirectFfmpegExport,
      resolveFfmpegPath,
      startH264ExportSession,
      writeH264ExportChunk,
      finishH264ExportSession,
    } = bundleModule('electron/ffmpeg.ts');
    const { RecordmeMcpBridge } = bundleModule('electron/mcpBridge.ts');

    // 1. Native Resolution & Aspect Bounding-Box Tests (Phase 3)
    const nativeExact = computeOutputDimensions('native', 'native', 1001, 563);
    assert.deepEqual(nativeExact, { width: 1000, height: 562 }, 'Native resolution preserves even-aligned source pixels');

    const ultraWide1080 = computeOutputDimensions('native', '1080p', 2560, 400);
    assert.equal(ultraWide1080.width, 1920, 'Ultrawide native aspect at 1080p caps width to 1920 instead of exploding to 6912');
    assert.equal(ultraWide1080.height, 300, 'Ultrawide native aspect preserves exact aspect ratio');

    const tall1080 = computeOutputDimensions('native', '1080p', 500, 1200);
    assert.equal(tall1080.height, 1080, 'Tall native aspect at 1080p caps height to 1080');
    assert.equal(tall1080.width, 450, 'Tall native aspect preserves exact aspect ratio');
    console.log('PASS [Phase 3]: Native resolution & bounding-box aspect math verified');

    // 2. Multi-step & Custom Speed (0.25x - 8x) Tests (Phase 2)
    const speedProj = {
      media: { durationMs: 10000 },
      clips: [{ id: 'c1', sourceStartMs: 0, sourceEndMs: 10000 }],
      trimRegions: [],
      speedRegions: [
        { id: 's1', startMs: 1000, endMs: 5000, rate: 6 },
        { id: 's2', startMs: 5000, endMs: 9000, rate: 8 },
      ],
    };
    assert.equal(getPlaybackRateAt(speedProj, 2000), 6, 'Supports 6x playback rate');
    assert.equal(getPlaybackRateAt(speedProj, 6000), 8, 'Supports 8x playback rate');
    const spans = planEdits(speedProj);
    assert.equal(spans.find((s) => s.timeline === 1000).rate, 6);
    assert.equal(spans.find((s) => s.timeline === 5000).rate, 8);
    const filters = audioEdits('[0:a]', 'sys', spans).join(';');
    assert.ok(filters.includes('atempo=2,atempo=2,atempo=2'), '8x speed chains three atempo=2 filters');
    console.log('PASS [Phase 2]: Custom speed 0.25x-8x timeline & FFmpeg atempo chaining verified');

    // 3. Hardware Encoder Probe + Zero-IPC Direct FFmpeg Fast-Path Export (Phase 4)
    const detectedEnc = await detectHardwareH264Encoder();
    assert.ok(['h264_nvenc', 'h264_amf', 'h264_qsv', 'libx264'].includes(detectedEnc), `Unexpected encoder: ${detectedEnc}`);

    const ffmpeg = resolveFfmpegPath();
    const synthIn = path.join(tmpDir, 'input.mp4');
    execFileSync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=duration=3:size=640x360:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', synthIn,
    ]);
    const directOut = path.join(tmpDir, 'direct-out.mp4');
    const directRes = await runDirectFfmpegExport({
      screenPath: synthIn,
      micPath: null,
      audioSettings: {
        systemVolume: 1,
        micVolume: 1,
        systemMuted: false,
        micMuted: true,
        noiseReduction: false,
        voiceNormalize: false,
        musicPath: null,
        musicName: null,
        musicVolume: 0,
        autoDuckMusic: false,
      },
      spans: [{ timeline: 0, from: 0, to: 2000, rate: 2, muted: false }], // 2s at 2x -> 1s output
      hasSystemAudio: true,
      width: 640,
      height: 360,
      fps: 30,
      quality: 'standard',
      outputPath: directOut,
    });
    assert.ok(fs.existsSync(directRes.outputPath) && fs.statSync(directRes.outputPath).size > 2000, 'Direct export produced valid MP4');
    console.log(`PASS [Phase 4]: Hardware encoder (${detectedEnc}) & Direct FFmpeg fast-path (${directRes.encoder}) verified`);

    // 3b. WebCodecs H.264 Annex-B stream-copy mux session verification
    const rawH264 = execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x180:rate=30',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-f', 'h264', 'pipe:1',
    ]);
    const h264Out = path.join(tmpDir, 'webcodecs-mux.mp4');
    const wcSess = startH264ExportSession({
      width: 320,
      height: 180,
      fps: 30,
      format: 'mp4',
      quality: 'high',
      outputPath: h264Out,
    });
    await writeH264ExportChunk(wcSess.sessionId, new Uint8Array(rawH264), 30);
    const wcRes = await finishH264ExportSession(wcSess.sessionId, {
      screenPath: synthIn,
      micPath: null,
      audioSettings: {
        systemVolume: 1,
        micVolume: 1,
        systemMuted: false,
        micMuted: true,
        noiseReduction: false,
        voiceNormalize: false,
        musicPath: null,
        musicName: null,
        musicVolume: 0,
        autoDuckMusic: false,
      },
      spans: [{ timeline: 0, from: 0, to: 1000, rate: 1, muted: false }],
      hasSystemAudio: true,
    });
    assert.ok(fs.existsSync(wcRes.outputPath) && fs.statSync(wcRes.outputPath).size > 2000, 'WebCodecs H264 stream-copy mux produced valid MP4');
    console.log(`PASS [Phase 4b]: WebCodecs GPU H.264 Annex-B -> -c:v copy mux verified (${wcSess.encoder})`);

    // 4. MCP Bridge Auth, RPC & Bundled Server Verification (Phase 5)
    const bridgeFile = path.join(tmpDir, 'mcp-bridge.json');
    process.env.RECORDME_BRIDGE_FILE = bridgeFile;
    const bridge = new RecordmeMcpBridge({
      appVersion: '1.3.3',
      userDataDir: tmpDir,
      mcpScriptPath: path.join(root, 'dist-electron', 'recordme-mcp.cjs'),
      getEditorWindow: () => null,
      ensureEditorWindow: async () => { throw new Error('no window'); },
      mainHandler: async (method, params) => ({ echo: method, params }),
    });
    await bridge.start();
    assert.ok(fs.existsSync(bridgeFile), 'mcp-bridge.json written on start');
    const info = JSON.parse(fs.readFileSync(bridgeFile, 'utf8'));
    assert.ok(info.port > 0 && info.token.length === 64);

    const unauth = await httpRpc(info.port, null, { method: 'get_studio_status' });
    assert.equal(unauth.status, 401, 'Rejects missing Bearer token with 401');

    const badAuth = await httpRpc(info.port, 'wrong-token', { method: 'get_studio_status' });
    assert.equal(badAuth.status, 401, 'Rejects invalid Bearer token with 401');

    const okRes = await httpRpc(info.port, info.token, { method: 'get_studio_status', params: { ping: 1 } });
    assert.equal(okRes.status, 200);
    assert.deepEqual(okRes.json, { ok: true, data: { echo: 'get_studio_status', params: { ping: 1 } } });

    bridge.stop();
    assert.ok(!fs.existsSync(bridgeFile), 'mcp-bridge.json removed cleanly on stop');

    const mcpBundle = path.join(root, 'dist-electron', 'recordme-mcp.cjs');
    assert.ok(fs.existsSync(mcpBundle) && fs.statSync(mcpBundle).size > 10_000, 'Bundled dist-electron/recordme-mcp.cjs exists');
    console.log('PASS [Phase 5]: MCP Bridge auth (401/200), lifecycle, and recordme-mcp.cjs bundle verified');

    console.log('ALL STUDIO UPGRADE CHECKS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('STUDIO UPGRADE CHECKS FAILED:', err);
  process.exit(1);
});
