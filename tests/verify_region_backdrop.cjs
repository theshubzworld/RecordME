const { app, BrowserWindow, ipcMain, nativeImage, screen } = require('electron');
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

function yellowDataUrl() {
  const w = 4;
  const h = 4;
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4 + 0] = 0;
    buf[i * 4 + 1] = 230;
    buf[i * 4 + 2] = 255;
    buf[i * 4 + 3] = 255;
  }
  return nativeImage.createFromBitmap(buf, { width: w, height: h }).toDataURL();
}

function pixelAt(img, x, y) {
  const size = img.getSize();
  const bmp = img.toBitmap();
  const i = (Math.min(size.height - 1, y) * size.width + Math.min(size.width - 1, x)) * 4;
  return { r: bmp[i + 2], g: bmp[i + 1], b: bmp[i], a: bmp[i + 3] };
}

app.whenReady().then(async () => {
  const disp = screen.getPrimaryDisplay();
  let ready = false;
  ipcMain.handle('region:get-backdrop', () => yellowDataUrl());
  ipcMain.handle('region:get-windows', () => []);
  ipcMain.on('region:ready', () => { ready = true; });

  const win = new BrowserWindow({
    x: disp.bounds.x,
    y: disp.bounds.y,
    width: disp.bounds.width,
    height: disp.bounds.height,
    frame: false,
    show: false,
    transparent: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    backgroundColor: '#000000',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  win.setBounds(disp.bounds);
  win.setAlwaysOnTop(true, 'screen-saver');
  await win.loadFile(indexHtml, { query: { window: 'region', displayId: String(disp.id), scale: String(disp.scaleFactor), autoRecord: '1', frozen: '1' } });
  win.setBounds(disp.bounds);
  win.show();
  win.setBounds(disp.bounds);
  await sleep(700);

  const winBounds = win.getBounds();
  const innerSize = await win.webContents.executeJavaScript('({w: window.innerWidth, h: window.innerHeight})');
  check(
    'Opaque resizer covers full display bounds (NOT clamped to workArea)',
    winBounds.width === disp.bounds.width &&
      winBounds.height === disp.bounds.height &&
      innerSize.w === disp.bounds.width &&
      innerSize.h === disp.bounds.height,
    JSON.stringify({ expected: disp.bounds, winBounds, innerSize })
  );

  check('Renderer signals region:ready after decoding backdrop', ready);
  const hasBackdrop = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-region-backdrop]"))');
  check('Backdrop layer is mounted', hasBackdrop);

  const shot = await win.webContents.capturePage();
  const sz = shot.getSize();
  const inside = pixelAt(shot, Math.round(sz.width / 2), Math.round(sz.height / 2));
  const outside = pixelAt(shot, 40, Math.round(sz.height - 40));

  check('Selection interior shows the real backdrop (bright yellow, NOT white)', inside.r > 230 && inside.g > 200 && inside.b < 40, JSON.stringify(inside));
  check('Area outside the box is dimmed', outside.r < inside.r * 0.7 && outside.g < inside.g * 0.7, JSON.stringify(outside));

  ipcMain.removeHandler('region:get-backdrop');
  ipcMain.handle('region:get-backdrop', () => null);
  ready = false;
  const win2 = new BrowserWindow({
    width: 800,
    height: 600,
    frame: false,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await win2.loadFile(indexHtml, { query: { window: 'region', displayId: '1', scale: '1', autoRecord: '1', frozen: '1' } });
  await sleep(700);
  check('Null backdrop still signals ready (safe fallback)', ready);

  console.log(failures === 0 ? 'ALL REGION BACKDROP CHECKS PASSED' : `REGION BACKDROP CHECKS FAILED: ${failures}`);
  app.exit(failures === 0 ? 0 : 1);
});
