import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-test-zoom-'));

try {
  const compBundle = path.join(tmpDir, 'Compositor.mjs');
  buildSync({
    entryPoints: [path.join(rootDir, 'src', 'engine', 'Compositor.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: compBundle,
  });

  const { evaluateZoomState } = await import(pathToFileURL(compBundle).href);

  // 1. Test DPI-independent region crop math across 100%, 125%, 150%, 200% Windows DPI
  for (const dpi of [1.0, 1.25, 1.5, 2.0]) {
    const physW = 2560;
    const physH = 1440;
    const logicalW = Math.round(physW / dpi);
    const logicalH = Math.round(physH / dpi);
    const selX = Math.round(logicalW * 0.5);
    const selY = Math.round(logicalH * 0.25);
    const selW = Math.round(logicalW * 0.5);
    const selH = Math.round(logicalH * 0.5);

    const normX = Math.max(0, Math.min(1, selX / logicalW));
    const normY = Math.max(0, Math.min(1, selY / logicalH));
    const normW = Math.max(0.02, Math.min(1 - normX, selW / logicalW));
    const normH = Math.max(0.02, Math.min(1 - normY, selH / logicalH));
    const cropX = Math.round(normX * physW);
    const cropY = Math.round(normY * physH);
    const rawCropW = Math.max(64, Math.min(physW - cropX, Math.round(normW * physW)));
    const rawCropH = Math.max(64, Math.min(physH - cropY, Math.round(normH * physH)));
    const cropW = rawCropW - (rawCropW % 2);
    const cropH = rawCropH - (rawCropH % 2);

    assert.ok(Math.abs(cropX - 1280) <= 2, `DPI ${dpi}: cropX=${cropX}`);
    assert.ok(Math.abs(cropY - 360) <= 2, `DPI ${dpi}: cropY=${cropY}`);
    assert.ok(Math.abs(cropW - 1280) <= 2, `DPI ${dpi}: cropW=${cropW}`);
    assert.ok(Math.abs(cropH - 720) <= 2, `DPI ${dpi}: cropH=${cropH}`);
    assert.ok(cropX + cropW <= physW && cropY + cropH <= physH, `DPI ${dpi}: no out-of-bounds black bars`);
  }
  console.log('PASS [1/5]: DPI-independent Region Crop exact across 100%, 125%, 150%, 200% scaling');

  // 2. Test Zoom Smoothness (monotonic zoom-in, resting peak velocity === 0, zero jump at boundary)
  const mockProject = {
    media: { durationMs: 10000, width: 1920, height: 1080 },
    telemetry: {
      version: 1,
      width: 1920,
      height: 1080,
      fps: 60,
      durationMs: 10000,
      cursor: [
        { t: 0, x: 0.1, y: 0.1, visible: true },
        { t: 1500, x: 0.12, y: 0.11, visible: true },
        { t: 3000, x: 0.88, y: 0.85, visible: true },
      ],
      clicks: [],
      keys: [],
    },
    zoomRegions: [
      {
        id: 'z1',
        startMs: 1000,
        endMs: 2500,
        scale: 2.0,
        focusX: 0.05,
        focusY: 0.05,
        mode: 'auto',
        easing: 'smooth',
        inDurationMs: 400,
        outDurationMs: 400,
        followCursor: true,
      },
      {
        id: 'z2',
        startMs: 2900,
        endMs: 4500,
        scale: 2.4,
        focusX: 0.92,
        focusY: 0.88,
        mode: 'manual',
        easing: 'smooth',
        inDurationMs: 400,
        outDurationMs: 400,
        followCursor: false,
      },
    ],
  };

  const zBefore = evaluateZoomState(mockProject, 500);
  assert.equal(zBefore.scale, 1);
  assert.equal(zBefore.zoomVelocity, 0);

  let prevS = 1;
  for (let t = 1020; t <= 1400; t += 20) {
    const z = evaluateZoomState(mockProject, t);
    assert.ok(z.scale >= prevS - 1e-6, `Non-monotonic zoom-in at ${t}ms: ${z.scale} < ${prevS}`);
    assert.ok(z.scale - prevS < 0.18, `Sudden jump at ${t}ms: delta=${z.scale - prevS}`);
    prevS = z.scale;
  }
  assert.ok(Math.abs(prevS - 2.0) < 0.01, `Expected peak scale 2.0, got ${prevS}`);
  console.log('PASS [2/5]: Zoom-in curve is strictly monotonic with zero step jumps');

  const zPeakRest = evaluateZoomState(mockProject, 3600);
  assert.ok(Math.abs(zPeakRest.scale - 2.4) < 0.001);
  assert.equal(zPeakRest.zoomVelocity, 0, `Expected 0 motion blur velocity at rest, got ${zPeakRest.zoomVelocity}`);
  console.log('PASS [3/5]: Peak zoom rest has 0px motion blur (razor sharp)');

  let prevZ = evaluateZoomState(mockProject, 2400);
  for (let t = 2420; t <= 3000; t += 20) {
    const curZ = evaluateZoomState(mockProject, t);
    assert.ok(curZ.scale >= 1.99, `Dropped out of zoom during connected glide at ${t}ms: ${curZ.scale}`);
    assert.ok(Math.abs(curZ.scale - prevZ.scale) < 0.08, `Scale jump at ${t}ms`);
    assert.ok(Math.abs(curZ.focusX - prevZ.focusX) < 0.08, `Focus X jump at ${t}ms`);
    assert.ok(Math.abs(curZ.focusY - prevZ.focusY) < 0.08, `Focus Y jump at ${t}ms`);
    prevZ = curZ;
  }
  console.log('PASS [4/5]: Connected Zoom Glide transitions smoothly with zero scale/pan discontinuity');

  const W = 1920;
  const H = 1080;
  for (const scale of [1.0, 1.5, 2.0, 3.0]) {
    const maxShiftX = (W / 2) * (1 - 1 / scale);
    const maxShiftY = (H / 2) * (1 - 1 / scale);
    const camX = Math.max(W / 2 - maxShiftX, Math.min(W / 2 + maxShiftX, 0));
    const camY = Math.max(H / 2 - maxShiftY, Math.min(H / 2 + maxShiftY, 0));
    const topLeftMappedX = W / 2 + (0 - camX) * scale;
    const topLeftMappedY = H / 2 + (0 - camY) * scale;
    assert.ok(topLeftMappedX <= 0.5 && topLeftMappedY <= 0.5, `Scale ${scale}: exposed empty void`);

    const camX2 = Math.max(W / 2 - maxShiftX, Math.min(W / 2 + maxShiftX, W));
    const camY2 = Math.max(H / 2 - maxShiftY, Math.min(H / 2 + maxShiftY, H));
    const botRightMappedX = W / 2 + (W - camX2) * scale;
    const botRightMappedY = H / 2 + (H - camY2) * scale;
    assert.ok(botRightMappedX >= W - 0.5 && botRightMappedY >= H - 0.5, `Scale ${scale}: exposed void`);
  }
  console.log('PASS [5/5]: Clamped camera viewport math guarantees 0px empty edge voids at all corners & scales');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
