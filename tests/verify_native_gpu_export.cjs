const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;

const rootDir = path.resolve(__dirname, '..');

function bundleModule(relPath) {
  const outFile = path.join(
    rootDir,
    `.tmp-native-test-${path.basename(relPath, path.extname(relPath))}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.cjs`
  );
  esbuild.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: outFile,
    external: ['electron', 'ffmpeg-static', 'ffprobe-static', 'uiohook-napi'],
    logLevel: 'silent',
  });
  const mod = require(outFile);
  try { fs.unlinkSync(outFile); } catch {}
  return mod;
}

async function main() {
  console.log('=== Verifying Native Zero-Copy D3D11 GPU Export Engine ===');

  // 1. Verify packaging & binary presence
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const extraRes = Array.isArray(pkg.build?.extraResources) ? pkg.build.extraResources : [];
  assert.ok(
    extraRes.some((r) => r.from === 'native/gpu-render/recordme-gpu-render.exe' && r.to === 'native/gpu-render/recordme-gpu-render.exe'),
    'package.json extraResources must bundle native/gpu-render/recordme-gpu-render.exe'
  );
  const unpackList = Array.isArray(pkg.build?.asarUnpack) ? pkg.build.asarUnpack : [];
  assert.ok(
    unpackList.includes('dist-electron/recordme-mcp.cjs'),
    'package.json asarUnpack must unpack dist-electron/recordme-mcp.cjs for MCP clients'
  );

  const nativeMod = bundleModule('electron/nativeGpuExport.ts');
  const exportPlanMod = bundleModule('shared/exportPlan.ts');
  const presetsMod = bundleModule('shared/presets.ts');

  const exePath = nativeMod.resolveNativeGpuRendererPath();
  assert.ok(exePath && fs.existsSync(exePath), `Native GPU renderer executable must exist (got ${exePath})`);
  console.log(`PASS [1]: Native GPU renderer binary & extraResources verified (${path.basename(exePath)})`);

  // 2. Verify renderMuxTiming arguments (exact integer-rate PTS/DTS + Rec.709 metadata)
  const muxArgs60 = nativeMod.buildNativeMuxTimingArgs(60);
  const bsfIdx = muxArgs60.indexOf('-bsf:v');
  assert.ok(bsfIdx >= 0, 'buildNativeMuxTimingArgs must include -bsf:v');
  assert.match(muxArgs60[bsfIdx + 1], /h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1/);
  assert.match(muxArgs60[bsfIdx + 1], /setts=pts=round\(PTS\*TB\*60\)\*1000/);
  assert.ok(muxArgs60.includes('-video_track_timescale') && muxArgs60.includes('60000'));
  console.log('PASS [2]: ShutDaCut-style Rec.709 + integer-rate mux timing args verified');

  // 3. End-to-end real D3D11 + Media Foundation + Direct2D GPU export with ALL Recordme layers active
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-gpu-e2e-'));
  try {
    const srcMp4 = path.join(tmpDir, 'screen.mp4');
    const outMp4 = path.join(tmpDir, 'exported-gpu.mp4');

    // Generate a 4s 1080p60 synthetic H.264 screen recording + 48kHz audio tone
    execFileSync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=60:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      srcMp4,
    ]);

    const project = {
      id: 'gpu-test-proj',
      name: 'GPU Benchmark',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      folderPath: tmpDir,
      media: {
        screenFile: srcMp4,
        micFile: null,
        webcamFile: null,
        hasSystemAudio: true,
        durationMs: 4000,
        width: 1920,
        height: 1080,
      },
      telemetry: {
        version: 1,
        width: 1920,
        height: 1080,
        fps: 60,
        durationMs: 4000,
        cursor: [
          { t: 0, x: 0.2, y: 0.3, visible: true },
          { t: 1500, x: 0.6, y: 0.5, visible: true },
          { t: 3000, x: 0.75, y: 0.4, visible: true },
          { t: 4000, x: 0.5, y: 0.5, visible: true },
        ],
        clicks: [
          { t: 1200, x: 0.52, y: 0.46, button: 'left', kind: 'down' },
        ],
        keys: [
          { t: 800, combo: 'Ctrl + Shift + K', isShortcut: true },
        ],
      },
      beautification: { ...presetsMod.DEFAULT_BEAUTIFICATION },
      cursor: { ...presetsMod.DEFAULT_CURSOR },
      keystrokes: { ...presetsMod.DEFAULT_KEYSTROKES },
      webcam: {
        enabled: false,
        defaultLayout: 'pip',
        corner: 'bottom-right',
        size: 0.2,
        roundness: 0.3,
        mirror: true,
        shadow: 0.7,
        reactToZoom: true,
        backgroundBlur: false,
        borderColor: '#F5C518',
      },
      captions: {
        enabled: true,
        fontSize: 36,
        animation: 'karaoke',
        textColor: '#FFFFFF',
        highlightColor: '#FACC15',
        backgroundColor: 'rgba(10, 12, 18, 0.80)',
        bottomOffset: 0.08,
      },
      audio: {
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
      clips: [{ id: 'c1', sourceStartMs: 0, sourceEndMs: 4000, label: 'Main' }],
      trimRegions: [],
      zoomRegions: [
        {
          id: 'z1',
          startMs: 800,
          endMs: 2600,
          scale: 1.85,
          focusX: 0.65,
          focusY: 0.42,
          mode: 'manual',
          easing: 'smooth',
          inDurationMs: 400,
          outDurationMs: 400,
          followCursor: true,
        },
      ],
      speedRegions: [],
      webcamScenes: [],
      annotations: [
        {
          id: 'a-blur',
          type: 'blur',
          startMs: 500,
          endMs: 3500,
          x: 0.1,
          y: 0.15,
          width: 0.2,
          height: 0.12,
          color: '#FFFFFF',
          blurStrength: 18,
        },
        {
          id: 'a-text',
          type: 'text',
          startMs: 500,
          endMs: 3500,
          x: 0.68,
          y: 0.12,
          width: 0.22,
          height: 0.09,
          text: 'D3D11 GPU',
          color: '#F5C518',
          backgroundColor: 'rgba(12, 14, 20, 0.86)',
          fontSize: 24,
        },
        {
          id: 'a-arrow',
          type: 'arrow',
          startMs: 500,
          endMs: 3500,
          x: 0.55,
          y: 0.2,
          width: 0.1,
          height: 0.1,
          color: '#F5C518',
          arrowAngle: -30,
        },
      ],
      captionCues: [
        {
          id: 'cap-1',
          startMs: 300,
          endMs: 3700,
          text: 'Zero copy GPU export',
          words: [
            { word: 'Zero', startMs: 300, endMs: 1100 },
            { word: 'copy', startMs: 1100, endMs: 1900 },
            { word: 'GPU', startMs: 1900, endMs: 2800 },
            { word: 'export', startMs: 2800, endMs: 3700 },
          ],
        },
      ],
    };

    const plan = exportPlanMod.buildNativeFramePlan(project, 1920, 1080, 60, 1920, 1080, false);
    assert.strictEqual(plan.length, 240, '4s @ 60fps should plan exactly 240 frames');
    assert.ok(plan[100].zoomScale > 1.7, 'Mid-zoom frame should be zoomed in');
    assert.ok(Math.abs(plan[100].skewX) > 0.001, 'Perspective tilt should be active when zoomed off-center');

    const progressEvents = [];
    const res = await nativeMod.runNativeGpuExport(
      {
        jobId: 'test-native-gpu',
        project,
        aspect: '16:9',
        width: 1920,
        height: 1080,
        fps: 60,
        quality: 'high',
        outputPath: outMp4,
      },
      (ev) => progressEvents.push(ev)
    );

    assert.strictEqual(res.ok, true, `Native GPU export failed: ${res.error}`);
    assert.ok(fs.existsSync(outMp4) && fs.statSync(outMp4).size > 50_000, 'Exported MP4 must be non-empty');
    assert.ok(progressEvents.length >= 2, 'Native GPU export must emit live progress events');

    // Probe output streams, fps, Rec.709 color tags, and duration
    const probeJson = JSON.parse(
      execFileSync(ffprobePath, [
        '-v', 'error',
        '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,color_space,color_primaries,color_transfer:format=duration',
        '-of', 'json',
        outMp4,
      ], { encoding: 'utf8' })
    );
    const v = probeJson.streams.find((s) => s.codec_type === 'video');
    const a = probeJson.streams.find((s) => s.codec_type === 'audio');
    assert.ok(v, 'Output must contain video stream');
    assert.ok(a, 'Output must contain audio stream');
    assert.strictEqual(v.codec_name, 'h264');
    assert.strictEqual(v.width, 1920);
    assert.strictEqual(v.height, 1080);
    assert.strictEqual(v.r_frame_rate, '60/1', `Expected exact 60/1 fps, got ${v.r_frame_rate}`);
    assert.strictEqual(v.color_space, 'bt709', `Expected bt709 color_space, got ${v.color_space}`);
    const outDur = Number(probeJson.format.duration);
    assert.ok(Math.abs(outDur - 4.0) < 0.15, `Expected ~4.0s duration, got ${outDur}s`);

    // Verify rendered frame at 1.5s is NOT solid black (check mean luma via FFmpeg signalstats)
    const statsOut = execFileSync(ffmpegPath, [
      '-hide_banner', '-ss', '1.5', '-i', outMp4, '-frames:v', '1',
      '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-',
    ], { encoding: 'utf8' });
    const yAvgMatch = statsOut.match(/YAVG=([\d.]+)/);
    const yAvg = yAvgMatch ? Number(yAvgMatch[1]) : 0;
    assert.ok(yAvg > 25 && yAvg < 245, `Rendered frame must have valid non-black luma (got YAVG=${yAvg})`);

    console.log(
      `PASS [3]: Native D3D11 GPU 1080p60 full-stack export verified! (${res.encoder}, ${res.speedFactor}x real-time, YAVG=${yAvg.toFixed(1)}, ${outDur.toFixed(2)}s)`
    );

    // 4. Verify Real Encoded Size Probe (high bitrate vs WhatsApp compact target bitrate)
    const probeHigh = await nativeMod.probeRealExportSize({
      project,
      width: 1920,
      height: 1080,
      fps: 60,
      quality: 'high',
      format: 'mp4',
      targetBitrateMbps: 16,
      audioBitrateKbps: 192,
    });
    const probeCompact = await nativeMod.probeRealExportSize({
      project,
      width: 1280,
      height: 720,
      fps: 30,
      quality: 'standard',
      format: 'mp4',
      targetBitrateMbps: 1.5,
      audioBitrateKbps: 96,
    });
    assert.strictEqual(probeHigh.ok, true, `High size probe failed: ${probeHigh.error}`);
    assert.strictEqual(probeCompact.ok, true, `Compact size probe failed: ${probeCompact.error}`);
    assert.ok(
      probeHigh.measuredTotalBytes > probeCompact.measuredTotalBytes * 2,
      `High bitrate probe (${probeHigh.measuredTotalBytes}B) must be significantly larger than WhatsApp compact probe (${probeCompact.measuredTotalBytes}B)`
    );
    console.log(
      `PASS [4]: Real encoded size probe verified (16Mbps=${(probeHigh.measuredTotalBytes / 1048576).toFixed(2)}MB vs 1.5Mbps=${(probeCompact.measuredTotalBytes / 1048576).toFixed(2)}MB)`
    );

    // 5. Verify In/Out Export Range slicing via planEdits & Native GPU export
    const rangedProject = { ...project, inPointMs: 1000, outPointMs: 2500 };
    const rangedOut = path.join(tmpDir, 'exported-range.mp4');
    const rangedRes = await nativeMod.runNativeGpuExport({
      jobId: 'test-range-gpu',
      project: rangedProject,
      aspect: '16:9',
      width: 1280,
      height: 720,
      fps: 30,
      quality: 'standard',
      targetBitrateMbps: 3,
      audioBitrateKbps: 128,
      useInOutRange: true,
      outputPath: rangedOut,
    });
    assert.strictEqual(rangedRes.ok, true, `In/Out range GPU export failed: ${rangedRes.error}`);
    assert.ok(rangedRes.outputSizeBytes > 20_000, 'Ranged export must report actual outputSizeBytes');
    const rangeProbe = JSON.parse(
      execFileSync(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', rangedOut], { encoding: 'utf8' })
    );
    const rangeDur = Number(rangeProbe.format.duration);
    assert.ok(Math.abs(rangeDur - 1.5) < 0.15, `Expected ~1.5s In/Out export, got ${rangeDur}s`);
    console.log(`PASS [5]: In/Out range GPU export & target bitrate verified (${rangeDur.toFixed(2)}s, ${(rangedRes.outputSizeBytes / 1048576).toFixed(2)}MB)`);

    // 6. Verify editorStore Multi-Selection, Blade Slicing (Clip & Zoom), and Batch Multi-Delete
    const storeMod = bundleModule('src/store/editorStore.ts');
    const st = storeMod.useEditorStore;
    st.getState().setProject(project, true);
    assert.strictEqual(st.getState().sliceItemAt('clip', 'c1', 2000), true, 'Blade must slice video clip');
    assert.strictEqual(st.getState().project.clips.length, 2, 'Video clip split into 2 clips');
    assert.strictEqual(st.getState().sliceItemAt('zoom', 'z1', 1700), true, 'Blade must slice zoom region');
    assert.strictEqual(st.getState().project.zoomRegions.length, 2, 'Zoom region split into 2 zooms');
    st.getState().toggleSelectItem({ kind: 'zoom', id: st.getState().project.zoomRegions[0].id }, false);
    st.getState().toggleSelectItem({ kind: 'zoom', id: st.getState().project.zoomRegions[1].id }, true);
    assert.strictEqual(st.getState().selectedItems.length, 2, 'Additive multi-select must hold 2 zooms');
    assert.strictEqual(st.getState().deleteSelectedItem(), true, 'Batch multi-delete must remove both selected zooms');
    assert.strictEqual(st.getState().project.zoomRegions.length, 0, 'Both selected zooms removed in 1 undoable batch');
    st.getState().undo();
    assert.strictEqual(st.getState().project.zoomRegions.length, 2, 'Single Undo restores entire multi-delete batch');
    console.log('PASS [6]: Multi-select, Blade slicing (clip & region), and atomic batch delete/undo verified');

    // 7. Verify interrupted atomic save recovery (project.json.tmp -> project.json + clears recording-in-progress.json)
    const projectsMod = bundleModule('electron/projects.ts');
    const recDir = path.join(tmpDir, 'interrupted-take.recodme');
    fs.mkdirSync(recDir, { recursive: true });
    const recVideo = path.join(recDir, 'screen.mp4');
    fs.copyFileSync(srcMp4, recVideo);
    const recProj = { ...project, id: 'recovered-proj', folderPath: recDir, media: { ...project.media, screenFile: recVideo } };
    fs.writeFileSync(path.join(recDir, 'project.json.tmp'), JSON.stringify(recProj, null, 2), 'utf8');
    fs.writeFileSync(path.join(recDir, 'recording-in-progress.json'), '{"started":1}', 'utf8');
    const loaded = projectsMod.loadProject(recDir);
    assert.ok(loaded && loaded.id === 'recovered-proj', 'loadProject must auto-recover valid project.json.tmp');
    assert.ok(fs.existsSync(path.join(recDir, 'project.json')), 'project.json.tmp must be promoted to project.json');
    assert.ok(!fs.existsSync(path.join(recDir, 'recording-in-progress.json')), 'Stale recording-in-progress.json must be cleaned on recovery');
    console.log('PASS [7]: Interrupted recording project.json.tmp auto-recovery verified');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('\nALL NATIVE GPU EXPORT CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Native GPU export test failed:', err);
  process.exit(1);
});
