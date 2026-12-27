const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const rootDir = path.resolve(__dirname, '..');
const preload = path.join(rootDir, 'dist-electron', 'preload.cjs');
const indexHtml = path.join(rootDir, 'dist', 'index.html');
const sampleShotPath = path.join(rootDir, 'public', 'brand', 'readme-banner.png');
const sampleIconPath = path.join(rootDir, 'public', 'icons', 'recodme-256.png');

protocol.registerSchemesAsPrivileged([
  { scheme: 'recodme-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name} ${extra}`);
  if (!cond) failures++;
}

app.whenReady().then(async () => {
  protocol.handle('recodme-media', (request) => {
    const u = new URL(request.url);
    const fp = u.searchParams.get('path');
    if (!fp || !fs.existsSync(fp)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(fp), { status: 200, headers: { 'Content-Type': 'image/png' } });
  });

  ipcMain.handle('project:get-active-path', () => null);
  ipcMain.handle('screenshot:get-active-path', () => null);
  ipcMain.handle('settings:resume-hotkeys', () => true);
  ipcMain.handle('project:load', () => null);
  ipcMain.handle('project:list', () => [
    {
      id: 'proj-demo-1',
      name: 'Product Demo Walkthrough',
      folderPath: 'C:\\Fake\\Demo.recodme',
      screenFile: '',
      updatedAt: new Date().toISOString(),
      durationMs: 42000,
      width: 2560,
      height: 1440,
      sizeBytes: 18400000,
    },
  ]);
  ipcMain.handle('recording:unfinished', () => []);
  ipcMain.handle('screenshot:preview', (_e,file) => ({
    folderPath:file, imageFile:file, annotations:[], crop:null, beautification:{enabled:false},
  }));
  ipcMain.handle('screenshot:list', () => [
    {
      id: 'shot-1',
      name: 'Recordme Banner Capture',
      folderPath: sampleShotPath,
      imageFile: sampleShotPath,
      updatedAt: new Date().toISOString(),
      width: 1600,
      height: 760,
      sizeBytes: 478745,
    },
    {
      id: 'shot-2',
      name: 'Studio Clapper Mark',
      folderPath: sampleIconPath,
      imageFile: sampleIconPath,
      updatedAt: new Date(Date.now() - 60000).toISOString(),
      width: 256,
      height: 256,
      sizeBytes: 16693,
    },
  ]);
  ipcMain.handle('settings:get', () => ({ settings: { hotkeys: {} }, hotkeyStatus: {} }));
  ipcMain.handle('storage:get-dirs', () => ({ screenshotsDir: '', exportsDir: '', projectsDir: '' }));
  ipcMain.handle('mcp:get-status', () => ({
    enabled: true,
    running: true,
    host: '127.0.0.1',
    port: 12345,
    bridgeFile: '',
    mcpScriptPath: '',
  }));

  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    frame: false,
    show: true,
    backgroundColor: '#07080B',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadFile(indexHtml, { query: { window: 'editor' } });
  let galleryInfo = { hasGallery: false, cards: 0, imgs: [] };
  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(150);
    galleryInfo = await win.webContents.executeJavaScript(`(() => {
      const g = document.querySelector('[data-home-preview-gallery]');
      const imgs = g ? Array.from(g.querySelectorAll('img')).map(i => ({ complete: i.complete, nw: i.naturalWidth })) : [];
      const cards = g ? g.children.length : 0;
      return { hasGallery: Boolean(g), cards, imgs };
    })()`);
    if (galleryInfo.hasGallery && galleryInfo.cards === 3 && galleryInfo.imgs.length === 2 && galleryInfo.imgs.every((i) => i.complete && i.nw > 0)) {
      break;
    }
  }
  check('Studio Home renders Recent Captures visual gallery', galleryInfo.hasGallery && galleryInfo.cards === 3, JSON.stringify(galleryInfo));
  check('Screenshot thumbnails loaded real PNG pixels', galleryInfo.imgs.length === 2 && galleryInfo.imgs.every((i) => i.complete && i.nw > 0), JSON.stringify(galleryInfo.imgs));

  await win.webContents.executeJavaScript(`(() => {
    const btn = document.querySelector('[data-home-preview-gallery] [title="Quick Preview"]');
    if (!btn) throw new Error('Quick Preview button missing');
    btn.click();
  })()`);
  await sleep(300);
  const modalOpen = await win.webContents.executeJavaScript(`Boolean(document.querySelector('[data-studio-modal]'))`);
  check('Quick Peek Lightbox opens on Eye click', modalOpen);

  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await sleep(250);
  const modalClosed = await win.webContents.executeJavaScript(`!document.querySelector('[data-studio-modal]')`);
  check('Escape closes Quick Peek Lightbox cleanly', modalClosed);

  console.log(failures === 0 ? 'ALL STUDIO PREVIEW CHECKS PASSED' : `STUDIO PREVIEW CHECKS FAILED: ${failures}`);
  app.exit(failures === 0 ? 0 : 1);
});
