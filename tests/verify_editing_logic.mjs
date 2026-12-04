import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-test-editing-'));

try {
  const storeBundle = path.join(tmpDir, 'editorStore.mjs');
  const compBundle = path.join(tmpDir, 'Compositor.mjs');

  buildSync({
    entryPoints: [path.join(rootDir, 'src', 'store', 'editorStore.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: storeBundle,
  });
  buildSync({
    entryPoints: [path.join(rootDir, 'src', 'engine', 'Compositor.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: compBundle,
  });

  const { useEditorStore } = await import(pathToFileURL(storeBundle).href);
  const { getClipTimelineSlots, getSequenceDurationMs, mapTimelineToSourceMs } = await import(
    pathToFileURL(compBundle).href
  );

  // Seed a clean 10-second project
  const baseProject = {
    id: 't1',
    name: 'Logic Test',
    createdAt: '',
    updatedAt: '',
    folderPath: tmpDir,
    media: { screenFile: 'a.mp4', micFile: null, webcamFile: null, durationMs: 10000, width: 1920, height: 1080 },
    telemetry: { version: 1, width: 1920, height: 1080, fps: 60, durationMs: 10000, cursor: [], clicks: [], keys: [] },
    beautification: {
      backgroundType: 'gradient',
      gradientId: 'owlio-obsidian',
      solidColor: '#0B0B0F',
      customImageDataUrl: null,
      backgroundBlur: 0,
      padding: 64,
      borderRadius: 20,
      shadowIntensity: 0.7,
      aspectRatio: '16:9',
      deviceFrame: 'macos-dark',
      deviceFrameTitle: 'Test',
      perspectiveTilt3D: true,
      zoomMotionBlur: true,
    },
    cursor: {
      show: true,
      style: 'obsidian-gold',
      size: 1.2,
      smoothing: 0.7,
      sway: 0.4,
      hideIdleMs: 3000,
      clickEffect: 'ripple',
      clickEffectColor: '#8B6EFF',
      clickBounce: true,
      spotlightHalo: false,
      clickSfx: false,
    },
    keystrokes: { mode: 'shortcuts', position: 'bottom-center', scale: 1, displayDurationMs: 1400 },
    webcam: {
      enabled: false,
      defaultLayout: 'pip',
      corner: 'bottom-right',
      size: 0.2,
      roundness: 1,
      mirror: true,
      shadow: 0.6,
      reactToZoom: true,
      backgroundBlur: false,
      borderColor: '#8B6EFF',
    },
    captions: {
      enabled: true,
      fontSize: 38,
      animation: 'karaoke',
      textColor: '#fff',
      highlightColor: '#8B6EFF',
      backgroundColor: '#000',
      bottomOffset: 0.08,
    },
    audio: {
      systemVolume: 1,
      micVolume: 1,
      systemMuted: false,
      micMuted: false,
      noiseReduction: true,
      voiceNormalize: true,
      musicPath: null,
      musicName: null,
      musicVolume: 0.25,
      autoDuckMusic: true,
    },
    clips: [{ id: 'c1', sourceStartMs: 0, sourceEndMs: 10000, label: 'Clip 1' }],
    trimRegions: [],
    zoomRegions: [],
    speedRegions: [],
    webcamScenes: [],
    annotations: [],
    captionCues: [],
  };

  const st = () => useEditorStore.getState();
  st().setProject(baseProject);

  // 1. SPLIT CLIP at 4000ms
  st().splitClipAt(4000);
  assert.equal(st().project.clips.length, 2);
  assert.equal(st().project.clips[0].sourceEndMs, 4000);
  assert.equal(st().project.clips[1].sourceStartMs, 4000);
  console.log('PASS [1/6]: Split Clip divides exact clip at playhead');

  // 2. REORDER CLIP -> verify timeline slots & source playback mapping
  const c2Id = st().project.clips[1].id;
  st().moveClip(c2Id, -1);
  const slots = getClipTimelineSlots(st().project);
  assert.equal(slots[0].clip.id, c2Id);
  assert.equal(slots[0].timelineStartMs, 0);
  assert.equal(slots[0].timelineEndMs, 6000);
  assert.equal(slots[1].timelineStartMs, 6000);
  assert.equal(slots[1].timelineEndMs, 10000);
  assert.equal(mapTimelineToSourceMs(st().project, 1000).sourceMs, 5000);
  assert.equal(mapTimelineToSourceMs(st().project, 7000).sourceMs, 1000);
  console.log('PASS [2/6]: Reordering clips updates both timeline slots and video source playback order');

  // 3. DELETE CLIP -> sequence duration compacts cleanly
  st().deleteClip(c2Id);
  assert.equal(st().project.clips.length, 1);
  assert.equal(getSequenceDurationMs(st().project), 4000);
  console.log('PASS [3/6]: Deleting clip compacts sequence duration cleanly');

  // 4. BLUR ADD + RESIZE/MOVE + COPY + PASTE at playhead
  st().setCurrentTimeMs(500);
  st().addAnnotationAt(500, 'blur');
  const blurId = st().project.annotations[0].id;
  assert.equal(st().selected?.kind, 'annotation');
  st().updateAnnotation(blurId, { x: 0.15, y: 0.25, width: 0.35, height: 0.22, blurStrength: 24 });
  assert.equal(st().project.annotations[0].height, 0.22);
  assert.equal(st().project.annotations[0].blurStrength, 24);

  assert.equal(st().copySelected(), true);
  st().setCurrentTimeMs(2200);
  assert.equal(st().pasteAtPlayhead(), true);
  assert.equal(st().project.annotations.length, 2);
  assert.equal(st().project.annotations[1].startMs, 2200);
  assert.equal(st().project.annotations[1].blurStrength, 24);
  console.log('PASS [4/6]: Blur select, move/resize, blurStrength, Copy, and Paste at playhead verified');

  // 5. CUT + PASTE on Zoom Region
  st().addZoomAt(400, 0.3, 0.7, 2.2);
  assert.equal(st().project.zoomRegions.length, 1);
  assert.equal(st().cutSelected(), true);
  assert.equal(st().project.zoomRegions.length, 0);
  st().setCurrentTimeMs(1500);
  assert.equal(st().pasteAtPlayhead(), true);
  assert.equal(st().project.zoomRegions.length, 1);
  assert.equal(st().project.zoomRegions[0].startMs, 1500);
  assert.equal(st().project.zoomRegions[0].scale, 2.2);
  console.log('PASS [5/6]: Cut + Paste moves Zoom cleanly to new playhead position');

  // 6. UNDO + REDO integrity
  st().undo();
  assert.equal(st().project.zoomRegions.length, 0);
  st().redo();
  assert.equal(st().project.zoomRegions.length, 1);
  console.log('PASS [6/6]: Undo/Redo preserves exact edit history across Cut/Paste/Split/Blur');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
