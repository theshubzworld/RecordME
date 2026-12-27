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
    const { computeOutputDimensions, evaluateZoomState, getPlaybackRateAt, mapTimelineToSourceMs } = bundleModule('src/engine/Compositor.ts');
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
    const { extractVideoFramesForMcp, computeClickClustersAndIdle } = bundleModule('electron/mcpTools.ts');
    const { buildNewProject, duplicateProject, setProjectStorageOverrides } = bundleModule('electron/projects.ts');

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

    // 2. Multi-step, Custom Speed (0.25x - 8x) & SpeedRegion.muteAudio Tests (Phase 2)
    const speedProj = {
      media: { durationMs: 10000 },
      clips: [{ id: 'c1', sourceStartMs: 0, sourceEndMs: 10000 }],
      trimRegions: [],
      speedRegions: [
        { id: 's1', startMs: 1000, endMs: 5000, rate: 6, muteAudio: true },
        { id: 's2', startMs: 5000, endMs: 9000, rate: 8 },
      ],
    };
    assert.equal(getPlaybackRateAt(speedProj, 2000), 6, 'Supports 6x playback rate');
    assert.equal(getPlaybackRateAt(speedProj, 6000), 8, 'Supports 8x playback rate');
    assert.equal(mapTimelineToSourceMs(speedProj, 2000).muted, true, 'SpeedRegion.muteAudio mutes live preview playback');
    assert.equal(mapTimelineToSourceMs(speedProj, 6000).muted, false, 'Unmuted SpeedRegion keeps live preview audio');
    const spans = planEdits(speedProj);
    assert.equal(spans.find((s) => s.timeline === 1000).rate, 6);
    assert.equal(spans.find((s) => s.timeline === 1000).muted, true, 'SpeedRegion.muteAudio propagates muted=true to planEdits');
    assert.equal(spans.find((s) => s.timeline === 5000).rate, 8);
    assert.equal(spans.find((s) => s.timeline === 5000).muted, false);
    const filters = audioEdits('[0:a]', 'sys', spans).join(';');
    assert.ok(filters.includes('atempo=2,atempo=2,atempo=2'), '8x speed chains three atempo=2 filters');
    assert.ok(filters.includes('volume=0'), 'Muted speed region applies volume=0 in FFmpeg audio filtergraph');
    console.log('PASS [Phase 2]: Custom speed 0.25x-8x, SpeedRegion.muteAudio & FFmpeg atempo chaining verified');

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

    // 4b. MCP getStatus() asar -> app.asar.unpacked normalization
    const asarBridge = new RecordmeMcpBridge({
      appVersion: '1.4.2',
      userDataDir: tmpDir,
      mcpScriptPath: 'C:\\Program Files\\Recordme\\resources\\app.asar\\dist-electron\\recordme-mcp.cjs',
      getEditorWindow: () => null,
      ensureEditorWindow: async () => { throw new Error('no window'); },
      mainHandler: async () => ({}),
    });
    assert.equal(
      asarBridge.getStatus().mcpScriptPath,
      'C:\\Program Files\\Recordme\\resources\\app.asar.unpacked\\dist-electron\\recordme-mcp.cjs',
      'RecordmeMcpBridge.getStatus() normalizes app.asar to app.asar.unpacked'
    );

    // 4c. MCP v2 Vision (extractVideoFramesForMcp) & Telemetry Analysis (computeClickClustersAndIdle)
    const inspected = await extractVideoFramesForMcp({
      videoPath: synthIn,
      startMs: 0,
      endMs: 2800,
      count: 3,
      width: 320,
    });
    assert.equal(inspected.frames.length, 3, 'extractVideoFramesForMcp returns requested frame count');
    assert.ok(inspected.frames.every((f) => f.mimeType === 'image/jpeg' && f.base64.length > 500), 'Every frame is valid JPEG base64');

    const analysis = computeClickClustersAndIdle(
      {
        media: { durationMs: 20000 },
        telemetry: {
          clicks: [
            { t: 1000, x: 0.2, y: 0.3, button: 'left' },
            { t: 1800, x: 0.22, y: 0.31, button: 'left' },
            { t: 12000, x: 0.8, y: 0.7, button: 'left' },
          ],
          keys: [],
          cursor: [
            { t: 0, x: 0.2, y: 0.3 },
            { t: 1800, x: 0.22, y: 0.31 },
            { t: 12000, x: 0.8, y: 0.7 },
          ],
        },
      },
      { minIdleMs: 5000, clusterGapMs: 2000 }
    );
    assert.equal(analysis.clickClusters.length, 2, 'Groups clicks within clusterGapMs into clusters');
    assert.equal(analysis.clickClusters[0].count, 2);
    assert.ok(analysis.idleRanges.some((r) => r.durationMs >= 9000), 'Detects cursor idle stretch between 1.8s and 12s');

    // 4d. duplicateProject() skips transient temp files
    const projRoot = path.join(tmpDir, 'projects-root');
    fs.mkdirSync(projRoot, { recursive: true });
    setProjectStorageOverrides({ projectsDir: projRoot });
    const srcProjDir = path.join(projRoot, 'Demo.recodme');
    fs.mkdirSync(srcProjDir, { recursive: true });
    fs.writeFileSync(path.join(srcProjDir, 'screen.mp4'), 'fake-mp4');
    fs.writeFileSync(path.join(srcProjDir, 'screen-video-only.mp4'), 'transient');
    fs.writeFileSync(path.join(srcProjDir, 'recording-in-progress.json'), '{}');
    fs.writeFileSync(path.join(srcProjDir, 'project.json.tmp'), '{}');
    fs.writeFileSync(path.join(srcProjDir, 'seg-0.mp4'), 'transient');
    fs.writeFileSync(path.join(srcProjDir, 'concat.txt'), 'transient');
    fs.writeFileSync(
      path.join(srcProjDir, 'project.json'),
      JSON.stringify({
        id: 'orig-1',
        name: 'Demo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        folderPath: srcProjDir,
        media: { screenFile: path.join(srcProjDir, 'screen.mp4'), micFile: null, webcamFile: null, durationMs: 1000, width: 1920, height: 1080 },
      })
    );
    const dup = duplicateProject(srcProjDir);
    assert.ok(dup && fs.existsSync(path.join(dup.folderPath, 'screen.mp4')), 'duplicateProject copies real media');
    assert.ok(!fs.existsSync(path.join(dup.folderPath, 'screen-video-only.mp4')), 'duplicateProject skips screen-video-only.mp4');
    assert.ok(!fs.existsSync(path.join(dup.folderPath, 'recording-in-progress.json')), 'duplicateProject skips recording-in-progress.json');
    assert.ok(!fs.existsSync(path.join(dup.folderPath, 'project.json.tmp')), 'duplicateProject skips project.json.tmp');
    assert.ok(!fs.existsSync(path.join(dup.folderPath, 'seg-0.mp4')), 'duplicateProject skips seg-*.mp4');
    assert.ok(!fs.existsSync(path.join(dup.folderPath, 'concat.txt')), 'duplicateProject skips concat.txt');

    // 4e. Verify bundled recordme-mcp.cjs exposes all MCP v2 tools
    const mcpBundle = path.join(root, 'dist-electron', 'recordme-mcp.cjs');
    assert.ok(fs.existsSync(mcpBundle) && fs.statSync(mcpBundle).size > 10_000, 'Bundled dist-electron/recordme-mcp.cjs exists');
    const mcpSource = fs.readFileSync(mcpBundle, 'utf8');
    for (const toolName of [
      'duplicate_project',
      'rename_project',
      'batch_edit_timeline',
      'delete_timeline_items',
      'update_cursor',
      'set_in_out_range',
      'set_captions',
      'inspect_video_frames',
      'analyze_recording',
      'probe_export_size',
    ]) {
      assert.ok(mcpSource.includes(toolName), `recordme-mcp.cjs registers MCP v2 tool: ${toolName}`);
    }
    console.log('PASS [Phase 5]: MCP Bridge auth (401/200), asar path, MCP v2 vision/analysis/tools & duplicateProject hygiene verified');

    // 5. Default Auto-Zoom Full-Duration Coverage & followCursor Source-Time Sync (v1.4.4)
    const longClicks = [];
    for (let sec = 5; sec <= 700; sec += 6) {
      longClicks.push({ t: sec * 1000, x: 0.45, y: 0.5, button: 'left', kind: 'down' });
    }
    // Add an isolated corner/taskbar utility click that should be filtered out
    longClicks.push({ t: 715000, x: 0.99, y: 0.98, button: 'left', kind: 'down' });
    const autoProj = buildNewProject({
      id: 'auto-zoom-test',
      name: 'Auto Zoom Test',
      folderPath: tmpDir,
      screenFile: synthIn,
      micFile: null,
      webcamFile: null,
      durationMs: 720000,
      width: 1920,
      height: 1080,
      telemetry: { version: 1, width: 1920, height: 1080, fps: 30, durationMs: 720000, cursor: [], clicks: longClicks, keys: [] },
    });
    assert.ok(autoProj.zoomRegions.length > 12, `Long recording must generate >12 zooms across full timeline (got ${autoProj.zoomRegions.length})`);
    assert.ok(autoProj.zoomRegions.some((z) => z.startMs > 600000), 'Auto-zooms must cover past the 10-minute mark');
    assert.ok(!autoProj.zoomRegions.some((z) => z.focusX > 0.97 && z.focusY > 0.96), 'Isolated edge/taskbar click must not generate corner zoom');

    // Verify followCursor uses sourceMs (timelineMs + clip.sourceStartMs), NOT raw timelineMs
    const trimmedZoomProj = {
      media: { durationMs: 20000, width: 1920, height: 1080 },
      clips: [{ id: 'c1', sourceStartMs: 5000, sourceEndMs: 20000 }],
      trimRegions: [],
      speedRegions: [],
      zoomRegions: [
        {
          id: 'z-follow',
          startMs: 0,
          endMs: 10000,
          scale: 2.0,
          focusX: 0.2,
          focusY: 0.2,
          mode: 'auto',
          easing: 'linear',
          inDurationMs: 100,
          outDurationMs: 100,
          followCursor: true,
        },
      ],
      telemetry: {
        version: 1,
        width: 1920,
        height: 1080,
        fps: 30,
        durationMs: 20000,
        // At timelineMs=2000 (wrong!), cursor is at (0.1, 0.1). At sourceMs=7000 (right!), cursor is at (0.85, 0.80).
        cursor: [
          { t: 0, x: 0.1, y: 0.1, visible: true },
          { t: 4500, x: 0.1, y: 0.1, visible: true },
          { t: 5500, x: 0.85, y: 0.8, visible: true },
          { t: 10000, x: 0.85, y: 0.8, visible: true },
        ],
        clicks: [],
        keys: [],
      },
    };
    const zState = evaluateZoomState(trimmedZoomProj, 2000);
    assert.ok(zState.focusX > 0.7 && zState.focusY > 0.65, `followCursor must track sourceMs=7000 (~0.85,0.80), got (${zState.focusX.toFixed(2)}, ${zState.focusY.toFixed(2)})`);
    console.log('PASS [Phase 6]: Full-duration auto-zoom coverage, edge-click filtering & trimmed followCursor sourceMs sync verified');

    console.log('ALL STUDIO UPGRADE CHECKS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('STUDIO UPGRADE CHECKS FAILED:', err);
  process.exit(1);
});
