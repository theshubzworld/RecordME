import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const skipElectron = process.argv.includes('--unit-only');
const require = createRequire(import.meta.url);
const electronBin = require('electron');

const suites = [
  { name: 'Windows updates and safe installer handoff', cmd: process.execPath, args: [path.join(__dirname, 'verify_updates.cjs')] },
  { name: 'Studio Upgrades (Native Res, 8x Speed, Fast Export, MCP Bridge)', cmd: process.execPath, args: [path.join(__dirname, 'verify_studio_upgrades.cjs')] },
  { name: 'Native Zero-Copy D3D11 GPU Export Engine', cmd: process.execPath, args: [path.join(__dirname, 'verify_native_gpu_export.cjs')] },
  { name: 'Recording, audio edits, privacy and recovery', cmd: process.execPath, args: [path.join(__dirname, 'verify_recording_upgrade.cjs')] },
  { name: 'Editing Logic (Split/Reorder/Delete/Blur/Undo)', cmd: process.execPath, args: [path.join(__dirname, 'verify_editing_logic.mjs')] },
  { name: 'DPI Region Crop & Zoom Camera Math', cmd: process.execPath, args: [path.join(__dirname, 'verify_zoom_and_region.mjs')] },
  { name: 'A/V Sync, Live FFmpeg CFR/Mux & Code Invariants', cmd: process.execPath, args: [path.join(__dirname, 'verify_av_sync_and_invariants.cjs')] },
];

if (!skipElectron) {
  if (!fs.existsSync(path.join(rootDir, 'dist', 'index.html')) || !fs.existsSync(path.join(rootDir, 'dist-electron', 'preload.cjs'))) {
    console.error('Missing build artifacts (dist/ or dist-electron/). Run `npm run build` before `npm test`.');
    process.exit(1);
  }
  suites.push(
    { name: 'UI: Window Snap & GitHub Updater', cmd: electronBin, args: [path.join(__dirname, 'verify_window_snap_and_updater.cjs')] },
    { name: 'UI: Studio Visual Previews & Lightbox', cmd: electronBin, args: [path.join(__dirname, 'verify_studio_previews.cjs')] },
    { name: 'UI: Freeze-Frame Region Resizer & Full Display Bounds', cmd: electronBin, args: [path.join(__dirname, 'verify_region_backdrop.cjs')] },
    { name: 'UI: Area Resizer -> Instant DPI-Mapped Record', cmd: electronBin, args: [path.join(__dirname, 'verify_area_record.cjs')] },
    { name: 'UI: Floating HUD Recording Bar Geometry', cmd: electronBin, args: [path.join(__dirname, 'verify_hud_bar.cjs')] }
  );
}

let passed = 0;
let failed = 0;
const tStart = Date.now();

for (const suite of suites) {
  const s0 = Date.now();
  console.log(`\n=== Running: ${suite.name} ===`);
  const res = spawnSync(suite.cmd, suite.args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: Boolean(suite.shell),
  });
  const elapsed = ((Date.now() - s0) / 1000).toFixed(2);
  if (res.status === 0) {
    console.log(`✓ ${suite.name} (${elapsed}s)`);
    passed++;
  } else {
    console.error(`✗ ${suite.name} FAILED with exit code ${res.status} (${elapsed}s)`);
    failed++;
  }
}

const totalSec = ((Date.now() - tStart) / 1000).toFixed(2);
console.log(`\n========================================`);
console.log(`Recordme Regression Suite: ${passed}/${suites.length} passed, ${failed} failed (${totalSec}s)`);
console.log(`========================================`);
process.exit(failed === 0 ? 0 : 1);
