const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');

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
  // Part 1: Region resizer in autoRecord mode
  let submitted;
  ipcMain.handle('region:get-windows', () => []);
  ipcMain.on('region:submit', (_e, region) => {
    submitted = region;
  });

  const regionWin = new BrowserWindow({
    width: 1600,
    height: 900,
    frame: false,
    show: true,
    backgroundColor: '#111111',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await regionWin.loadFile(indexHtml, { query: { window: 'region', displayId: '1', scale: '1', autoRecord: '1' } });
  await sleep(700);

  const uiText = await regionWin.webContents.executeJavaScript('document.body.innerText');
  check('Resizer shows Start Recording button in autoRecord mode', /Start Recording/.test(uiText));
  check('Resizer shows Record This Area quick pill', /Record This Area/.test(uiText));

  regionWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  regionWin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await sleep(300);
  check(
    'Enter submits region with viewport + display metadata',
    submitted && submitted.width >= 80 && submitted.height >= 80 && submitted.viewportWidth > 0 && submitted.displayId === 1,
    JSON.stringify(submitted)
  );
  regionWin.destroy();

  // Part 2: HUD receives region & starts native recording on exact DPI-mapped crop
  let nativeOpts = null;
  let telemetryBounds = null;
  ipcMain.handle('capture:get-displays', () => [
    { id: 1, label: 'D1', bounds: { x: 0, y: 0, width: 1600, height: 900 }, scaleFactor: 1.25, primary: true },
  ]);
  let mockSourceDisplayId = '1';
  ipcMain.handle('capture:get-sources', () => [
    { id: 'screen:0:0', name: 'Entire screen', type: 'screen', displayId: mockSourceDisplayId, thumbnailDataUrl: '', bounds: mockSourceDisplayId ? { x: 0, y: 0, width: 1600, height: 900 } : undefined },
  ]);
  for (const action of ['begin','write','seal-video','abandon','health']) ipcMain.handle('recording:' + action, () => '');
  ipcMain.handle('recording:frames',()=>true);
  ipcMain.handle('native-rec:start', (_e, opts) => {
    nativeOpts = opts;
    return { ok: true, startedAtMs: Date.now() };
  });
  ipcMain.handle('native-rec:stop-to-project', () => ({ id: 'mock', folderPath: '', media: {} }));
  ipcMain.handle('window:open-editor', () => true);
  ipcMain.handle('telemetry:start', (_e, b) => {
    telemetryBounds = b;
    return true;
  });
  ipcMain.handle('telemetry:stop', () => ({ version: 1, width: 1, height: 1, fps: 60, durationMs: 1000, cursor: [], clicks: [], keys: [] }));
  const phases = [];
  ipcMain.on('recording:phase', (_e,next) => phases.push(next));
  ipcMain.on('region:set-recording-border', () => {});
  ipcMain.handle('settings:get', () => ({ settings: {}, hotkeyStatus: {} }));

  const hudWin = new BrowserWindow({
    width: 900,
    height: 120,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, partition: 'recordme-area-test' },
  });
  await hudWin.loadFile(indexHtml, { query: { window: 'hud' } });
  await sleep(500);

  // No actual devices needed in this isolated DPI test.
  await hudWin.webContents.executeJavaScript(`document.querySelector('[title="Microphone enabled"]').click();
    document.querySelector('[title="All desktop audio enabled"]').click();`);
  await sleep(80);
  hudWin.webContents.send('recording:instant-start', {
    region: { x: 100, y: 50, width: 801, height: 451, viewportWidth: 1600, viewportHeight: 900, displayId: 1, scaleFactor: 1.25 },
  });
  for (let i = 0; i < 30 && (!nativeOpts || !telemetryBounds); i++) {
    await sleep(150);
  }

  check('HUD started native recorder in region mode', nativeOpts && nativeOpts.mode === 'region', JSON.stringify(nativeOpts));
  if (nativeOpts) {
    check('Region offsets map to physical pixels (125% DPI)', nativeOpts.offsetX === 125 && nativeOpts.offsetY === 63, `${nativeOpts.offsetX},${nativeOpts.offsetY}`);
    check('Region size is even-aligned', nativeOpts.width % 2 === 0 && nativeOpts.height % 2 === 0, `${nativeOpts.width}x${nativeOpts.height}`);
    check('Region stays inside physical display', nativeOpts.offsetX + nativeOpts.width <= 2000 && nativeOpts.offsetY + nativeOpts.height <= 1125);
  }
  check('Telemetry bounds follow selected region', telemetryBounds && telemetryBounds.width === 801 && telemetryBounds.height === 451, JSON.stringify(telemetryBounds));

  hudWin.webContents.send('recording:stop-from-tray');
  await sleep(500);
  check('Area capture confirms recording and saves once',phases.join(',') === 'preparing,starting,recording,saving,idle',JSON.stringify(phases));

  // Part 3: Windows desktopCapturer often returns empty display_id ("") for single-display screen sources.
  // Region recording must still start cleanly without throwing "Source changed".
  mockSourceDisplayId = '';
  nativeOpts = null;
  phases.length = 0;
  hudWin.webContents.send('recording:instant-start', {
    region: { x: 100, y: 50, width: 801, height: 451, viewportWidth: 1600, viewportHeight: 900, displayId: 1, scaleFactor: 1.25 },
  });
  for (let i = 0; i < 30 && !nativeOpts; i++) {
    await sleep(150);
  }
  check('Region recording starts when desktopCapturer omits display_id', Boolean(nativeOpts && nativeOpts.mode === 'region'), JSON.stringify(nativeOpts));
  hudWin.webContents.send('recording:stop-from-tray');
  await sleep(500);
  check('Empty display_id capture finishes without error', phases.join(',') === 'preparing,starting,recording,saving,idle', JSON.stringify(phases));

  console.log(failures === 0 ? 'ALL AREA RECORD CHECKS PASSED' : `AREA RECORD CHECKS FAILED: ${failures}`);
  app.exit(failures === 0 ? 0 : 1);
});
