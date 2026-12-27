export type AspectRatioPreset = '16:9' | '9:16' | '1:1' | '4:3' | 'native';
export type ExportResolutionPreset = 'native' | '720p' | '1080p' | '1440p' | '4k';
export type DeviceFramePreset = 'none' | 'macos-dark' | 'browser-minimal' | 'obsidian-bezel' | 'studio-phone';
export type CursorStyleId = 'obsidian-gold' | 'studio-classic' | 'glass-halo' | 'minimal-dot' | 'precision-cross' | 'amber-pointer';
export type ClickEffectType = 'ripple' | 'echo' | 'spotlight' | 'none';
export type ZoomEasingType = 'smooth' | 'snappy' | 'glide' | 'spring' | 'linear';
export type BackgroundType = 'gradient' | 'solid' | 'aurora' | 'image';
export type WebcamLayoutMode = 'pip' | 'fullscreen' | 'split' | 'hidden';
export type WebcamCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
export type KeystrokeMode = 'shortcuts' | 'all' | 'off';
export type AnnotationType = 'text' | 'arrow' | 'blur';
export type CaptionAnimation = 'pop' | 'fade' | 'karaoke' | 'none';

export interface RegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  displayId: number;
  scaleFactor: number;
}

export interface CaptureSource {
  id: string;
  name: string;
  type: 'screen' | 'window';
  thumbnailDataUrl: string;
  displayId?: string;
  bounds?: { x: number; y: number; width: number; height: number };
}

export interface DisplayInfo {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  primary: boolean;
}

export interface TelemetryCursorSample {
  t: number; // ms from recording start (excluding paused time)
  x: number; // normalized 0..1 relative to captured area
  y: number; // normalized 0..1 relative to captured area
  visible: boolean;
}

export interface TelemetryClickEvent {
  t: number;
  x: number;
  y: number;
  button: 'left' | 'right' | 'middle';
  kind: 'down' | 'up';
}

export interface TelemetryKeyEvent {
  t: number;
  combo: string; // e.g. "Ctrl + K", "Shift + Alt + F", "Enter"
  isShortcut: boolean;
}

export interface RecordingTelemetry {
  version: number;
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  cursor: TelemetryCursorSample[];
  clicks: TelemetryClickEvent[];
  keys: TelemetryKeyEvent[];
  typingBursts?: { startMs: number; endMs: number }[];
}

export interface ClipSegment {
  id: string;
  sourceStartMs: number;
  sourceEndMs: number;
  muted?: boolean;
  label?: string;
}

export interface TrimRegion {
  id: string;
  startMs: number;
  endMs: number;
  reason?: 'manual' | 'silence' | 'transcript';
}

export interface ZoomRegion {
  id: string;
  startMs: number;
  endMs: number;
  scale: number; // 1.25 .. 3.5
  focusX: number; // 0..1
  focusY: number; // 0..1
  mode: 'auto' | 'manual';
  easing: ZoomEasingType;
  inDurationMs: number;
  outDurationMs: number;
  followCursor: boolean;
}

export interface SpeedRegion {
  id: string;
  startMs: number;
  endMs: number;
  rate: number; // 0.25 .. 8.0
  muteAudio?: boolean; // optionally silence audio during fast-forwarded waits/spinners
}

export interface WebcamSceneRegion {
  id: string;
  startMs: number;
  endMs: number;
  layout: WebcamLayoutMode;
}

export interface AnnotationRegion {
  id: string;
  type: AnnotationType;
  startMs: number;
  endMs: number;
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  text?: string;
  color: string;
  backgroundColor?: string;
  blurStrength?: number;
  fontSize?: number;
  arrowAngle?: number;
}

export interface CaptionWord {
  word: string;
  startMs: number;
  endMs: number;
}

export interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  words?: CaptionWord[];
  deleted?: boolean; // deleting in transcript auto-trims video
}

export interface BeautificationSettings {
  backgroundType: BackgroundType;
  gradientId: string;
  solidColor: string;
  customImageDataUrl: string | null;
  backgroundBlur: number;
  padding: number; // 0..180 px equivalent
  borderRadius: number; // 0..48 px
  shadowIntensity: number; // 0..1
  aspectRatio: AspectRatioPreset;
  deviceFrame: DeviceFramePreset;
  deviceFrameTitle: string;
  perspectiveTilt3D: boolean;
  zoomMotionBlur: boolean;
}

export interface CursorSettings {
  show: boolean;
  style: CursorStyleId;
  size: number; // 0.6..2.4
  smoothing: number; // 0..1
  sway: number; // 0..1
  hideIdleMs: number; // 0 = never, otherwise ms (e.g. 2500)
  clickEffect: ClickEffectType;
  clickEffectColor: string;
  clickBounce: boolean;
  spotlightHalo: boolean;
  clickSfx: boolean;
}

export interface KeystrokeSettings {
  mode: KeystrokeMode;
  position: 'bottom-center' | 'bottom-left' | 'bottom-right' | 'top-center';
  scale: number;
  displayDurationMs: number;
}

export interface WebcamSettings {
  enabled: boolean;
  defaultLayout: WebcamLayoutMode;
  corner: WebcamCorner;
  size: number; // 0.12..0.38 of frame width
  roundness: number; // 0..1 (1 = circle)
  mirror: boolean;
  shadow: number; // 0..1
  reactToZoom: boolean;
  backgroundBlur: boolean;
  borderColor: string;
}

export interface CaptionSettings {
  enabled: boolean;
  fontSize: number;
  animation: CaptionAnimation;
  textColor: string;
  highlightColor: string;
  backgroundColor: string;
  bottomOffset: number; // 0.04..0.28
}

export interface AudioSettings {
  systemVolume: number; // 0..1.5
  micVolume: number; // 0..1.5
  systemMuted: boolean;
  micMuted: boolean;
  noiseReduction: boolean;
  voiceNormalize: boolean;
  musicPath: string | null;
  musicName: string | null;
  musicVolume: number; // 0..1
  autoDuckMusic: boolean;
}

export type RecordingPhase = 'idle' | 'preparing' | 'countdown' | 'starting' | 'recording' | 'paused' | 'saving' | 'error';
export type RecordingPayload = {
  durationMs: number;
  width: number;
  height: number;
  telemetry: RecordingTelemetry;
  audioOffsetMs: number;
  requested: { mic: boolean; system: boolean; webcam: boolean };
  warnings: string[];
};

export interface ProjectMedia {
  hasSystemAudio?: boolean;
  captureWarnings?: string[];
  screenFile: string;
  micFile: string | null;
  webcamFile: string | null;
  durationMs: number;
  width: number;
  height: number;
}

export interface RecodmeProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folderPath: string;
  media: ProjectMedia;
  telemetry: RecordingTelemetry;
  beautification: BeautificationSettings;
  cursor: CursorSettings;
  keystrokes: KeystrokeSettings;
  webcam: WebcamSettings;
  captions: CaptionSettings;
  audio: AudioSettings;
  clips: ClipSegment[];
  trimRegions: TrimRegion[];
  zoomRegions: ZoomRegion[];
  speedRegions: SpeedRegion[];
  webcamScenes: WebcamSceneRegion[];
  annotations: AnnotationRegion[];
  captionCues: CaptionCue[];
  inPointMs?: number | null;
  outPointMs?: number | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  folderPath: string;
  screenFile?: string;
  micFile?: string | null;
  audio?: AudioSettings;
  updatedAt: string;
  durationMs: number;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ExportRequest {
  projectId: string;
  format: 'mp4' | 'gif';
  aspectRatios: AspectRatioPreset[];
  resolution: ExportResolutionPreset;
  fps: 30 | 60;
  quality: 'standard' | 'high' | 'studio';
  copyToClipboard: boolean;
  targetBitrateMbps?: number;
  audioBitrateKbps?: 96 | 128 | 192 | 256;
  useInOutRange?: boolean;
}

export interface ExportSizeProbeResult {
  ok: boolean;
  measuredTotalBytes: number;
  sampleBytes: number;
  sampleDurationSec: number;
  totalDurationSec: number;
  isExactFullEncode: boolean;
  measuredBitrateKbps: number;
  error?: string;
}

export interface ExportProgress {
  stage: 'rendering' | 'encoding' | 'muxing' | 'done' | 'error';
  percent: number;
  currentLabel: string;
  encoder?: string;
  speedFactor?: number;
  outputPaths?: string[];
  outputSizes?: number[];
  error?: string;
}

export interface VisualPreset {
  id: string;
  name: string;
  tagline: string;
  previewGradient: string;
  beautification: Partial<BeautificationSettings>;
  cursor?: Partial<CursorSettings>;
}

// ============================================================================
// Screenshot Capture & Paint Studio Models
// ============================================================================
export type ScreenshotTool =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'arrow'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'step'
  | 'redact'
  | 'spotlight'
  | 'crop'
  | 'eraser';

export type RedactMode = 'blur' | 'pixelate' | 'blackout';

export interface ScreenshotCrop {
  x: number; // normalized 0..1 of raw image
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotPoint {
  x: number; // normalized 0..1 of cropped image area
  y: number;
}

export type ScreenshotAnnotation =
  | {
      id: string;
      type: 'pen' | 'highlighter';
      points: ScreenshotPoint[];
      color: string;
      strokeWidth: number; // logical px at 1080p reference
      opacity?: number;
    }
  | {
      id: string;
      type: 'arrow' | 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      cx?: number; // optional quadratic curve control point
      cy?: number;
      color: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'rect' | 'ellipse';
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      fillColor?: string; // 'transparent' or rgba/hex
      strokeWidth: number;
      cornerRadius?: number;
    }
  | {
      id: string;
      type: 'text';
      x: number;
      y: number;
      text: string;
      color: string;
      backgroundColor?: string;
      fontSize: number;
      bold?: boolean;
    }
  | {
      id: string;
      type: 'step';
      x: number;
      y: number;
      number: number;
      color: string;
      textColor?: string;
      size: number;
    }
  | {
      id: string;
      type: 'redact';
      x: number;
      y: number;
      width: number;
      height: number;
      mode: RedactMode;
      strength: number; // blur px or mosaic block size
      fillColor?: string;
    }
  | {
      id: string;
      type: 'spotlight';
      x: number;
      y: number;
      width: number;
      height: number;
      cornerRadius?: number;
    };

export interface ScreenshotBeautification {
  enabled: boolean; // false = Raw Screenshot Mode (0px padding); true = Studio Beautified Showcase
  backgroundType: BackgroundType;
  gradientId: string;
  solidColor: string;
  padding: number; // 0..140 px
  borderRadius: number; // 0..36 px
  shadowIntensity: number; // 0..1
  deviceFrame: DeviceFramePreset;
  deviceFrameTitle: string;
  aspectRatio: AspectRatioPreset;
}

export interface ScreenshotProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folderPath: string;
  imageFile: string;
  width: number;
  height: number;
  crop: ScreenshotCrop | null;
  annotations: ScreenshotAnnotation[];
  beautification: ScreenshotBeautification;
}

export interface ScreenshotSummary {
  id: string;
  name: string;
  folderPath: string;
  imageFile: string;
  updatedAt: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export type TrayClickAction = 'area-screenshot' | 'area-record' | 'instant-record' | 'toggle-hud' | 'open-studio';

export type GroqWhisperModel = 'whisper-large-v3-turbo' | 'whisper-large-v3';

export interface GroqTranscribeRequest {
  audioPath: string;
  apiKey?: string; // Optional override; falls back to saved settings.groqApiKey
  model?: GroqWhisperModel;
  language?: string; // 'auto' or ISO-639-1 like 'en', 'hi', 'ur', 'es'
  prompt?: string;   // Optional style/vocabulary hint (e.g., Hinglish lyrics or speaker names)
  maxWordsPerCue?: number;
}

export interface GroqTranscribeResult {
  ok: boolean;
  cues: CaptionCue[];
  detectedLanguage?: string;
  elapsedMs: number;
  error?: string;
}

export interface AppSettings {
  hotkeys: {
    areaScreenshot: string;      // e.g. 'CommandOrControl+Shift+2'
    fullScreenshot: string;      // e.g. 'CommandOrControl+Shift+3'
    areaPaintScreenshot: string; // e.g. 'CommandOrControl+Shift+4'
    areaOcr: string;             // e.g. 'CommandOrControl+Shift+T'
    areaRecord: string;          // e.g. 'CommandOrControl+Shift+A' — opens Area Resizer, then starts recording immediately!
    instantRecord: string;       // e.g. 'CommandOrControl+Shift+V' — starts/stops recording silently with NO bar!
    toggleRecordHud: string;     // e.g. 'CommandOrControl+Shift+R'
    openStudio: string;          // e.g. 'CommandOrControl+Shift+E'
  };
  usePrintScreenKey: boolean;    // Also bind PrintScreen / Ctrl+PrintScreen / Shift+PrintScreen like ShareX
  hideHudOnStartup: boolean;     // Keep floating recorder HUD hidden until summoned (Ctrl+Shift+R or New Recording)
  minimizeToTrayOnClose: boolean;// Closing Editor hides silently to tray instead of quitting
  launchAtLogin: boolean;        // Auto-start silently in tray on Windows boot
  trayClickAction: TrayClickAction;
  groqApiKey?: string;           // Saved locally in userData/recordme-settings.json for Groq Whisper subtitles/lyrics
  groqWhisperModel?: GroqWhisperModel;
  storage?: {
    screenshotsDir?: string;     // Custom folder for flat PNG screenshots (empty = Videos\Recordme\Screenshots)
    exportsDir?: string;         // Custom folder for MP4/GIF/SRT exports (empty = Videos\Recordme\Exports)
    projectsDir?: string;        // Custom folder for .recodme video projects (empty = Videos\Recordme\Projects)
  };
}

export interface HotkeyStatus {
  areaScreenshot: boolean;
  fullScreenshot: boolean;
  areaPaintScreenshot: boolean;
  areaOcr: boolean;
  areaRecord: boolean;
  instantRecord: boolean;
  toggleRecordHud: boolean;
  openStudio: boolean;
  printScreen: boolean;
}

export interface OcrResultPayload {
  ok: boolean;
  text: string;
  lines: string[];
  elapsedMs: number;
  error?: string;
}

export interface DetectedWindowRect {
  title: string;
  x: number;      // display-relative logical px
  y: number;
  width: number;
  height: number;
}

export interface UpdateState {
  stage: 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'ready' | 'verifying' | 'error';
  result?: UpdateCheckResult;
  received?: number;
  message?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl: string | null;
  installerSize?: number;
  manualReason?: string;
  releaseName: string;
  notes: string;
  publishedAt: string | null;
  checkedAt: string;
  error?: string;
}
