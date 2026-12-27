import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AudioSettings,
  CaptionCue,
  CaptureSource,
  DetectedWindowRect,
  DisplayInfo,
  GroqTranscribeRequest,
  GroqTranscribeResult,
  HotkeyStatus,
  OcrResultPayload,
  ProjectSummary,
  RecodmeProject,
  RecordingTelemetry,
  RecordingPhase,
  RecordingPayload,
  RegionRect,
  ScreenshotProject,
  ScreenshotSummary,
  UpdateState,
} from '../shared/types';

const api = {
  // Window & HUD
  getWindowMode: (): string => {
    const params = new URLSearchParams(window.location.search);
    return params.get('window') || 'hud';
  },
  hudMoveBy: (dx: number, dy: number) => ipcRenderer.send('hud:move-by', dx, dy),
  hudSetContentProtection: (enabled: boolean) => ipcRenderer.invoke('hud:set-content-protection', enabled),
  hudClose: () => ipcRenderer.send('hud:close'),
  hudMinimize: () => ipcRenderer.send('hud:minimize'),
  openEditor: (projectFolderPath?: string) => ipcRenderer.invoke('window:open-editor', projectFolderPath),
  showHud: () => ipcRenderer.invoke('window:show-hud'),
  toggleInstantRecording: (): Promise<boolean> => ipcRenderer.invoke('recording:toggle-instant'),
  startAreaRecordResizer: (displayId?: number): Promise<boolean> =>
    ipcRenderer.invoke('recording:start-area-resizer', displayId),
  onInstantStartRecordingRequest: (cb: (payload?: { region?: RegionRect }) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, payload?: { region?: RegionRect }) => cb(payload);
    ipcRenderer.on('recording:instant-start', fn);
    return () => {
      ipcRenderer.removeListener('recording:instant-start', fn);
    };
  },
  openRegionSelector: (displayId?: number) => ipcRenderer.invoke('window:open-region-selector', displayId),
  setRegionRecordingBorder: (region: RegionRect | null) => ipcRenderer.send('region:set-recording-border', region),
  openSourceSelector: (tab?: 'screen' | 'window') => ipcRenderer.invoke('window:open-source-selector', tab),
  submitSourceSelection: (source: CaptureSource | null) => ipcRenderer.send('source:submit', source),
  onSourceSelected: (cb: (source: CaptureSource | null) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, s: CaptureSource | null) => cb(s);
    ipcRenderer.on('source:selected', fn);
    return () => {
      ipcRenderer.removeListener('source:selected', fn);
    };
  },
  submitRegionSelection: (region: RegionRect | null) => ipcRenderer.send('region:submit', region),
  getRegionBackdrop: (): Promise<string | null> => ipcRenderer.invoke('region:get-backdrop'),
  getRegionDetectedWindows: (): Promise<DetectedWindowRect[]> => ipcRenderer.invoke('region:get-windows'),
  regionReady: () => ipcRenderer.send('region:ready'),
  onRegionSelected: (cb: (region: RegionRect | null) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, r: RegionRect | null) => cb(r);
    ipcRenderer.on('region:selected', fn);
    return () => {
      ipcRenderer.removeListener('region:selected', fn);
    };
  },
  toggleTeleprompter: () => ipcRenderer.invoke('window:toggle-teleprompter'),
  runCountdown: (seconds: number, displayId?: number): Promise<boolean> => ipcRenderer.invoke('window:run-countdown', seconds, displayId),
  unfinishedTakes: (): Promise<string[]> => ipcRenderer.invoke('recording:unfinished'),
  hudReady: () => ipcRenderer.send('hud:ready'),
  cancelCountdown: () => ipcRenderer.send('countdown:cancel'),
  recordingPhase: (phase: RecordingPhase, message = '') => ipcRenderer.send('recording:phase', phase, message),
  onRecordingAction: (cb: (action: 'toggle' | 'cancel' | 'prepare' | 'reveal' | 'hide') => void) => {
    const fn = (_: Electron.IpcRendererEvent, action: Parameters<typeof cb>[0]) => cb(action);
    ipcRenderer.on('recording:action', fn);
    return () => { ipcRenderer.removeListener('recording:action', fn); };
  },
  beginTake: (): Promise<string> => ipcRenderer.invoke('recording:begin'),
  writeTrack: (track: 'screen' | 'mic' | 'system' | 'webcam', bytes: Uint8Array): Promise<void> =>
    ipcRenderer.invoke('recording:write', track, bytes),
  sealVideo: (): Promise<void> => ipcRenderer.invoke('recording:seal-video'),
  abandonTake: (): Promise<void> => ipcRenderer.invoke('recording:abandon'),
  confirmFrames: (): Promise<boolean> => ipcRenderer.invoke('recording:frames'),
  recorderHealth: (): Promise<string> => ipcRenderer.invoke('recording:health'),
  onCountdownTick: (cb: (n: number) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, n: number) => cb(n);
    ipcRenderer.on('countdown:tick', fn);
    return () => {
      ipcRenderer.removeListener('countdown:tick', fn);
    };
  },
  editorWindowAction: (action: 'minimize' | 'maximize' | 'close') =>
    ipcRenderer.send('editor:window-action', action),
  onStopRecordingRequest: (cb: () => void): (() => void) => {
    const fn = () => cb();
    ipcRenderer.on('recording:stop-from-tray', fn);
    return () => {
      ipcRenderer.removeListener('recording:stop-from-tray', fn);
    };
  },

  // Sources & Displays
  getDisplays: (): Promise<DisplayInfo[]> => ipcRenderer.invoke('capture:get-displays'),
  getSources: (): Promise<CaptureSource[]> => ipcRenderer.invoke('capture:get-sources'),

  // Telemetry & Recording Lifecycle
  startTelemetry: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('telemetry:start', bounds),
  pauseTelemetry: () => ipcRenderer.invoke('telemetry:pause'),
  resumeTelemetry: () => ipcRenderer.invoke('telemetry:resume'),
  stopTelemetry: (): Promise<RecordingTelemetry> => ipcRenderer.invoke('telemetry:stop'),

  // Native Cursor-Free Windows Recorder (FFmpeg gdigrab -draw_mouse 0)
  nativeRecStart: (opts: {
    mode: 'screen' | 'region' | 'window';
    offsetX?: number;
    offsetY?: number;
    width?: number;
    height?: number;
    windowTitle?: string;
    fps?: number;
  }): Promise<{ ok: boolean; startedAtMs?: number; error?: string }> => ipcRenderer.invoke('native-rec:start', opts),
  nativeRecPause: (): Promise<boolean> => ipcRenderer.invoke('native-rec:pause'),
  nativeRecResume: (): Promise<boolean> => ipcRenderer.invoke('native-rec:resume'),
  nativeRecStopToProject: (payload: RecordingPayload): Promise<RecodmeProject> => ipcRenderer.invoke('native-rec:stop-to-project', payload),
  createRecordingProject: (payload: RecordingPayload): Promise<RecodmeProject> => ipcRenderer.invoke('project:create-from-recording', payload),
  // Synchronous only on navigation or unload with pending edits.
  flushEdit: (kind:'project'|'shot', data: RecodmeProject|ScreenshotProject): boolean =>
    ipcRenderer.sendSync('edit:flush', kind, data),
  previewScreenshot: (file:string): Promise<ScreenshotProject | null> => ipcRenderer.invoke('screenshot:preview',file),
  importVideoAsProject: (): Promise<RecodmeProject | null> => ipcRenderer.invoke('project:import-video'),
  listProjects: (): Promise<ProjectSummary[]> => ipcRenderer.invoke('project:list'),
  loadProject: (folderPath: string): Promise<RecodmeProject | null> =>
    ipcRenderer.invoke('project:load', folderPath),
  saveProject: (project: RecodmeProject): Promise<RecodmeProject> =>
    ipcRenderer.invoke('project:save', project),
  deleteProject: (folderPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:delete', folderPath),
  renameProject: (folderPath: string, newName: string): Promise<RecodmeProject | null> =>
    ipcRenderer.invoke('project:rename', folderPath, newName),
  duplicateProject: (folderPath: string): Promise<RecodmeProject | null> =>
    ipcRenderer.invoke('project:duplicate', folderPath),
  openProjectsRootFolder: (): Promise<boolean> => ipcRenderer.invoke('project:open-root-folder'),
  saveSnapshotPng: (dataUrl: string, baseName: string): Promise<string> =>
    ipcRenderer.invoke('export:save-snapshot-png', dataUrl, baseName),
  getActiveProjectPath: (): Promise<string | null> => ipcRenderer.invoke('project:get-active-path'),
  onProjectOpened: (cb: (folderPath: string) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, p: string) => cb(p);
    ipcRenderer.on('project:opened', fn);
    return () => {
      ipcRenderer.removeListener('project:opened', fn);
    };
  },
  getMediaUrl: (absolutePath: string): string =>
    `recodme-media://local?path=${encodeURIComponent(absolutePath)}`,
  pickAudioFile: (): Promise<{ path: string; name: string } | null> => ipcRenderer.invoke('dialog:pick-audio'),
  pickWebcamVideoFile: (): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('dialog:pick-webcam-video'),
  pickWhisperBinary: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-whisper-exe'),
  pickWhisperModel: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-whisper-model'),
  runWhisperCaptions: (payload: {
    audioPath: string;
    whisperExePath: string;
    modelPath: string;
  }) => ipcRenderer.invoke('ai:run-whisper', payload),
  runGroqWhisper: (payload: GroqTranscribeRequest): Promise<GroqTranscribeResult> =>
    ipcRenderer.invoke('ai:run-groq-whisper', payload),
  exportCaptionsSrt: (payload: { baseName: string; cues: CaptionCue[] }): Promise<string | null> =>
    ipcRenderer.invoke('captions:export-srt', payload),

  // Export & Clipboard
  getExportsDir: (): Promise<string> => ipcRenderer.invoke('export:get-dir'),
  startExportSession: (opts: {
    width: number;
    height: number;
    fps: number;
    format: 'mp4' | 'gif';
    quality: 'standard' | 'high' | 'studio';
    fileName: string;
    forceCpu?: boolean;
  }): Promise<{ sessionId: string; outputPath: string; encoder: string }> => ipcRenderer.invoke('export:start', opts),
  runDirectExport: (opts: {
    screenPath: string;
    micPath?: string | null;
    audioSettings: AudioSettings;
    spans: { timeline: number; from: number; to: number; rate: number; muted: boolean }[];
    hasSystemAudio?: boolean;
    width: number;
    height: number;
    fps: number;
    quality: 'standard' | 'high' | 'studio';
    fileName: string;
  }): Promise<{ outputPath: string; encoder: string }> => ipcRenderer.invoke('export:direct', opts),
  runNativeGpuExport: (opts: {
    jobId: string;
    project: RecodmeProject;
    aspect: import('../shared/types').AspectRatioPreset;
    width: number;
    height: number;
    fps: 30 | 60;
    quality: 'standard' | 'high' | 'studio';
    fileName: string;
    targetBitrateMbps?: number;
    audioBitrateKbps?: 96 | 128 | 192 | 256;
    useInOutRange?: boolean;
  }): Promise<{
    ok: boolean;
    outputPath?: string;
    outputSizeBytes?: number;
    encoder?: string;
    speedFactor?: number;
    fallback?: boolean;
    cancelled?: boolean;
    error?: string;
  }> => ipcRenderer.invoke('export:native-gpu', opts),
  cancelNativeGpuExport: (jobId?: string): Promise<boolean> =>
    ipcRenderer.invoke('export:native-gpu-cancel', jobId),
  probeExportSize: (opts: {
    project: RecodmeProject;
    width: number;
    height: number;
    fps: 30 | 60;
    quality: 'standard' | 'high' | 'studio';
    format: 'mp4' | 'gif';
    targetBitrateMbps?: number;
    audioBitrateKbps?: 96 | 128 | 192 | 256;
    useInOutRange?: boolean;
  }): Promise<import('../shared/types').ExportSizeProbeResult> =>
    ipcRenderer.invoke('export:probe-size', opts),
  onNativeGpuExportProgress: (
    cb: (ev: {
      jobId: string;
      stage: 'rendering' | 'muxing';
      frame: number;
      totalFrames: number;
      percent: number;
      speedFactor?: number;
      fps?: number;
      encoder?: string;
    }) => void
  ): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, ev: Parameters<typeof cb>[0]) => cb(ev);
    ipcRenderer.on('export:native-gpu-progress', fn);
    return () => {
      ipcRenderer.removeListener('export:native-gpu-progress', fn);
    };
  },
  writeExportFrame: (sessionId: string, rgba: Uint8Array): Promise<void> =>
    ipcRenderer.invoke('export:write-frame', sessionId, rgba),
  finishExportSession: (
    sessionId: string,
    audioCtx: {
      screenPath?: string | null;
      micPath?: string | null;
      audioSettings: AudioSettings;
      spans: import('../shared/audioPlan').EditSpan[];
      hasSystemAudio?: boolean;
    }
  ): Promise<{ outputPath: string }> => ipcRenderer.invoke('export:finish', sessionId, audioCtx),
  cancelExportSession: (sessionId: string) => ipcRenderer.invoke('export:cancel', sessionId),
  startH264ExportSession: (opts: {
    width: number;
    height: number;
    fps: number;
    quality: 'standard' | 'high' | 'studio';
    fileName: string;
  }): Promise<{ sessionId: string; outputPath: string; encoder: string }> =>
    ipcRenderer.invoke('export:h264-start', opts),
  writeH264ExportChunk: (sessionId: string, annexB: Uint8Array, frameCount: number): Promise<void> =>
    ipcRenderer.invoke('export:h264-chunk', sessionId, annexB, frameCount),
  finishH264ExportSession: (
    sessionId: string,
    audioCtx: {
      screenPath?: string | null;
      micPath?: string | null;
      audioSettings: AudioSettings;
      spans: { timeline: number; from: number; to: number; rate: number; muted: boolean }[];
      hasSystemAudio?: boolean;
    }
  ): Promise<{ outputPath: string }> => ipcRenderer.invoke('export:h264-finish', sessionId, audioCtx),
  copyFileToClipboard: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('export:copy-clipboard', filePath),
  revealInExplorer: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath),

  // Screenshot Capture & Paint Studio
  captureAreaScreenshot: (displayId?: number): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:capture-area', displayId),
  captureScreenScreenshot: (displayId?: number): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:capture-screen', displayId),
  captureScreenshot: (opts: {
    mode: 'screen' | 'region' | 'window';
    displayId?: number;
    region?: RegionRect;
    sourceId?: string;
    hideCursor?: boolean;
  }): Promise<ScreenshotProject> => ipcRenderer.invoke('screenshot:capture', opts),
  importImageAsScreenshot: (): Promise<ScreenshotProject | null> =>
    ipcRenderer.invoke('screenshot:import-image'),
  createScreenshotFromClipboard: (): Promise<ScreenshotProject | null> =>
    ipcRenderer.invoke('screenshot:from-clipboard'),
  listScreenshots: (): Promise<ScreenshotSummary[]> => ipcRenderer.invoke('screenshot:list'),
  loadScreenshot: (folderPath: string): Promise<ScreenshotProject | null> =>
    ipcRenderer.invoke('screenshot:load', folderPath),
  saveScreenshot: (shot: ScreenshotProject): Promise<ScreenshotProject> =>
    ipcRenderer.invoke('screenshot:save', shot),
  deleteScreenshot: (folderPath: string): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:delete', folderPath),
  renameScreenshot: (folderPath: string, newName: string): Promise<ScreenshotProject | null> =>
    ipcRenderer.invoke('screenshot:rename', folderPath, newName),
  duplicateScreenshot: (folderPath: string): Promise<ScreenshotProject | null> =>
    ipcRenderer.invoke('screenshot:duplicate', folderPath),
  openScreenshotsRootFolder: (): Promise<boolean> => ipcRenderer.invoke('screenshot:open-root-folder'),
  getActiveScreenshotPath: (): Promise<string | null> => ipcRenderer.invoke('screenshot:get-active-path'),
  onScreenshotOpened: (cb: (folderPath: string) => void): (() => void) => {
    const fn = (_e: Electron.IpcRendererEvent, p: string) => cb(p);
    ipcRenderer.on('screenshot:opened', fn);
    return () => {
      ipcRenderer.removeListener('screenshot:opened', fn);
    };
  },
  copyScreenshotDataUrl: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:copy-dataurl', dataUrl),
  exportScreenshotDataUrl: (payload: {
    dataUrl: string;
    baseName: string;
    format: 'png' | 'jpg' | 'webp';
    saveAs?: boolean;
  }): Promise<{ outputPath: string } | null> => ipcRenderer.invoke('screenshot:export-dataurl', payload),

  // ShareX-Instant Freeze-Frame Snip Overlay & Floating Corner Toast
  onSnipStart: (
    cb: (data: {
      previewDataUrl: string;
      physWidth: number;
      physHeight: number;
      scaleFactor: number;
      mode?: 'copy' | 'paint' | 'ocr';
      windows?: DetectedWindowRect[];
    }) => void
  ): (() => void) => {
    const fn = (
      _e: Electron.IpcRendererEvent,
      d: {
        previewDataUrl: string;
        physWidth: number;
        physHeight: number;
        scaleFactor: number;
        mode?: 'copy' | 'paint' | 'ocr';
        windows?: DetectedWindowRect[];
      }
    ) => cb(d);
    ipcRenderer.on('snip:start', fn);
    return () => {
      ipcRenderer.removeListener('snip:start', fn);
    };
  },
  snipReady: () => ipcRenderer.send('snip:ready'),
  snipCancel: () => ipcRenderer.send('snip:cancel'),
  snipCommit: (payload: { nx: number; ny: number; nw: number; nh: number; openEditor?: boolean }) =>
    ipcRenderer.send('snip:commit', payload),
  onShotToastData: (
    cb: (data: {
      mode?: 'screenshot' | 'ocr';
      folderPath?: string;
      name: string;
      width: number;
      height: number;
      thumbDataUrl: string;
      ocrCopied?: boolean;
      ocrText?: string;
      ocrMs?: number;
    }) => void
  ): (() => void) => {
    const fn = (
      _e: Electron.IpcRendererEvent,
      d: {
        mode?: 'screenshot' | 'ocr';
        folderPath?: string;
        name: string;
        width: number;
        height: number;
        thumbDataUrl: string;
        ocrText?: string;
        ocrMs?: number;
      }
    ) => cb(d);
    ipcRenderer.on('shot-toast:data', fn);
    return () => {
      ipcRenderer.removeListener('shot-toast:data', fn);
    };
  },
  shotToastEdit: (folderPath: string) => ipcRenderer.send('shot-toast:edit', folderPath),
  shotToastCopy: (folderPath: string) => ipcRenderer.send('shot-toast:copy', folderPath),
  shotToastReveal: (folderPath: string) => ipcRenderer.send('shot-toast:reveal', folderPath),
  shotToastDelete: (folderPath: string) => ipcRenderer.send('shot-toast:delete', folderPath),
  shotToastClose: () => ipcRenderer.send('shot-toast:close'),

  // Native Windows WinRT OCR (~70ms offline)
  captureAreaOcr: (displayId?: number): Promise<boolean> => ipcRenderer.invoke('ocr:capture-area', displayId),
  recognizeOcrDataUrl: (dataUrl: string): Promise<OcrResultPayload> =>
    ipcRenderer.invoke('ocr:recognize-dataurl', dataUrl),
  recognizeOcrShotFolder: (folderPath: string): Promise<OcrResultPayload> =>
    ipcRenderer.invoke('ocr:recognize-shot-folder', folderPath),
  writeClipboardText: (text: string) => ipcRenderer.send('clipboard:write-text', text),
  onScreenshotLibraryUpdated: (cb: () => void): (() => void) => {
    const fn = () => cb();
    ipcRenderer.on('screenshot:library-updated', fn);
    return () => {
      ipcRenderer.removeListener('screenshot:library-updated', fn);
    };
  },

  // App Settings, Storage Folders & Customizable Global Hotkeys
  pickFolder: (title?: string, defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pick-folder', title, defaultPath),
  getStorageDirs: (): Promise<{ screenshotsDir: string; exportsDir: string; projectsDir: string }> =>
    ipcRenderer.invoke('storage:get-dirs'),
  openFolderPath: (dirPath: string): Promise<boolean> => ipcRenderer.invoke('storage:open-dir', dirPath),
  flattenLegacyScreenshots: (): Promise<{ migrated: number; failed: number }> =>
    ipcRenderer.invoke('storage:flatten-screenshots'),
  getAppSettings: (): Promise<{ settings: AppSettings; hotkeyStatus: HotkeyStatus }> =>
    ipcRenderer.invoke('settings:get'),
  updateAppSettings: (
    patch: Partial<AppSettings>
  ): Promise<{ settings: AppSettings; hotkeyStatus: HotkeyStatus }> => ipcRenderer.invoke('settings:update', patch),
  resetAppSettings: (): Promise<{ settings: AppSettings; hotkeyStatus: HotkeyStatus }> =>
    ipcRenderer.invoke('settings:reset'),
  pauseGlobalHotkeys: (): Promise<boolean> => ipcRenderer.invoke('settings:pause-hotkeys'),
  resumeGlobalHotkeys: (): Promise<HotkeyStatus> => ipcRenderer.invoke('settings:resume-hotkeys'),
  onOpenSettingsRequested: (cb: () => void): (() => void) => {
    const fn = () => cb();
    ipcRenderer.on('settings:open', fn);
    return () => {
      ipcRenderer.removeListener('settings:open', fn);
    };
  },

  // App Version & In-App GitHub Release Update Checker
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('app:get-version'),
  updateAction: (action: 'check' | 'download' | 'cancel' | 'install'): Promise<void> =>
    ipcRenderer.invoke('updates:action', action),
  openReleaseUrl: (url: string): Promise<boolean> => ipcRenderer.invoke('app:open-release-url', url),
  onUpdates: (state: (info: UpdateState) => void, open: () => void) => {
    const fn = (_e: Electron.IpcRendererEvent, info: UpdateState) => state(info);
    const show = () => open();
    ipcRenderer.on('updates:state', fn);
    ipcRenderer.on('updates:open', show);
    ipcRenderer.send('updates:ready');
    return () => {
      ipcRenderer.removeListener('updates:state', fn);
      ipcRenderer.removeListener('updates:open', show);
    };
  },

  // MCP Studio Bridge
  getMcpStatus: (): Promise<{
    enabled: boolean;
    running: boolean;
    host: string;
    port: number | null;
    bridgeFile: string;
    mcpScriptPath: string;
    electronCommand?: string;
  } | null> => ipcRenderer.invoke('mcp:get-status'),
  setMcpEnabled: (enabled: boolean) => ipcRenderer.invoke('mcp:set-enabled', enabled),
  onMcpRequest: (
    cb: (req: { reqId: string; method: string; params: Record<string, unknown> }) => void
  ): (() => void) => {
    const fn = (
      _e: Electron.IpcRendererEvent,
      req: { reqId: string; method: string; params: Record<string, unknown> }
    ) => cb(req);
    ipcRenderer.on('mcp:request', fn);
    return () => {
      ipcRenderer.removeListener('mcp:request', fn);
    };
  },
  sendMcpResponse: (reqId: string, payload: { ok: boolean; data?: unknown; error?: string }) =>
    ipcRenderer.send('mcp:response', reqId, payload),
};

contextBridge.exposeInMainWorld('recodme', api);

export type RecodmeBridge = typeof api;
