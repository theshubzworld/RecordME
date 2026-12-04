import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TelemetryRecorder } from './telemetry';
import { NativeWindowsRecorder, type NativeRecStartOptions } from './nativeRecorder';
import {
  buildNewProject,
  createProjectFolder,
  deleteProject,
  duplicateProject,
  getExportsRoot,
  getProjectsRoot,
  listProjects,
  loadProject,
  renameProjectOnDisk,
  saveProject,
  setProjectStorageOverrides,
} from './projects';
import {
  cancelExportSession,
  copyFileToWindowsClipboard,
  finishExportSession,
  remuxSeekableWebm,
  resolveFfmpegPath,
  runLocalWhisper,
  startFrameExportSession,
  writeExportFrame,
} from './ffmpeg';
import { formatCuesAsSrt, runGroqWhisper } from './groqWhisper';
import {
  captureFrozenDisplay,
  captureScreenshot,
  copyImageDataUrlToClipboard,
  createScreenshotFromClipboard,
  deleteScreenshot,
  duplicateScreenshot,
  exportScreenshotDataUrl,
  finalizeFrozenCrop,
  flattenLegacyScreenshotFolders,
  getScreenshotsRoot,
  importImageAsScreenshot,
  listScreenshots,
  loadScreenshot,
  renameScreenshotOnDisk,
  saveScreenshot,
  setScreenshotStorageOverride,
  type FrozenDisplayCapture,
} from './screenshots';
import {
  DEFAULT_APP_SETTINGS,
  loadAppSettings,
  saveAppSettings,
} from './settings';
import { WindowsNativeOcrEngine } from './ocr';
import { WindowsBoundsDetector } from './windowBounds';
import { checkForGitHubUpdate, isAllowedExternalReleaseUrl } from './updater';
import type {
  AppSettings,
  DetectedWindowRect,
  HotkeyStatus,
  RecodmeProject,
  RegionRect,
  ScreenshotProject,
} from '../shared/types';

const execFileAsync = promisify(execFile);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'recodme-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

// Keep Chromium console output clean on Windows (default DXGI capture avoids Electron 33 WGC 125% DPI letterbox bug)
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('log-level', '3');
}

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || !fs.existsSync(path.join(__dirname, '../dist/index.html')));
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';

let hudWindow: BrowserWindow | null = null;
let editorWindow: BrowserWindow | null = null;
let regionWindow: BrowserWindow | null = null;
let regionBackdropDataUrl: string | null = null;
let regionDetectedWindows: DetectedWindowRect[] = [];
let regionWindowShowNow: (() => void) | null = null;
let regionBorderWindow: BrowserWindow | null = null;
let sourceSelectorWindow: BrowserWindow | null = null;
let teleprompterWindow: BrowserWindow | null = null;
let countdownWindow: BrowserWindow | null = null;
let snipWindow: BrowserWindow | null = null;
let snipLoaded = false;
let shotToastWindow: BrowserWindow | null = null;
let activeFrozenCapture: FrozenDisplayCapture | null = null;
let snipMode: 'copy' | 'paint' | 'ocr' = 'copy';
let isCurrentlyRecording = false;
let isQuitting = false;
let appSettings: AppSettings = DEFAULT_APP_SETTINGS;
let hotkeyStatus: HotkeyStatus = {
  areaScreenshot: false,
  fullScreenshot: false,
  areaPaintScreenshot: false,
  areaOcr: false,
  areaRecord: false,
  instantRecord: false,
  toggleRecordHud: false,
  openStudio: false,
  printScreen: false,
};
let tray: Tray | null = null;
let activeProjectPath: string | null = null;
let activeScreenshotPath: string | null = null;
let regionSelectorPurpose: 'recording' | 'record-now' | 'screenshot' = 'recording';
let hudContentProtection = true;
const telemetry = new TelemetryRecorder();
const nativeRecorder = new NativeWindowsRecorder();
const ocrEngine = new WindowsNativeOcrEngine();
const windowBoundsDetector = new WindowsBoundsDetector();

function getIconPath(fileName = 'recodme.ico'): string {
  const devPath = path.join(__dirname, '../public/icons', fileName);
  if (fs.existsSync(devPath)) return devPath;
  return path.join(__dirname, '../dist/icons', fileName);
}

function getPreloadPath(): string {
  return path.join(__dirname, 'preload.cjs');
}

function loadWindowRoute(win: BrowserWindow, mode: string, extraQuery: Record<string, string> = {}) {
  const query = { window: mode, ...extraQuery };
  if (isDev) {
    const qs = new URLSearchParams(query).toString();
    win.loadURL(`${DEV_URL}/?${qs}`);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'), { query });
  }
}

function createHudWindow(showOnReady = true) {
  if (hudWindow && !hudWindow.isDestroyed()) {
    if (showOnReady) {
      hudWindow.setSkipTaskbar(false);
      if (hudWindow.isMinimized()) hudWindow.restore();
      hudWindow.show();
      hudWindow.focus();
      updateTrayMenu(isCurrentlyRecording);
    }
    return hudWindow;
  }

  const primary = screen.getPrimaryDisplay();
  const width = Math.min(1040, Math.max(760, primary.workArea.width - 24));
  const height = 124;
  const x = Math.round(primary.workArea.x + (primary.workArea.width - width) / 2);
  const y = Math.round(primary.workArea.y + primary.workArea.height - height - 12);

  hudWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: !showOnReady,
    hasShadow: false,
    backgroundColor: '#00000000',
    icon: getIconPath('recodme.ico'),
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  hudWindow.setAlwaysOnTop(true, 'screen-saver');
  hudWindow.setContentProtection(hudContentProtection);
  if (showOnReady) {
    hudWindow.once('ready-to-show', () => {
      if (!hudWindow || hudWindow.isDestroyed()) return;
      hudWindow.showInactive();
      // Re-apply after HWND becomes visible so Windows 11 WGC enforces WDA_EXCLUDEFROMCAPTURE reliably
      hudWindow.setContentProtection(hudContentProtection);
      hudWindow.moveTop();
      updateTrayMenu(isCurrentlyRecording);
    });
  }
  loadWindowRoute(hudWindow, 'hud');

  hudWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      hudWindow?.hide();
      updateTrayMenu(isCurrentlyRecording);
    }
  });

  hudWindow.on('closed', () => {
    hudWindow = null;
    updateTrayMenu(isCurrentlyRecording);
  });

  return hudWindow;
}

function createEditorWindow(projectPath?: string) {
  if (projectPath) {
    activeProjectPath = projectPath;
  }
  if (editorWindow && !editorWindow.isDestroyed()) {
    if (editorWindow.isMinimized()) editorWindow.restore();
    editorWindow.show();
    editorWindow.focus();
    if (projectPath) {
      editorWindow.webContents.send('project:opened', projectPath);
    }
    return editorWindow;
  }

  const work = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1520, Math.round(work.width * 0.92));
  const height = Math.min(940, Math.round(work.height * 0.9));

  editorWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + (work.height - height) / 2),
    minWidth: 1040,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#07080B',
    title: 'Recordme Studio',
    icon: getIconPath('recodme.ico'),
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  editorWindow.once('ready-to-show', () => {
    if (!editorWindow || editorWindow.isDestroyed()) return;
    editorWindow.show();
    editorWindow.setAlwaysOnTop(true);
    editorWindow.focus();
    editorWindow.moveTop();
    editorWindow.setAlwaysOnTop(false);
  });

  loadWindowRoute(editorWindow, 'editor');
  editorWindow.on('close', (e) => {
    if (!isQuitting && appSettings.minimizeToTrayOnClose) {
      e.preventDefault();
      editorWindow?.hide();
    }
  });
  editorWindow.on('closed', () => {
    editorWindow = null;
  });
  return editorWindow;
}

function openScreenshotInEditor(folderPath: string) {
  activeScreenshotPath = folderPath;
  if (editorWindow && !editorWindow.isDestroyed()) {
    if (editorWindow.isMinimized()) editorWindow.restore();
    editorWindow.show();
    editorWindow.focus();
    editorWindow.webContents.send('screenshot:opened', folderPath);
    return editorWindow;
  }
  const win = createEditorWindow();
  win.webContents.once('did-finish-load', () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('screenshot:opened', folderPath);
    }
  });
  return win;
}

async function hideRecodmeForCleanShot(hideEditor = true): Promise<{ hadEditor: boolean; hadHud: boolean }> {
  const hadEditor = Boolean(
    hideEditor && editorWindow && !editorWindow.isDestroyed() && editorWindow.isVisible() && !editorWindow.isMinimized()
  );
  const hadHud = Boolean(hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible());
  if (hadEditor) editorWindow?.minimize();
  if (hadHud) hudWindow?.hide();
  if (hadEditor || hadHud) {
    await new Promise((r) => setTimeout(r, 130));
  }
  return { hadEditor, hadHud };
}

function prewarmSnipWindow(): BrowserWindow {
  if (snipWindow && !snipWindow.isDestroyed()) return snipWindow;
  const primary = screen.getPrimaryDisplay();
  snipLoaded = false;
  snipWindow = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: primary.bounds.height,
    show: false,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  snipWindow.setAlwaysOnTop(true, 'screen-saver');
  snipWindow.webContents.once('did-finish-load', () => {
    snipLoaded = true;
  });
  loadWindowRoute(snipWindow, 'snip');
  snipWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      snipWindow?.hide();
    }
  });
  snipWindow.on('closed', () => {
    snipWindow = null;
    snipLoaded = false;
  });
  return snipWindow;
}

function showShotToast(payload: {
  mode?: 'screenshot' | 'ocr';
  folderPath?: string;
  name: string;
  width: number;
  height: number;
  thumbDataUrl: string;
  ocrText?: string;
  ocrMs?: number;
}) {
  if (shotToastWindow && !shotToastWindow.isDestroyed()) {
    shotToastWindow.close();
    shotToastWindow = null;
  }
  const work = screen.getPrimaryDisplay().workArea;
  const width = 368;
  const height = payload.mode === 'ocr' ? 236 : 212;
  const x = Math.round(work.x + work.width - width - 18);
  const y = Math.round(work.y + work.height - height - 18);

  shotToastWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: true, // showInactive() never steals focus on appear, yet lets user select OCR text if clicked!
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  shotToastWindow.setAlwaysOnTop(true, 'screen-saver');
  shotToastWindow.setContentProtection(true);
  shotToastWindow.webContents.once('did-finish-load', () => {
    if (!shotToastWindow || shotToastWindow.isDestroyed()) return;
    shotToastWindow.webContents.send('shot-toast:data', payload);
    shotToastWindow.showInactive();
  });
  loadWindowRoute(shotToastWindow, 'shot-toast');
  shotToastWindow.on('closed', () => {
    shotToastWindow = null;
  });
}

function formatAcceleratorLabel(acc: string): string {
  return acc
    .replace(/CommandOrControl/gi, 'Ctrl')
    .replace(/PrintScreen/gi, 'PrtSc');
}

function toggleRecordingHud() {
  if (isCurrentlyRecording && hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.webContents.send('recording:stop-from-tray');
    return;
  }
  if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
    hudWindow.hide();
    updateTrayMenu(isCurrentlyRecording);
  } else {
    createHudWindow(true);
  }
}

async function ensureHiddenHudReady(): Promise<BrowserWindow | null> {
  // Ensure hidden recorder engine exists without EVER showing the floating Recording Bar
  const existed = Boolean(hudWindow && !hudWindow.isDestroyed());
  const win = createHudWindow(false);
  if (!existed || win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      win.webContents.once('did-finish-load', () => setTimeout(done, 220));
      setTimeout(done, 2500);
    });
  }
  return win && !win.isDestroyed() ? win : null;
}

async function toggleInstantRecording() {
  if (isCurrentlyRecording && hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.webContents.send('recording:stop-from-tray');
    return;
  }
  const win = await ensureHiddenHudReady();
  if (win && !win.isDestroyed()) {
    win.webContents.send('recording:instant-start');
  }
}

async function triggerAreaRecordingResizer(displayId?: number, minimizeEditor = false) {
  if (isCurrentlyRecording && hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.webContents.send('recording:stop-from-tray');
    return;
  }
  if (regionWindow && !regionWindow.isDestroyed() && regionSelectorPurpose === 'record-now') {
    regionWindow.close();
    regionWindow = null;
    return;
  }
  if (minimizeEditor && editorWindow && !editorWindow.isDestroyed() && editorWindow.isVisible()) {
    editorWindow.minimize();
    await new Promise((r) => setTimeout(r, 120));
  }
  regionSelectorPurpose = 'record-now';
  await openRegionSelectorWindow(displayId, true);
}

function openSettingsInEditor() {
  const win = createEditorWindow();
  const send = () => {
    if (win && !win.isDestroyed()) win.webContents.send('settings:open');
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

function applyLoginItemSetting(enabled: boolean) {
  try {
    if (app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: enabled, args: ['--tray'] });
    }
  } catch {
    // ignore in unpackaged dev mode
  }
}

function applyGlobalHotkeys(): HotkeyStatus {
  globalShortcut.unregisterAll();
  const tryReg = (acc: string, cb: () => void): boolean => {
    const clean = (acc || '').trim();
    if (!clean) return false;
    try {
      return globalShortcut.register(clean, cb);
    } catch {
      return false;
    }
  };

  const h = appSettings.hotkeys;
  const status: HotkeyStatus = {
    areaScreenshot: tryReg(h.areaScreenshot, () => triggerAreaScreenshot(undefined, false, 'copy')),
    fullScreenshot: tryReg(h.fullScreenshot, () => triggerFullScreenScreenshot(undefined, false)),
    areaPaintScreenshot: tryReg(h.areaPaintScreenshot, () => triggerAreaScreenshot(undefined, false, 'paint')),
    areaOcr: tryReg(h.areaOcr, () => triggerAreaScreenshot(undefined, false, 'ocr')),
    areaRecord: tryReg(h.areaRecord, () => {
      void triggerAreaRecordingResizer(undefined, false);
    }),
    instantRecord: tryReg(h.instantRecord, () => {
      void toggleInstantRecording();
    }),
    toggleRecordHud: tryReg(h.toggleRecordHud, () => toggleRecordingHud()),
    openStudio: tryReg(h.openStudio, () => createEditorWindow()),
    printScreen: false,
  };

  if (appSettings.usePrintScreenKey) {
    status.printScreen = tryReg('PrintScreen', () => triggerAreaScreenshot(undefined, false, 'copy'));
    tryReg('CommandOrControl+PrintScreen', () => triggerFullScreenScreenshot(undefined, false));
    tryReg('Shift+PrintScreen', () => triggerAreaScreenshot(undefined, false, 'paint'));
  }

  hotkeyStatus = status;
  updateTrayMenu(isCurrentlyRecording);
  return status;
}

async function triggerAreaScreenshot(
  displayId?: number,
  hideEditor = false,
  mode: 'copy' | 'paint' | 'ocr' = 'copy'
) {
  try {
    snipMode = mode;
    if (shotToastWindow && !shotToastWindow.isDestroyed()) {
      shotToastWindow.close();
      shotToastWindow = null;
    }
    if (hideEditor) {
      await hideRecodmeForCleanShot(true);
    }
    // 1. Freeze the display into RAM + enumerate visible Win32 window bounds in parallel (zero extra latency!)
    const displays = screen.getAllDisplays();
    const hintDisp =
      (displayId !== undefined ? displays.find((d) => d.id === displayId) : undefined) ||
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) ||
      screen.getPrimaryDisplay();
    const [frozen, detectedWindows] = await Promise.all([
      captureFrozenDisplay(displayId),
      windowBoundsDetector.getVisibleWindowsForDisplay(hintDisp),
    ]);
    activeFrozenCapture = frozen;

    // 2. Reuse pre-warmed Snip Overlay window (<30ms!)
    const win = prewarmSnipWindow();
    if (!snipLoaded) {
      await new Promise<void>((resolve) => {
        win.webContents.once('did-finish-load', () => resolve());
      });
    }
    win.setBounds(frozen.display.bounds);
    win.webContents.send('snip:start', {
      previewDataUrl: frozen.previewDataUrl,
      physWidth: frozen.physWidth,
      physHeight: frozen.physHeight,
      scaleFactor: frozen.display.scaleFactor || 1,
      mode,
      windows: detectedWindows,
    });
  } catch (err) {
    console.error('[Recodme] ShareX-style area capture failed:', err);
  }
}

async function triggerFullScreenScreenshot(displayId?: number, hideEditor = false) {
  try {
    if (hideEditor) {
      await hideRecodmeForCleanShot(true);
    }
    const frozen = await captureFrozenDisplay(displayId);
    const { shot, thumbDataUrl } = finalizeFrozenCrop(frozen, { nx: 0, ny: 0, nw: 1, nh: 1 });
    activeScreenshotPath = shot.folderPath;
    showShotToast({
      folderPath: shot.folderPath,
      name: shot.name,
      width: shot.width,
      height: shot.height,
      thumbDataUrl,
    });
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.webContents.send('screenshot:library-updated');
    }
  } catch (err) {
    console.error('[Recodme] Full screen screenshot failed:', err);
  }
}

function createRegionSelectorWindow(displayId?: number, autoRecord = false, backdropDataUrl: string | null = null) {
  if (regionWindow && !regionWindow.isDestroyed()) {
    regionWindow.close();
  }
  const displays = screen.getAllDisplays();
  const target =
    (displayId !== undefined ? displays.find((d) => d.id === displayId) : undefined) ||
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) ||
    screen.getPrimaryDisplay();

  // Freeze-frame mode: the screen is pre-captured and painted as an opaque backdrop, so the selection
  // looks identical over YouTube / hardware-overlay video / fullscreen apps (no reliance on window transparency).
  const frozen = Boolean(backdropDataUrl);
  regionBackdropDataUrl = backdropDataUrl;

  const win = new BrowserWindow({
    x: target.bounds.x,
    y: target.bounds.y,
    width: target.bounds.width,
    height: target.bounds.height,
    show: false,
    frame: false,
    transparent: !frozen,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    backgroundColor: frozen ? '#000000' : '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  regionWindow = win;

  // Critical on Windows: BrowserWindow constructor clamps opaque frameless windows to workArea (missing the taskbar!).
  // Calling setBounds(target.bounds) immediately and on show forces exact 1:1 full-display bounds over the taskbar.
  win.setBounds(target.bounds);
  win.setAlwaysOnTop(true, 'screen-saver');
  let shown = false;
  const showNow = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.setBounds(target.bounds);
    win.show();
    win.setBounds(target.bounds);
    win.focus();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.moveTop();
  };
  regionWindowShowNow = showNow;
  win.once('ready-to-show', () => {
    // Frozen mode waits for the renderer to finish decoding the backdrop (avoids a black flash); 1.5s safety net
    if (frozen) setTimeout(showNow, 1500);
    else showNow();
  });
  loadWindowRoute(win, 'region', {
    displayId: String(target.id),
    scale: String(target.scaleFactor),
    autoRecord: autoRecord ? '1' : '0',
    frozen: frozen ? '1' : '0',
  });
  win.on('closed', () => {
    if (regionWindow === win) {
      regionWindow = null;
      regionBackdropDataUrl = null;
      regionDetectedWindows = [];
      regionWindowShowNow = null;
      regionSelectorPurpose = 'recording';
    }
  });
}

let regionOpening = false;
async function openRegionSelectorWindow(displayId?: number, autoRecord = false) {
  if (regionOpening) return;
  regionOpening = true;
  try {
    const displays = screen.getAllDisplays();
    const hintDisp =
      (displayId !== undefined ? displays.find((d) => d.id === displayId) : undefined) ||
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) ||
      screen.getPrimaryDisplay();

    let backdrop: string | null = null;
    let targetId = displayId;
    const [frozenRes, detectedWins] = await Promise.all([
      captureFrozenDisplay(displayId).catch((err) => {
        console.error('[Recordme] Region backdrop capture failed, using transparent overlay:', err);
        return null;
      }),
      windowBoundsDetector.getVisibleWindowsForDisplay(hintDisp),
    ]);
    if (frozenRes) {
      backdrop = frozenRes.previewDataUrl;
      targetId = frozenRes.display.id;
    }
    regionDetectedWindows = detectedWins;
    createRegionSelectorWindow(targetId, autoRecord, backdrop);
  } finally {
    regionOpening = false;
  }
}

function createSourceSelectorWindow(tab: 'screen' | 'window' = 'screen') {
  if (sourceSelectorWindow && !sourceSelectorWindow.isDestroyed()) {
    sourceSelectorWindow.close();
  }
  const work = screen.getPrimaryDisplay().workArea;
  const width = 740;
  const height = 520;
  sourceSelectorWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + (work.height - height) / 2),
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    icon: getIconPath('recodme.ico'),
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  sourceSelectorWindow.setAlwaysOnTop(true, 'screen-saver');
  sourceSelectorWindow.once('ready-to-show', () => {
    if (!sourceSelectorWindow || sourceSelectorWindow.isDestroyed()) return;
    sourceSelectorWindow.show();
    sourceSelectorWindow.focus();
  });
  loadWindowRoute(sourceSelectorWindow, 'source-selector', { tab });
  sourceSelectorWindow.on('closed', () => {
    sourceSelectorWindow = null;
  });
}

function showRegionRecordingBorder(region: RegionRect | null) {
  if (regionBorderWindow && !regionBorderWindow.isDestroyed()) {
    regionBorderWindow.close();
    regionBorderWindow = null;
  }
  if (!region) return;

  const displays = screen.getAllDisplays();
  const disp = displays.find((d) => d.id === region.displayId) || screen.getPrimaryDisplay();
  const pad = 4;
  const x = Math.max(disp.bounds.x, Math.round(disp.bounds.x + region.x - pad));
  const y = Math.max(disp.bounds.y, Math.round(disp.bounds.y + region.y - pad));
  const maxW = disp.bounds.x + disp.bounds.width - x;
  const maxH = disp.bounds.y + disp.bounds.height - y;
  const w = Math.max(40, Math.min(maxW, Math.round(region.width + pad * 2)));
  const h = Math.max(40, Math.min(maxH, Math.round(region.height + pad * 2)));

  regionBorderWindow = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  regionBorderWindow.setIgnoreMouseEvents(true);
  regionBorderWindow.setAlwaysOnTop(true, 'screen-saver');
  const html = `<!doctype html><html><body style="margin:0;width:100vw;height:100vh;box-sizing:border-box;border:3px dashed #F5C518;border-radius:8px;background:transparent;box-shadow:inset 0 0 0 1px rgba(0,0,0,0.45);"></body></html>`;
  regionBorderWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  regionBorderWindow.once('ready-to-show', () => {
    if (!regionBorderWindow || regionBorderWindow.isDestroyed()) return;
    regionBorderWindow.showInactive();
    regionBorderWindow.setContentProtection(true); // Never appears inside recorded video!
  });
  regionBorderWindow.on('closed', () => {
    regionBorderWindow = null;
  });
}

function toggleTeleprompterWindow() {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
    teleprompterWindow.close();
    teleprompterWindow = null;
    return false;
  }
  const work = screen.getPrimaryDisplay().workArea;
  const width = 460;
  const height = 220;
  teleprompterWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + 18),
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  teleprompterWindow.setAlwaysOnTop(true, 'screen-saver');
  teleprompterWindow.setContentProtection(true); // Always hidden from screen capture!
  loadWindowRoute(teleprompterWindow, 'teleprompter');
  teleprompterWindow.on('closed', () => {
    teleprompterWindow = null;
  });
  return true;
}

async function runCountdownOverlay(seconds: number): Promise<boolean> {
  if (seconds <= 0) return true;
  const work = screen.getPrimaryDisplay().workArea;
  const size = 240;
  countdownWindow = new BrowserWindow({
    width: size,
    height: size,
    x: Math.round(work.x + (work.width - size) / 2),
    y: Math.round(work.y + (work.height - size) / 2),
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  countdownWindow.setIgnoreMouseEvents(true);
  countdownWindow.setAlwaysOnTop(true, 'screen-saver');
  countdownWindow.setContentProtection(true);
  loadWindowRoute(countdownWindow, 'countdown');

  await new Promise<void>((resolve) => {
    countdownWindow?.webContents.once('did-finish-load', () => resolve());
  });

  for (let n = seconds; n >= 1; n--) {
    if (!countdownWindow || countdownWindow.isDestroyed()) return false;
    countdownWindow.webContents.send('countdown:tick', n);
    await new Promise((r) => setTimeout(r, 920));
  }

  if (countdownWindow && !countdownWindow.isDestroyed()) {
    countdownWindow.close();
  }
  countdownWindow = null;
  return true;
}

function setupTray() {
  const iconImg = nativeImage.createFromPath(getIconPath('recodme-32.png'));
  tray = new Tray(iconImg);
  tray.setToolTip('Recordme — Click for Area Screenshot • Right-click for Menu');
  updateTrayMenu(false);
  tray.on('click', () => {
    if (isCurrentlyRecording) {
      void toggleInstantRecording();
      return;
    }
    if (appSettings.trayClickAction === 'area-record') {
      void triggerAreaRecordingResizer(undefined, false);
    } else if (appSettings.trayClickAction === 'instant-record') {
      void toggleInstantRecording();
    } else if (appSettings.trayClickAction === 'toggle-hud') {
      toggleRecordingHud();
    } else if (appSettings.trayClickAction === 'open-studio') {
      createEditorWindow();
    } else {
      triggerAreaScreenshot(undefined, false, 'copy');
    }
  });
}

function updateTrayMenu(isRecording: boolean) {
  if (!tray) return;
  const h = appSettings.hotkeys;
  const hudVisible = Boolean(hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible());
  tray.setToolTip(
    isRecording
      ? `● Recordme — Recording… (${formatAcceleratorLabel(h.instantRecord)} or click tray to Stop)`
      : 'Recordme — Click for Area Screenshot • Right-click for Menu'
  );
  const menu = Menu.buildFromTemplate([
    { label: isRecording ? '● Recordme — Recording Active' : 'Recordme — Background Capture Active', enabled: false },
    { type: 'separator' as const },
    ...(isRecording
      ? [
          {
            label: `Stop Recording (${formatAcceleratorLabel(h.areaRecord)} / ${formatAcceleratorLabel(h.instantRecord)})`,
            click: () => hudWindow?.webContents.send('recording:stop-from-tray'),
          },
        ]
      : [
          {
            label: `Record Selected Area — Resizer (${formatAcceleratorLabel(h.areaRecord)})`,
            click: () => {
              void triggerAreaRecordingResizer(undefined, false);
            },
          },
          {
            label: `Instant Record Screen — No Bar (${formatAcceleratorLabel(h.instantRecord)})`,
            click: () => {
              void toggleInstantRecording();
            },
          },
          {
            label: `${hudVisible ? 'Hide' : 'Show'} Recording Bar (${formatAcceleratorLabel(h.toggleRecordHud)})`,
            click: () => toggleRecordingHud(),
          },
          { type: 'separator' as const },
          {
            label: `Area Screenshot (${formatAcceleratorLabel(h.areaScreenshot)}${hotkeyStatus.printScreen ? ' / PrtSc' : ''})`,
            click: () => triggerAreaScreenshot(undefined, false, 'copy'),
          },
          {
            label: `Extract Text / OCR (${formatAcceleratorLabel(h.areaOcr)})`,
            click: () => triggerAreaScreenshot(undefined, false, 'ocr'),
          },
          {
            label: `Area → Paint Studio (${formatAcceleratorLabel(h.areaPaintScreenshot)})`,
            click: () => triggerAreaScreenshot(undefined, false, 'paint'),
          },
          {
            label: `Full Screen Screenshot (${formatAcceleratorLabel(h.fullScreenshot)})`,
            click: () => triggerFullScreenScreenshot(undefined, false),
          },
          { type: 'separator' as const },
          {
            label: `Open Studio & Library (${formatAcceleratorLabel(h.openStudio)})`,
            click: () => createEditorWindow(),
          },
        ]),
    { label: 'Toggle Teleprompter', click: () => toggleTeleprompterWindow() },
    { type: 'separator' as const },
    {
      label: 'Hotkeys & Tray Settings…',
      click: () => openSettingsInEditor(),
    },
    {
      label: 'Start with Windows',
      type: 'checkbox' as const,
      checked: appSettings.launchAtLogin,
      click: (item) => {
        appSettings = saveAppSettings({ ...appSettings, launchAtLogin: item.checked });
        applyLoginItemSetting(appSettings.launchAtLogin);
        updateTrayMenu(isCurrentlyRecording);
      },
    },
    { type: 'separator' as const },
    {
      label: 'Quit Recordme',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

// Track open recodme-media file streams so we can close OS file handles immediately before deleting an open project on Windows
const activeMediaStreams = new Map<fs.ReadStream, string>();

function trackMediaStream(stream: fs.ReadStream, filePath: string): fs.ReadStream {
  const resolved = path.resolve(filePath);
  activeMediaStreams.set(stream, resolved);
  const cleanup = () => activeMediaStreams.delete(stream);
  stream.once('close', cleanup);
  stream.once('end', cleanup);
  stream.once('error', cleanup);
  return stream;
}

function releaseMediaStreamsUnder(folderPath: string) {
  const target = path.resolve(folderPath);
  for (const [stream, file] of activeMediaStreams.entries()) {
    if (file === target || file.startsWith(target + path.sep)) {
      try {
        stream.destroy();
      } catch {
        // ignore stream close errors
      }
      activeMediaStreams.delete(stream);
    }
  }
}

function registerMediaProtocol() {
  protocol.handle('recodme-media', (request) => {
    const url = new URL(request.url);
    const filePath = url.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      return new Response('Not found', { status: 404 });
    }
    const stat = fs.statSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      ext === '.mp4'
        ? 'video/mp4'
        : ext === '.webm'
          ? 'video/webm'
          : ext === '.mp3'
            ? 'audio/mpeg'
            : ext === '.wav'
              ? 'audio/wav'
              : ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : 'application/octet-stream';

    const range = request.headers.get('range');
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = match ? parseInt(match[1], 10) : 0;
      const end = match && match[2] ? parseInt(match[2], 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      const stream = trackMediaStream(fs.createReadStream(filePath, { start, end }), filePath);
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Type': mime,
        },
      });
    }

    const stream = trackMediaStream(fs.createReadStream(filePath), filePath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Length': String(stat.size),
        'Accept-Ranges': 'bytes',
        'Content-Type': mime,
      },
    });
  });
}

function registerIpc() {
  ipcMain.on('hud:move-by', (_e, dx: number, dy: number) => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const b = hudWindow.getBounds();
    const nx = Math.round(b.x + dx);
    const ny = Math.round(b.y + dy);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    hudWindow.setBounds({ x: nx, y: ny, width: b.width, height: b.height });
  });

  ipcMain.handle('hud:set-content-protection', (_e, enabled: boolean) => {
    hudContentProtection = Boolean(enabled);
    hudWindow?.setContentProtection(hudContentProtection);
    return hudContentProtection;
  });

  ipcMain.on('hud:close', () => {
    // Always hide the floating recorder HUD cleanly back to System Tray (never quits the background daemon!)
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudWindow.hide();
      updateTrayMenu(isCurrentlyRecording);
    }
  });

  ipcMain.on('hud:minimize', () => hudWindow?.minimize());

  ipcMain.handle('window:open-editor', (_e, projectFolderPath?: string) => {
    createEditorWindow(projectFolderPath);
    return true;
  });

  ipcMain.handle('window:show-hud', () => {
    createHudWindow(true);
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.minimize();
    }
    return true;
  });

  ipcMain.handle('recording:toggle-instant', async () => {
    await toggleInstantRecording();
    return true;
  });

  ipcMain.handle('recording:start-area-resizer', async (_e, displayId?: number) => {
    await triggerAreaRecordingResizer(displayId, true);
    return true;
  });

  ipcMain.handle('window:open-region-selector', async (_e, displayId?: number) => {
    regionSelectorPurpose = 'recording';
    await openRegionSelectorWindow(displayId, false);
    return true;
  });

  ipcMain.handle('region:get-backdrop', () => regionBackdropDataUrl);
  ipcMain.handle('region:get-windows', () => regionDetectedWindows);
  ipcMain.on('region:ready', () => regionWindowShowNow?.());

  ipcMain.handle('window:open-source-selector', (_e, tab: 'screen' | 'window' = 'screen') => {
    createSourceSelectorWindow(tab);
    return true;
  });

  ipcMain.on('source:submit', (_e, source) => {
    if (sourceSelectorWindow && !sourceSelectorWindow.isDestroyed()) {
      sourceSelectorWindow.close();
    }
    hudWindow?.webContents.send('source:selected', source);
  });

  ipcMain.on('region:submit', async (_e, region: RegionRect | null) => {
    const purpose = regionSelectorPurpose;
    regionSelectorPurpose = 'recording';
    if (regionWindow && !regionWindow.isDestroyed()) {
      regionWindow.close();
    }
    if (purpose === 'screenshot') {
      if (!region) {
        if (editorWindow && !editorWindow.isDestroyed()) {
          if (editorWindow.isMinimized()) editorWindow.restore();
          editorWindow.show();
        }
        return;
      }
      // Wait for transparent selector window to fully disappear from DWM before capturing
      await new Promise((r) => setTimeout(r, 150));
      try {
        const shot = await captureScreenshot({ mode: 'region', region, hideCursor: true });
        openScreenshotInEditor(shot.folderPath);
      } catch (err) {
        console.error('[Recodme] Area screenshot failed:', err);
        createEditorWindow();
      }
      return;
    }
    if (purpose === 'record-now') {
      if (!region) return;
      // Wait for transparent resizer overlay to completely disappear from DWM before frame 1 is grabbed
      await new Promise((r) => setTimeout(r, 160));
      const win = await ensureHiddenHudReady();
      if (win && !win.isDestroyed()) {
        win.webContents.send('recording:instant-start', { region });
      }
      return;
    }
    hudWindow?.webContents.send('region:selected', region);
  });

  ipcMain.handle('window:toggle-teleprompter', () => toggleTeleprompterWindow());
  ipcMain.handle('window:run-countdown', (_e, seconds: number) => runCountdownOverlay(seconds));

  ipcMain.on('editor:window-action', (_e, action: 'minimize' | 'maximize' | 'close') => {
    if (!editorWindow || editorWindow.isDestroyed()) return;
    if (action === 'minimize') editorWindow.minimize();
    else if (action === 'maximize') {
      if (editorWindow.isMaximized()) editorWindow.unmaximize();
      else editorWindow.maximize();
    } else if (action === 'close') {
      if (appSettings.minimizeToTrayOnClose) {
        // Hide silently to System Tray — zero floating HUD clutter, hotkeys stay active!
        editorWindow.hide();
      } else {
        isQuitting = true;
        app.quit();
      }
    }
  });

  ipcMain.on('tray:set-recording', (_e, isRecording: boolean) => {
    isCurrentlyRecording = Boolean(isRecording);
    updateTrayMenu(isCurrentlyRecording);
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudWindow.setContentProtection(hudContentProtection);
    }
    if (isRecording && editorWindow && !editorWindow.isDestroyed() && editorWindow.isVisible()) {
      editorWindow.minimize();
    }
    if (!isRecording) {
      showRegionRecordingBorder(null);
    }
  });

  ipcMain.on('region:set-recording-border', (_e, region: RegionRect | null) => {
    showRegionRecordingBorder(region);
  });

  ipcMain.handle('capture:get-displays', () => {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: d.label || `Display ${i + 1}`,
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
      primary: d.id === primaryId,
    }));
  });

  ipcMain.handle('capture:get-sources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 480, height: 270 },
      fetchWindowIcons: false,
    });
    const displays = screen.getAllDisplays();
    const ignoredTitles = new Set([
      'QA OSD',
      'Program Manager',
      'NVIDIA GeForce Overlay',
      'Default IME',
      'MSCTFIME UI',
      'Windows Input Experience',
      'Settings',
    ]);
    return sources
      .filter((s) => {
        if (!s.name || !s.name.trim()) return false;
        if (s.name.startsWith('Recordme') || s.name.startsWith('Recodme')) return false;
        if (ignoredTitles.has(s.name.trim())) return false;
        const sz = s.thumbnail.getSize();
        if (sz.width < 16 || sz.height < 16) return false;
        return true;
      })
      .map((s) => {
        const isScreen = s.id.startsWith('screen:');
        const disp = displays.find((d) => String(d.id) === s.display_id);
        return {
          id: s.id,
          name: s.name,
          type: isScreen ? 'screen' : 'window',
          thumbnailDataUrl: s.thumbnail.toDataURL(),
          displayId: s.display_id,
          bounds: disp?.bounds,
        };
      });
  });

  ipcMain.handle('telemetry:start', (_e, bounds) => {
    telemetry.start(bounds);
    return true;
  });
  ipcMain.handle('telemetry:pause', () => {
    telemetry.pause();
    return true;
  });
  ipcMain.handle('telemetry:resume', () => {
    telemetry.resume();
    return true;
  });
  ipcMain.handle('telemetry:stop', () => telemetry.stop());

  ipcMain.handle('native-rec:start', (_e, opts: NativeRecStartOptions) => nativeRecorder.start(opts));
  ipcMain.handle('native-rec:pause', () => nativeRecorder.pause());
  ipcMain.handle('native-rec:resume', () => nativeRecorder.resume());
  ipcMain.handle('native-rec:stop-to-project', async (_e, payload) => {
    const { id, folderPath, title } = createProjectFolder(payload.name);
    const rawVideoFile = path.join(folderPath, 'screen-video-only.mp4');
    const screenFile = path.join(folderPath, 'screen.mp4');
    const stopRes = await nativeRecorder.stop(rawVideoFile);
    if (!stopRes.ok || !fs.existsSync(rawVideoFile)) {
      throw new Error(stopRes.error || 'Native cursor-free recording failed to finalize');
    }

    // If system audio loopback was captured in parallel, mux it cleanly into screen.mp4 with exact A/V sync offset
    const audioOffsetMs =
      typeof payload.audioOffsetMs === 'number' && Number.isFinite(payload.audioOffsetMs)
        ? Math.max(0, Math.min(3000, Math.round(payload.audioOffsetMs)))
        : 0;

    if (payload.systemAudioBuffer && payload.systemAudioBuffer.byteLength > 64) {
      const sysWebm = path.join(folderPath, 'system.webm');
      fs.writeFileSync(sysWebm, Buffer.from(payload.systemAudioBuffer));
      const offsetArgs = audioOffsetMs > 25 ? ['-itsoffset', (audioOffsetMs / 1000).toFixed(3)] : [];
      const muxArgs = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-fflags', '+genpts',
        '-i', rawVideoFile,
        ...offsetArgs,
        '-i', sysWebm,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-af', 'aresample=async=1:first_pts=0',
        '-movflags', '+faststart',
        screenFile,
      ];
      try {
        await execFileAsync(resolveFfmpegPath(), muxArgs);
        fs.rmSync(rawVideoFile, { force: true });
        fs.rmSync(sysWebm, { force: true });
      } catch (muxErr) {
        console.error('[Recordme] Primary system-audio mux failed, retrying leniently:', muxErr);
        try {
          await execFileAsync(resolveFfmpegPath(), [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-err_detect', 'ignore_err',
            '-i', rawVideoFile,
            ...offsetArgs,
            '-i', sysWebm,
            '-map', '0:v:0',
            '-map', '1:a:0',
            '-c:v', 'copy',
            '-c:a', 'aac',
            '-b:a', '160k',
            '-movflags', '+faststart',
            screenFile,
          ]);
          fs.rmSync(rawVideoFile, { force: true });
          fs.rmSync(sysWebm, { force: true });
        } catch (retryErr) {
          console.error('[Recordme] System-audio mux fallback failed:', retryErr);
          fs.renameSync(rawVideoFile, screenFile);
          fs.rmSync(sysWebm, { force: true });
        }
      }
    } else {
      fs.renameSync(rawVideoFile, screenFile);
    }

    let micFile: string | null = null;
    if (payload.micBuffer && payload.micBuffer.byteLength > 64) {
      micFile = path.join(folderPath, 'mic.webm');
      fs.writeFileSync(micFile, Buffer.from(payload.micBuffer));
      if (audioOffsetMs > 25) {
        const syncedMic = path.join(folderPath, 'mic-sync.webm');
        try {
          await execFileAsync(resolveFfmpegPath(), [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-i', micFile,
            '-af', `adelay=${audioOffsetMs}:all=1`,
            '-c:a', 'libopus',
            '-b:a', '128k',
            syncedMic,
          ]);
          fs.rmSync(micFile, { force: true });
          fs.renameSync(syncedMic, micFile);
        } catch {
          await remuxSeekableWebm(micFile);
        }
      } else {
        await remuxSeekableWebm(micFile);
      }
    }

    let webcamFile: string | null = null;
    if (payload.webcamBuffer) {
      webcamFile = path.join(folderPath, 'webcam.webm');
      fs.writeFileSync(webcamFile, Buffer.from(payload.webcamBuffer));
      await remuxSeekableWebm(webcamFile);
    }

    fs.writeFileSync(
      path.join(folderPath, 'telemetry.json'),
      JSON.stringify(payload.telemetry, null, 2),
      'utf-8'
    );

    const project = buildNewProject({
      id,
      name: title,
      folderPath,
      screenFile,
      micFile,
      webcamFile,
      durationMs: payload.durationMs,
      width: payload.width,
      height: payload.height,
      telemetry: payload.telemetry,
      embeddedOsCursor: false,
    });
    saveProject(project);
    activeProjectPath = folderPath;
    return project;
  });

  ipcMain.handle('project:create-from-recording', async (_e, payload) => {
    const { id, folderPath, title } = createProjectFolder(payload.name);
    const screenFile = path.join(folderPath, 'screen.webm');
    fs.writeFileSync(screenFile, Buffer.from(payload.screenBuffer));
    await remuxSeekableWebm(screenFile);

    let micFile: string | null = null;
    if (payload.micBuffer) {
      micFile = path.join(folderPath, 'mic.webm');
      fs.writeFileSync(micFile, Buffer.from(payload.micBuffer));
      await remuxSeekableWebm(micFile);
    }

    let webcamFile: string | null = null;
    if (payload.webcamBuffer) {
      webcamFile = path.join(folderPath, 'webcam.webm');
      fs.writeFileSync(webcamFile, Buffer.from(payload.webcamBuffer));
      await remuxSeekableWebm(webcamFile);
    }

    fs.writeFileSync(
      path.join(folderPath, 'telemetry.json'),
      JSON.stringify(payload.telemetry, null, 2),
      'utf-8'
    );

    const project = buildNewProject({
      id,
      name: title,
      folderPath,
      screenFile,
      micFile,
      webcamFile,
      durationMs: payload.durationMs,
      width: payload.width,
      height: payload.height,
      telemetry: payload.telemetry,
      embeddedOsCursor: Boolean(payload.embeddedOsCursor),
    });
    saveProject(project);
    activeProjectPath = folderPath;
    return project;
  });

  ipcMain.handle('project:import-video', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Import Video into Recordme Studio',
      filters: [{ name: 'Videos', extensions: ['mp4', 'webm', 'mov', 'mkv'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const srcPath = res.filePaths[0];
    const baseName = path.basename(srcPath, path.extname(srcPath));
    const { id, folderPath, title } = createProjectFolder(baseName);
    const destFile = path.join(folderPath, `source${path.extname(srcPath)}`);
    fs.copyFileSync(srcPath, destFile);
    const project = buildNewProject({
      id,
      name: title,
      folderPath,
      screenFile: destFile,
      micFile: null,
      webcamFile: null,
      durationMs: 10000,
      width: 1920,
      height: 1080,
      telemetry: { version: 1, width: 1920, height: 1080, fps: 60, durationMs: 10000, cursor: [], clicks: [], keys: [] },
    });
    saveProject(project);
    activeProjectPath = folderPath;
    return project;
  });

  ipcMain.handle('project:list', () => listProjects());
  ipcMain.handle('project:load', (_e, folderPath: string) => {
    activeProjectPath = folderPath;
    return loadProject(folderPath);
  });
  ipcMain.handle('project:save', (_e, project: RecodmeProject) => {
    // Guard: never resurrect a folder that was intentionally deleted!
    if (!project?.folderPath || !fs.existsSync(project.folderPath)) {
      return project;
    }
    return saveProject(project);
  });
  ipcMain.handle('project:delete', async (_e, folderPath: string) => {
    releaseMediaStreamsUnder(folderPath);
    const ok = await deleteProject(folderPath);
    if (ok && activeProjectPath === folderPath) {
      activeProjectPath = null;
    }
    return ok;
  });
  ipcMain.handle('project:rename', (_e, folderPath: string, newName: string) =>
    renameProjectOnDisk(folderPath, newName)
  );
  ipcMain.handle('project:duplicate', (_e, folderPath: string) => {
    const cloned = duplicateProject(folderPath);
    if (cloned) activeProjectPath = cloned.folderPath;
    return cloned;
  });
  ipcMain.handle('project:open-root-folder', () => {
    shell.openPath(getProjectsRoot());
    return true;
  });
  ipcMain.handle('project:get-active-path', () => activeProjectPath);
  ipcMain.handle('export:save-snapshot-png', async (_e, dataUrl: string, baseName: string) => {
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const safe = (baseName || 'recodme-frame').replace(/[^a-zA-Z0-9-_ ]/g, '').trim() || 'recodme-frame';
    const outPath = path.join(getExportsRoot(), `${safe}-frame-${Date.now()}.png`);
    fs.writeFileSync(outPath, Buffer.from(base64, 'base64'));
    await copyFileToWindowsClipboard(outPath);
    return outPath;
  });

  ipcMain.handle('dialog:pick-audio', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Choose Audio / Music Track',
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return { path: res.filePaths[0], name: path.basename(res.filePaths[0]) };
  });

  ipcMain.handle('dialog:pick-webcam-video', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Choose Webcam / Facecam Video Overlay',
      filters: [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return { path: res.filePaths[0], name: path.basename(res.filePaths[0]) };
  });

  ipcMain.handle('dialog:pick-whisper-exe', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select whisper-cli.exe',
      filters: [{ name: 'Executable', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('dialog:pick-whisper-model', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select Whisper GGML Model (.bin)',
      filters: [{ name: 'Whisper Model', extensions: ['bin'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('ai:run-whisper', (_e, payload) =>
    runLocalWhisper(payload.audioPath, payload.whisperExePath, payload.modelPath)
  );

  ipcMain.handle('ai:run-groq-whisper', async (_e, payload) => {
    const keyToUse = (payload.apiKey || appSettings.groqApiKey || '').trim();
    if (payload.apiKey && payload.apiKey.trim() && payload.apiKey.trim() !== appSettings.groqApiKey) {
      appSettings = saveAppSettings({
        ...appSettings,
        groqApiKey: payload.apiKey.trim(),
        groqWhisperModel: payload.model || appSettings.groqWhisperModel || 'whisper-large-v3-turbo',
      });
    }
    return runGroqWhisper(payload, keyToUse);
  });

  ipcMain.handle('captions:export-srt', async (_e, payload: { baseName: string; cues: import('../shared/types').CaptionCue[] }) => {
    const srtText = formatCuesAsSrt(payload.cues || []);
    if (!srtText.trim()) return null;
    const safe = (payload.baseName || 'subtitles').replace(/[<>:"/\\|?*]/g, '-');
    const res = await dialog.showSaveDialog({
      title: 'Export Subtitles / Lyrics (.srt)',
      defaultPath: path.join(getExportsRoot(), `${safe}.srt`),
      filters: [{ name: 'SubRip Subtitles', extensions: ['srt'] }],
    });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, srtText, 'utf-8');
    return res.filePath;
  });

  ipcMain.handle('export:get-dir', () => getExportsRoot());
  ipcMain.handle('export:start', (_e, opts) => {
    const exportsDir = getExportsRoot();
    const outputPath = path.join(exportsDir, opts.fileName);
    const { sessionId } = startFrameExportSession({
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      format: opts.format,
      quality: opts.quality,
      outputPath,
    });
    return { sessionId, outputPath };
  });
  ipcMain.handle('export:write-frame', (_e, sessionId: string, rgba: Uint8Array) =>
    writeExportFrame(sessionId, rgba)
  );
  ipcMain.handle('export:finish', (_e, sessionId: string, audioCtx) =>
    finishExportSession(sessionId, audioCtx)
  );
  ipcMain.handle('export:cancel', (_e, sessionId: string) => {
    cancelExportSession(sessionId);
    return true;
  });
  ipcMain.handle('export:copy-clipboard', (_e, filePath: string) =>
    copyFileToWindowsClipboard(filePath)
  );
  ipcMain.handle('shell:reveal', (_e, filePath: string) => {
    shell.showItemInFolder(filePath);
    return true;
  });

  // =========================================================================
  // Screenshot Capture & Paint Studio IPC (ShareX-Instant Freeze-Frame Snip!)
  // =========================================================================
  ipcMain.on('snip:ready', () => {
    if (!snipWindow || snipWindow.isDestroyed()) return;
    snipWindow.show();
    snipWindow.focus();
    snipWindow.setAlwaysOnTop(true, 'screen-saver');
    snipWindow.moveTop();
  });

  ipcMain.on('snip:cancel', () => {
    activeFrozenCapture = null;
    if (snipWindow && !snipWindow.isDestroyed()) {
      snipWindow.hide();
    }
  });

  ipcMain.on(
    'snip:commit',
    async (_e, payload: { nx: number; ny: number; nw: number; nh: number; openEditor?: boolean }) => {
      const mode = snipMode;
      snipMode = 'copy';
      if (snipWindow && !snipWindow.isDestroyed()) {
        snipWindow.hide();
      }
      const frozen = activeFrozenCapture;
      activeFrozenCapture = null;
      if (!frozen) return;

      if (mode === 'ocr') {
        try {
          const sz = frozen.image.getSize();
          const x = Math.max(0, Math.min(sz.width - 4, Math.round(payload.nx * sz.width)));
          const y = Math.max(0, Math.min(sz.height - 4, Math.round(payload.ny * sz.height)));
          const width = Math.max(4, Math.min(sz.width - x, Math.round(payload.nw * sz.width)));
          const height = Math.max(4, Math.min(sz.height - y, Math.round(payload.nh * sz.height)));
          const cropped = frozen.image.crop({ x, y, width, height });
          const res = await ocrEngine.recognizeNativeImage(cropped);
          if (res.ok && res.text.trim()) {
            clipboard.writeText(res.text);
          }
          const thumb = cropped.resize({ width: Math.min(320, width) });
          const thumbDataUrl = `data:image/jpeg;base64,${thumb.toJPEG(82).toString('base64')}`;
          showShotToast({
            mode: 'ocr',
            name: 'Extracted Text (OCR)',
            width,
            height,
            thumbDataUrl,
            ocrText: res.ok ? res.text : res.error || 'No text detected',
            ocrMs: res.elapsedMs,
          });
        } catch (err) {
          console.error('[Recodme] Area OCR failed:', err);
        }
        return;
      }

      try {
        const { shot, thumbDataUrl } = finalizeFrozenCrop(frozen, payload);
        activeScreenshotPath = shot.folderPath;
        if (editorWindow && !editorWindow.isDestroyed()) {
          editorWindow.webContents.send('screenshot:library-updated');
        }
        if (payload.openEditor || mode === 'paint') {
          openScreenshotInEditor(shot.folderPath);
        } else {
          showShotToast({
            mode: 'screenshot',
            folderPath: shot.folderPath,
            name: shot.name,
            width: shot.width,
            height: shot.height,
            thumbDataUrl,
          });
        }
      } catch (err) {
        console.error('[Recodme] Failed to finalize snip crop:', err);
      }
    }
  );

  ipcMain.on('shot-toast:edit', (_e, folderPath: string) => {
    if (shotToastWindow && !shotToastWindow.isDestroyed()) {
      shotToastWindow.close();
      shotToastWindow = null;
    }
    openScreenshotInEditor(folderPath);
  });

  ipcMain.on('shot-toast:copy', (_e, folderPath: string) => {
    const shot = loadScreenshot(folderPath);
    if (shot && fs.existsSync(shot.imageFile)) {
      const img = nativeImage.createFromPath(shot.imageFile);
      if (!img.isEmpty()) clipboard.writeImage(img);
    }
  });

  ipcMain.on('shot-toast:reveal', (_e, folderPath: string) => {
    shell.showItemInFolder(folderPath);
  });

  ipcMain.on('shot-toast:delete', async (_e, folderPath: string) => {
    if (shotToastWindow && !shotToastWindow.isDestroyed()) {
      shotToastWindow.close();
      shotToastWindow = null;
    }
    releaseMediaStreamsUnder(folderPath);
    await deleteScreenshot(folderPath);
    if (activeScreenshotPath === folderPath) activeScreenshotPath = null;
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.webContents.send('screenshot:library-updated');
    }
  });

  ipcMain.on('shot-toast:close', () => {
    if (shotToastWindow && !shotToastWindow.isDestroyed()) {
      shotToastWindow.close();
      shotToastWindow = null;
    }
  });

  ipcMain.handle('screenshot:capture-area', async (_e, displayId?: number) => {
    await triggerAreaScreenshot(displayId, true, 'copy');
    return true;
  });
  ipcMain.handle('screenshot:capture-screen', async (_e, displayId?: number) => {
    await triggerFullScreenScreenshot(displayId, true);
    return true;
  });
  ipcMain.handle('ocr:capture-area', async (_e, displayId?: number) => {
    await triggerAreaScreenshot(displayId, true, 'ocr');
    return true;
  });
  ipcMain.handle('ocr:recognize-dataurl', async (_e, dataUrl: string) => {
    const res = await ocrEngine.recognizeDataUrl(dataUrl);
    if (res.ok && res.text.trim()) clipboard.writeText(res.text);
    return res;
  });
  ipcMain.handle('ocr:recognize-shot-folder', async (_e, folderPath: string) => {
    const shot = loadScreenshot(folderPath);
    if (!shot || !fs.existsSync(shot.imageFile)) {
      return { ok: false, text: '', lines: [], elapsedMs: 0, error: 'Screenshot file not found' };
    }
    const img = nativeImage.createFromPath(shot.imageFile);
    const res = await ocrEngine.recognizeNativeImage(img);
    if (res.ok && res.text.trim()) clipboard.writeText(res.text);
    return res;
  });
  ipcMain.on('clipboard:write-text', (_e, text: string) => {
    if (typeof text === 'string') clipboard.writeText(text);
  });
  ipcMain.handle(
    'screenshot:capture',
    async (
      _e,
      opts: { mode: 'screen' | 'region' | 'window'; displayId?: number; region?: RegionRect; sourceId?: string; hideCursor?: boolean }
    ) => {
      const hadHud = Boolean(hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible());
      if (hadHud) {
        hudWindow?.hide();
        await new Promise((r) => setTimeout(r, 140));
      }
      const shot = await captureScreenshot(opts);
      openScreenshotInEditor(shot.folderPath);
      return shot;
    }
  );
  ipcMain.handle('screenshot:import-image', async () => {
    const shot = await importImageAsScreenshot();
    if (shot) activeScreenshotPath = shot.folderPath;
    return shot;
  });
  ipcMain.handle('screenshot:from-clipboard', () => {
    const shot = createScreenshotFromClipboard();
    if (shot) activeScreenshotPath = shot.folderPath;
    return shot;
  });
  ipcMain.handle('screenshot:list', () => listScreenshots());
  ipcMain.handle('screenshot:load', (_e, folderPath: string) => {
    activeScreenshotPath = folderPath;
    return loadScreenshot(folderPath);
  });
  ipcMain.handle('screenshot:save', (_e, shot: ScreenshotProject) => {
    if (!shot?.folderPath || !fs.existsSync(shot.folderPath)) return shot;
    return saveScreenshot(shot);
  });
  ipcMain.handle('screenshot:delete', async (_e, folderPath: string) => {
    releaseMediaStreamsUnder(folderPath);
    const ok = await deleteScreenshot(folderPath);
    if (ok && activeScreenshotPath === folderPath) activeScreenshotPath = null;
    return ok;
  });
  ipcMain.handle('screenshot:rename', (_e, folderPath: string, newName: string) =>
    renameScreenshotOnDisk(folderPath, newName)
  );
  ipcMain.handle('screenshot:duplicate', (_e, folderPath: string) => {
    const cloned = duplicateScreenshot(folderPath);
    if (cloned) activeScreenshotPath = cloned.folderPath;
    return cloned;
  });
  ipcMain.handle('screenshot:open-root-folder', () => {
    shell.openPath(getScreenshotsRoot());
    return true;
  });
  ipcMain.handle('screenshot:get-active-path', () => activeScreenshotPath);
  ipcMain.handle('screenshot:copy-dataurl', (_e, dataUrl: string) => copyImageDataUrlToClipboard(dataUrl));
  ipcMain.handle(
    'screenshot:export-dataurl',
    (_e, payload: { dataUrl: string; baseName: string; format: 'png' | 'jpg' | 'webp'; saveAs?: boolean }) =>
      exportScreenshotDataUrl(payload)
  );

  // =========================================================================
  // App Settings, Storage Folders & Global Hotkeys IPC
  // =========================================================================
  const syncStorageOverrides = () => {
    setScreenshotStorageOverride(appSettings.storage?.screenshotsDir);
    setProjectStorageOverrides({
      projectsDir: appSettings.storage?.projectsDir,
      exportsDir: appSettings.storage?.exportsDir,
    });
    // Ensure chosen custom folders exist on disk immediately so Open Folder always works
    try {
      getScreenshotsRoot();
      getExportsRoot();
      getProjectsRoot();
    } catch {
      // ignore invalid/unmounted drive errors
    }
  };
  syncStorageOverrides();

  ipcMain.handle('dialog:pick-folder', async (_e, title?: string, defaultPath?: string) => {
    const res = await dialog.showOpenDialog({
      title: title || 'Choose Output Folder',
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('storage:get-dirs', () => ({
    screenshotsDir: getScreenshotsRoot(),
    exportsDir: getExportsRoot(),
    projectsDir: getProjectsRoot(),
  }));

  ipcMain.handle('storage:open-dir', (_e, dirPath: string) => {
    if (dirPath && fs.existsSync(dirPath)) {
      shell.openPath(dirPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('storage:flatten-screenshots', () => {
    const res = flattenLegacyScreenshotFolders();
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.webContents.send('screenshot:library-updated');
    }
    return res;
  });

  ipcMain.handle('settings:get', () => ({ settings: appSettings, hotkeyStatus }));
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => {
    appSettings = saveAppSettings({
      ...appSettings,
      ...patch,
      hotkeys: {
        ...appSettings.hotkeys,
        ...(patch.hotkeys || {}),
      },
      storage: {
        ...appSettings.storage,
        ...(patch.storage || {}),
      },
    });
    syncStorageOverrides();
    applyLoginItemSetting(appSettings.launchAtLogin);
    const status = applyGlobalHotkeys();
    if (editorWindow && !editorWindow.isDestroyed() && patch.storage) {
      editorWindow.webContents.send('screenshot:library-updated');
    }
    return { settings: appSettings, hotkeyStatus: status };
  });
  ipcMain.handle('settings:reset', () => {
    appSettings = saveAppSettings({
      ...DEFAULT_APP_SETTINGS,
      groqApiKey: appSettings.groqApiKey || '',
      groqWhisperModel: appSettings.groqWhisperModel || DEFAULT_APP_SETTINGS.groqWhisperModel,
      hotkeys: { ...DEFAULT_APP_SETTINGS.hotkeys },
      storage: { ...DEFAULT_APP_SETTINGS.storage },
    });
    syncStorageOverrides();
    applyLoginItemSetting(appSettings.launchAtLogin);
    const status = applyGlobalHotkeys();
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.webContents.send('screenshot:library-updated');
    }
    return { settings: appSettings, hotkeyStatus: status };
  });
  // Temporarily pause global hotkeys while user is recording a new key combo inside SettingsModal
  ipcMain.handle('settings:pause-hotkeys', () => {
    globalShortcut.unregisterAll();
    return true;
  });
  ipcMain.handle('settings:resume-hotkeys', () => {
    return applyGlobalHotkeys();
  });

  // App Version & In-App GitHub Releases Update Checker
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:check-updates', (_e, force?: boolean) => checkForGitHubUpdate(Boolean(force)));
  ipcMain.handle('app:open-release-url', async (_e, url: string) => {
    if (typeof url === 'string' && isAllowedExternalReleaseUrl(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
}

// Single-instance lock: launching Recodme while it's already resident in Tray brings up the Studio cleanly
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createEditorWindow();
  });

  app.whenReady().then(() => {
    appSettings = loadAppSettings();
    registerMediaProtocol();
    registerIpc();
    setupTray();

    const startInTrayArg = process.argv.includes('--tray');
    if (!startInTrayArg) {
      createEditorWindow();
    }
    // Keep floating Recording HUD hidden until summoned via Ctrl+Shift+R, Tray, or "New Recording"
    if (!appSettings.hideHudOnStartup && !startInTrayArg) {
      createHudWindow();
    }

    // Pre-warm hidden ShareX-style Snip Overlay + native Windows WinRT OCR & Win32 Window Bounds workers!
    prewarmSnipWindow();
    ocrEngine.warmup();
    windowBoundsDetector.warmup();
    applyGlobalHotkeys();

    // Silent background GitHub release check (notifies Studio header gently if a newer version is live)
    setTimeout(() => {
      void checkForGitHubUpdate(false).then((res) => {
        if (res.ok && res.hasUpdate && editorWindow && !editorWindow.isDestroyed()) {
          editorWindow.webContents.send('app:update-available', res);
        }
      });
    }, 5000);

    console.log(
      '[Recordme] Tray-Resident Studio, ShareX-Instant Screenshot, Window-Snap & Native OCR ready.',
      JSON.stringify(hotkeyStatus)
    );
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  ocrEngine.dispose();
  windowBoundsDetector.dispose();
});

app.on('window-all-closed', () => {
  // Stay resident in Windows System Tray until user clicks "Quit Recodme" in Tray menu!
  if (isQuitting) {
    app.quit();
  }
});
