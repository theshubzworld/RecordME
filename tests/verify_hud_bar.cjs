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
  ipcMain.handle('capture:get-displays', () => [
    { id: 1, label: 'Display 1', bounds: { x: 0, y: 0, width: 2048, height: 1152 }, scaleFactor: 1.25, primary: true },
  ]);

  const win = new BrowserWindow({
    width: 1040,
    height: 124,
    frame: false,
    show: true,
    transparent: false,
    backgroundColor: '#1a1b26',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadFile(indexHtml, { query: { window: 'hud' } });
  await sleep(600);

  await win.webContents.executeJavaScript(`(() => { document.documentElement.dataset.theme = 'dark'; document.documentElement.classList.add('dark'); })()`);
  await sleep(150);
  const darkRect = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-hud-dock]');
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight };
  })()`);
  check(
    'Dark HUD dock fits cleanly with >24px margin on both sides',
    darkRect.left >= 24 && darkRect.right <= darkRect.vw - 24 && darkRect.top >= 8 && darkRect.bottom <= darkRect.vh - 8,
    JSON.stringify(darkRect)
  );

  for (const width of [900,776,760]) {
    win.setContentSize(width,124);
    await sleep(120);
    const margins = await win.webContents.executeJavaScript(`(() => {
      const r=document.querySelector('[data-hud-dock]').getBoundingClientRect();
      return [r.left,innerWidth-r.right];
    })()`);
    check('Narrow bar '+width+' keeps side margins', margins.every(m=>m>24),JSON.stringify(margins));
  }
  console.log(failures === 0 ? 'ALL HUD BAR CHECKS PASSED' : `HUD BAR CHECKS FAILED: ${failures}`);
  app.exit(failures === 0 ? 0 : 1);
});
