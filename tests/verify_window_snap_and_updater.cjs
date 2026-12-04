const { app, BrowserWindow, ipcMain, nativeImage, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const rootDir = path.resolve(__dirname, '..');
const preload = path.join(rootDir, 'dist-electron', 'preload.cjs');
const indexHtml = path.join(rootDir, 'dist', 'index.html');

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name} ${extra}`);
  if (!cond) failures++;
}

app.whenReady().then(async () => {
  // 1. Win32 DWM PowerShell script presence check
  const winBoundsSrc = fs.readFileSync(path.join(rootDir, 'electron', 'windowBounds.ts'), 'utf-8');
  const psMatch = /const WINDOW_BOUNDS_PS1 = `([\s\S]*?)`;/.exec(winBoundsSrc);
  check('Extracted Win32 PowerShell worker script', Boolean(psMatch));

  // 2. Test SnipOverlayWindow 1-click Window Snap
  let snipCommitted = null;
  ipcMain.on('snip:ready', () => {});
  ipcMain.on('snip:commit', (_e, payload) => {
    snipCommitted = payload;
  });

  const snipWin = new BrowserWindow({
    width: 1600,
    height: 900,
    frame: false,
    show: true,
    backgroundColor: '#000000',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await snipWin.loadFile(indexHtml, { query: { window: 'snip' } });
  await sleep(400);

  const buf = Buffer.alloc(4 * 4 * 4, 80);
  const fakeImg = nativeImage.createFromBitmap(buf, { width: 4, height: 4 }).toDataURL();

  snipWin.webContents.send('snip:start', {
    previewDataUrl: fakeImg,
    physWidth: 1600,
    physHeight: 900,
    scaleFactor: 1,
    mode: 'copy',
    windows: [{ title: 'YouTube — Chrome', x: 160, y: 90, width: 800, height: 450 }],
  });
  await sleep(300);

  snipWin.webContents.sendInputEvent({ type: 'mouseMove', x: 400, y: 250 });
  await sleep(100);
  snipWin.webContents.sendInputEvent({ type: 'mouseDown', x: 400, y: 250, button: 'left', clickCount: 1 });
  snipWin.webContents.sendInputEvent({ type: 'mouseUp', x: 400, y: 250, button: 'left', clickCount: 1 });
  await sleep(250);

  check(
    'SnipOverlay 1-click snaps exact detected window bounds',
    snipCommitted &&
      Math.abs(snipCommitted.nx - 0.1) < 0.01 &&
      Math.abs(snipCommitted.ny - 0.1) < 0.01 &&
      Math.abs(snipCommitted.nw - 0.5) < 0.01 &&
      Math.abs(snipCommitted.nh - 0.5) < 0.01,
    JSON.stringify(snipCommitted)
  );
  snipWin.destroy();

  // 3. Test RegionSelectorWindow Snap Window (W key + click)
  let submittedRegion = null;
  ipcMain.handle('region:get-backdrop', () => null);
  ipcMain.handle('region:get-windows', () => [
    { title: 'Visual Studio Code', x: 120, y: 80, width: 960, height: 540 },
  ]);
  ipcMain.on('region:ready', () => {});
  ipcMain.on('region:submit', (_e, r) => {
    submittedRegion = r;
  });

  const regWin = new BrowserWindow({
    width: 1600,
    height: 900,
    frame: false,
    show: true,
    backgroundColor: '#111111',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await regWin.loadFile(indexHtml, { query: { window: 'region', displayId: '1', scale: '1', autoRecord: '1', frozen: '0' } });
  await sleep(500);

  regWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'W' });
  regWin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'W' });
  await sleep(150);
  regWin.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 300 });
  await sleep(150);
  regWin.webContents.sendInputEvent({ type: 'mouseDown', x: 500, y: 300, button: 'left', clickCount: 1 });
  regWin.webContents.sendInputEvent({ type: 'mouseUp', x: 500, y: 300, button: 'left', clickCount: 1 });
  await sleep(200);
  regWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  regWin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await sleep(250);

  check(
    'RegionSelector Snap Window snaps exact window bounds & submits on Enter',
    submittedRegion &&
      submittedRegion.x === 120 &&
      submittedRegion.y === 80 &&
      submittedRegion.width === 960 &&
      submittedRegion.height === 540,
    JSON.stringify(submittedRegion)
  );
  regWin.destroy();

  // 4. Live GitHub Releases API reachability & asset parsing (skipped if OFFLINE=1)
  if (process.env.OFFLINE !== '1') {
    const res = await net.fetch('https://api.github.com/repos/theshubzworld/RecordME/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Recordme-Test' },
    });
    check('GitHub Releases API responds 200 OK', res.ok, `status=${res.status}`);
    if (res.ok) {
      const json = await res.json();
      const exe = (json.assets || []).find((a) => /\.exe$/i.test(a.name || ''));
      check('Latest GitHub release exposes tag & Windows .exe installer URL', Boolean(json.tag_name && exe?.browser_download_url), `${json.tag_name} -> ${exe?.name}`);
    }
  }

  console.log(failures === 0 ? 'ALL WINDOW-SNAP & UPDATER CHECKS PASSED' : `FAILED: ${failures}`);
  app.exit(failures === 0 ? 0 : 1);
});
