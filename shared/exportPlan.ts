import { planEdits } from './audioPlan';
import type {
  AspectRatioPreset,
  DeviceFramePreset,
  ExportResolutionPreset,
  RecodmeProject,
  TelemetryCursorSample,
  WebcamLayoutMode,
  ZoomEasingType,
  ZoomRegion,
} from './types';

export function computeOutputDimensions(
  aspect: AspectRatioPreset,
  resolution: ExportResolutionPreset,
  sourceW: number,
  sourceH: number
): { width: number; height: number } {
  const safeSrcW = sourceW > 0 ? sourceW : 1920;
  const safeSrcH = sourceH > 0 ? sourceH : 1080;
  const even = (n: number) => Math.max(2, Math.round(n) - (Math.round(n) % 2));

  if (resolution === 'native') {
    if (aspect === 'native') {
      return { width: even(safeSrcW), height: even(safeSrcH) };
    }
    const targetRatio =
      aspect === '9:16' ? 9 / 16 : aspect === '1:1' ? 1 : aspect === '4:3' ? 4 / 3 : 16 / 9;
    const longEdge = Math.max(safeSrcW, safeSrcH);
    const w = targetRatio >= 1 ? longEdge : longEdge * targetRatio;
    const h = targetRatio >= 1 ? longEdge / targetRatio : longEdge;
    return { width: even(w), height: even(h) };
  }

  const baseH =
    resolution === '4k' ? 2160 : resolution === '1440p' ? 1440 : resolution === '720p' ? 720 : 1080;
  const maxW = Math.round((baseH * 16) / 9);
  let w = maxW;
  let h = baseH;

  if (aspect === '9:16') {
    h = baseH;
    w = Math.round((baseH * 9) / 16);
  } else if (aspect === '1:1') {
    w = baseH;
    h = baseH;
  } else if (aspect === '4:3') {
    h = baseH;
    w = Math.round((baseH * 4) / 3);
  } else if (aspect === 'native') {
    const ratio = safeSrcW / safeSrcH;
    if (ratio >= maxW / baseH) {
      w = maxW;
      h = Math.round(maxW / ratio);
    } else {
      h = baseH;
      w = Math.round(baseH * ratio);
    }
  }
  return { width: even(w), height: even(h) };
}

export function easeValue(t: number, type: ZoomEasingType): number {
  const x = Math.max(0, Math.min(1, t));
  switch (type) {
    case 'linear':
      return x;
    case 'snappy':
      return 1 - Math.pow(1 - x, 4);
    case 'glide':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case 'spring': {
      const c4 = (2 * Math.PI) / 3;
      return x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -9 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    case 'smooth':
    default:
      return x * x * x * (x * (x * 6 - 15) + 10);
  }
}

export interface ClipLayoutSlot {
  clip: RecodmeProject['clips'][number];
  timelineStartMs: number;
  timelineEndMs: number;
  durationMs: number;
}

export function getClipTimelineSlots(project: RecodmeProject): ClipLayoutSlot[] {
  const clips =
    project.clips && project.clips.length > 0
      ? project.clips
      : [{ id: 'clip-default', sourceStartMs: 0, sourceEndMs: Math.max(500, project.media.durationMs), label: 'Main Recording' }];
  const slots: ClipLayoutSlot[] = [];
  let cursor = 0;
  for (const clip of clips) {
    const dur = Math.max(100, clip.sourceEndMs - clip.sourceStartMs);
    slots.push({
      clip,
      timelineStartMs: cursor,
      timelineEndMs: cursor + dur,
      durationMs: dur,
    });
    cursor += dur;
  }
  return slots;
}

export function getSequenceDurationMs(project: RecodmeProject): number {
  const slots = getClipTimelineSlots(project);
  return slots.length > 0 ? slots[slots.length - 1].timelineEndMs : Math.max(500, project.media.durationMs);
}

export function mapTimelineToSourceMs(
  project: RecodmeProject,
  timelineMs: number
): { sourceMs: number; clipId: string; muted: boolean } {
  const slots = getClipTimelineSlots(project);
  if (slots.length === 0) return { sourceMs: Math.max(0, timelineMs), clipId: 'clip-default', muted: false };
  const clamped = Math.max(0, Math.min(slots[slots.length - 1].timelineEndMs, timelineMs));
  const speedMuted = (project.speedRegions || []).some(
    (sp) => sp.muteAudio && clamped >= sp.startMs && clamped <= sp.endMs
  );
  for (const s of slots) {
    if (clamped >= s.timelineStartMs && clamped < s.timelineEndMs) {
      return {
        sourceMs: s.clip.sourceStartMs + (clamped - s.timelineStartMs),
        clipId: s.clip.id,
        muted: Boolean(s.clip.muted || speedMuted),
      };
    }
  }
  const last = slots[slots.length - 1];
  return { sourceMs: last.clip.sourceEndMs, clipId: last.clip.id, muted: Boolean(last.clip.muted || speedMuted) };
}

export function isTimeTrimmed(project: RecodmeProject, timeMs: number): boolean {
  for (const trim of project.trimRegions) {
    if (timeMs >= trim.startMs && timeMs < trim.endMs) return true;
  }
  return false;
}

export function getPlaybackRateAt(project: RecodmeProject, timeMs: number): number {
  for (const sp of project.speedRegions) {
    if (timeMs >= sp.startMs && timeMs <= sp.endMs) {
      return Math.max(0.25, Math.min(8, sp.rate));
    }
  }
  return 1;
}

export function buildExportTimelineTimestamps(
  project: RecodmeProject,
  fps: number,
  options?: { useInOutRange?: boolean }
): number[] {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('Invalid frame rate');
  let outputMs = 0;
  const times: number[] = [];
  for (const span of planEdits(project, options)) {
    const end = outputMs + (span.to - span.from) / span.rate;
    const frames = Math.ceil((end * fps) / 1000 - 1e-7);
    while (times.length < frames) {
      times.push(span.timeline + Math.max(0, (times.length * 1000) / fps - outputMs) * span.rate);
    }
    outputMs = end;
  }
  return times;
}

export function sampleRawCursor(
  samples: TelemetryCursorSample[],
  timeMs: number
): { x: number; y: number; visible: boolean; lastMoveMs: number } | null {
  if (!samples || samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].t <= timeMs) lo = mid;
    else hi = mid - 1;
  }
  const curr = samples[lo];
  const next = samples[Math.min(samples.length - 1, lo + 1)];
  let x = curr.x;
  let y = curr.y;
  if (next && next.t > curr.t && timeMs >= curr.t) {
    const alpha = Math.max(0, Math.min(1, (timeMs - curr.t) / (next.t - curr.t)));
    x = curr.x + (next.x - curr.x) * alpha;
    y = curr.y + (next.y - curr.y) * alpha;
  }

  let lastMoveMs = curr.t;
  for (let i = lo; i > 0; i--) {
    const a = samples[i];
    const b = samples[i - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) > 0.0025) {
      lastMoveMs = a.t;
      break;
    }
    lastMoveMs = b.t;
  }
  return { x, y, visible: curr.visible, lastMoveMs };
}

export function getSmoothedCursor(
  samples: TelemetryCursorSample[],
  timeMs: number,
  smoothing: number
): { x: number; y: number; vx: number; vy: number; visible: boolean; idleMs: number } | null {
  const base = sampleRawCursor(samples, timeMs);
  if (!base) return null;
  if (smoothing <= 0.02) {
    const prev = sampleRawCursor(samples, Math.max(0, timeMs - 32)) || base;
    return {
      x: base.x,
      y: base.y,
      vx: base.x - prev.x,
      vy: base.y - prev.y,
      visible: base.visible,
      idleMs: Math.max(0, timeMs - base.lastMoveMs),
    };
  }

  const windowMs = 40 + smoothing * 220;
  const taps = 9;
  let sumW = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < taps; i++) {
    const frac = i / (taps - 1);
    const sampleT = Math.max(0, timeMs - frac * windowMs);
    const pt = sampleRawCursor(samples, sampleT) || base;
    const w = Math.exp(-frac * 3.0);
    sx += pt.x * w;
    sy += pt.y * w;
    sumW += w;
  }
  const fx = sx / sumW;
  const fy = sy / sumW;
  const earlier = sampleRawCursor(samples, Math.max(0, timeMs - 48)) || base;

  return {
    x: fx,
    y: fy,
    vx: fx - earlier.x,
    vy: fy - earlier.y,
    visible: base.visible,
    idleMs: Math.max(0, timeMs - base.lastMoveMs),
  };
}

function getCameraFollowPoint(
  samples: TelemetryCursorSample[],
  timeMs: number
): { x: number; y: number } | null {
  const base = sampleRawCursor(samples, timeMs);
  if (!base) return null;
  const windowMs = 640;
  const taps = 13;
  let sumW = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < taps; i++) {
    const frac = (i / (taps - 1)) * 2 - 1;
    const sampleT = Math.max(0, timeMs + frac * (windowMs / 2));
    const pt = sampleRawCursor(samples, sampleT) || base;
    const w = Math.exp(-frac * frac * 2.5);
    sx += pt.x * w;
    sy += pt.y * w;
    sumW += w;
  }
  return { x: sx / sumW, y: sy / sumW };
}

function resolveRegionFocus(
  region: ZoomRegion,
  project: RecodmeProject,
  timeMs: number
): { fx: number; fy: number } {
  let fx = region.focusX;
  let fy = region.focusY;
  if (region.followCursor) {
    // Telemetry is indexed in source time — always map timelineMs -> sourceMs so
    // followCursor stays locked to the rendered cursor after clip trims, splits, or ripple cuts.
    const { sourceMs } = mapTimelineToSourceMs(project, timeMs);
    const smoothPt = getCameraFollowPoint(project.telemetry.cursor, sourceMs);
    if (smoothPt) {
      const dx = smoothPt.x - fx;
      const dy = smoothPt.y - fy;
      const dist = Math.hypot(dx, dy);
      const deadzone = 0.045;
      if (dist > deadzone) {
        const pull = Math.min(1, (dist - deadzone) / 0.18);
        fx = fx + dx * 0.94 * pull;
        fy = fy + dy * 0.94 * pull;
      }
    }
  }
  return {
    fx: Math.max(0.02, Math.min(0.98, fx)),
    fy: Math.max(0.02, Math.min(0.98, fy)),
  };
}

function evaluateZoomInstant(
  project: RecodmeProject,
  timeMs: number
): { scale: number; focusX: number; focusY: number } {
  const regions = project.zoomRegions;
  if (!regions || regions.length === 0) {
    return { scale: 1, focusX: 0.5, focusY: 0.5 };
  }

  const sorted = [...regions].sort((a, b) => a.startMs - b.startMs);
  const CONNECT_GAP_MS = 850;

  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    const gap = next.startMs - prev.endMs;
    if (gap > 0 && gap <= CONNECT_GAP_MS && timeMs > prev.endMs && timeMs < next.startMs) {
      const t = easeValue((timeMs - prev.endMs) / gap, 'glide');
      const pFocus = resolveRegionFocus(prev, project, prev.endMs);
      const nFocus = resolveRegionFocus(next, project, next.startMs);
      return {
        scale: prev.scale + (next.scale - prev.scale) * t,
        focusX: pFocus.fx + (nFocus.fx - pFocus.fx) * t,
        focusY: pFocus.fy + (nFocus.fy - pFocus.fy) * t,
      };
    }
  }

  let bestScale = 1;
  let bestFx = 0.5;
  let bestFy = 0.5;

  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    if (timeMs < r.startMs || timeMs > r.endMs) continue;

    const prev = i > 0 ? sorted[i - 1] : null;
    const next = i < sorted.length - 1 ? sorted[i + 1] : null;
    const connectedFromPrev = Boolean(prev && r.startMs - prev.endMs >= 0 && r.startMs - prev.endMs <= CONNECT_GAP_MS);
    const connectedToNext = Boolean(next && next.startMs - r.endMs >= 0 && next.startMs - r.endMs <= CONNECT_GAP_MS);

    const span = Math.max(100, r.endMs - r.startMs);
    const inDur = Math.min(span * 0.45, Math.max(80, r.inDurationMs || 400));
    const outDur = Math.min(span * 0.45, Math.max(80, r.outDurationMs || 440));
    const elapsed = timeMs - r.startMs;
    const remaining = r.endMs - timeMs;

    let strength = 1;
    if (!connectedFromPrev && elapsed < inDur) {
      strength = easeValue(elapsed / inDur, r.easing);
    } else if (!connectedToNext && remaining < outDur) {
      strength = easeValue(remaining / outDur, r.easing);
    }

    const { fx, fy } = resolveRegionFocus(r, project, timeMs);
    const s = 1 + (r.scale - 1) * strength;
    if (s > bestScale) {
      bestScale = s;
      bestFx = 0.5 + (fx - 0.5) * strength;
      bestFy = 0.5 + (fy - 0.5) * strength;
    }
  }

  return { scale: bestScale, focusX: bestFx, focusY: bestFy };
}

export function evaluateZoomState(
  project: RecodmeProject,
  timeMs: number
): { scale: number; focusX: number; focusY: number; zoomVelocity: number } {
  const curr = evaluateZoomInstant(project, timeMs);
  const prev = evaluateZoomInstant(project, Math.max(0, timeMs - 24));
  const dScale = Math.abs(curr.scale - prev.scale);
  const dPan = Math.hypot(curr.focusX - prev.focusX, curr.focusY - prev.focusY) * curr.scale;
  const zoomVelocity = Math.min(1, Math.max(0, dScale * 9 + dPan * 6 - 0.04));
  return { ...curr, zoomVelocity };
}

export function getDeviceChromeHeight(frame: DeviceFramePreset, scaleUnit: number): number {
  if (frame === 'macos-dark') return Math.round(34 * scaleUnit);
  if (frame === 'browser-minimal') return Math.round(42 * scaleUnit);
  if (frame === 'obsidian-bezel') return Math.round(12 * scaleUnit);
  if (frame === 'studio-phone') return Math.round(28 * scaleUnit);
  return 0;
}

export function getActiveWebcamLayout(project: RecodmeProject, timeMs: number): WebcamLayoutMode {
  for (const scene of project.webcamScenes) {
    if (timeMs >= scene.startMs && timeMs <= scene.endMs) return scene.layout;
  }
  return project.webcam.defaultLayout;
}

export interface NativeFrameRow {
  index: number;
  tMs: number;
  srcMs: number;
  zoomScale: number;
  camX: number;
  camY: number;
  skewX: number;
  skewY: number;
  blurPx: number;
  webcamLayout: number; // 0=hidden, 1=pip, 2=split, 3=fullscreen
  cursorVisible: boolean;
  cursorX: number;
  cursorY: number;
  cursorSway: number;
  cursorBounce: number;
  cursorAlpha: number;
}

function webcamLayoutCode(mode: WebcamLayoutMode): number {
  if (mode === 'pip') return 1;
  if (mode === 'split') return 2;
  if (mode === 'fullscreen') return 3;
  return 0;
}

/**
 * Generates exact per-frame camera, 3D tilt, motion-blur, webcam-layout, and smoothed-cursor rows
 * matching Compositor.ts 1:1 so the native D3D11 GPU renderer stays pixel-identical to preview.
 */
export function buildNativeFramePlan(
  project: RecodmeProject,
  width: number,
  height: number,
  fps: number,
  srcW: number,
  srcH: number,
  hasWebcam: boolean,
  options?: { useInOutRange?: boolean }
): NativeFrameRow[] {
  const timestamps = buildExportTimelineTimestamps(project, fps, options);
  const scaleUnit = height / 1080;
  const padPx = project.beautification.padding * scaleUnit;
  const chromeH = getDeviceChromeHeight(project.beautification.deviceFrame, scaleUnit);
  const srcAspect = Math.max(1, srcW) / Math.max(1, srcH);
  const downClicks = project.telemetry.clicks.filter((c) => c.kind === 'down');

  const rows: NativeFrameRow[] = new Array(timestamps.length);

  for (let i = 0; i < timestamps.length; i++) {
    const tMs = timestamps[i];
    const { sourceMs } = mapTimelineToSourceMs(project, tMs);
    const wcMode: WebcamLayoutMode = hasWebcam && project.webcam.enabled ? getActiveWebcamLayout(project, tMs) : 'hidden';
    const zoom = evaluateZoomState(project, tMs);

    const splitReserve = wcMode === 'split' ? width * 0.3 : 0;
    const availW = Math.max(64, width - padPx * 2 - splitReserve);
    const availH = Math.max(64, height - padPx * 2);
    const availVideoH = Math.max(64, availH - chromeH);
    let videoW = availW;
    let videoH = videoW / srcAspect;
    if (videoH > availVideoH) {
      videoH = availVideoH;
      videoW = videoH * srcAspect;
    }
    const frameW = videoW;
    const frameH = videoH + chromeH;
    const frameX = padPx + (availW - frameW) / 2;
    const frameY = padPx + (availH - frameH) / 2;
    const videoX = frameX;
    const videoY = frameY + chromeH;

    const maxShiftX = (width / 2) * Math.max(0, 1 - 1 / zoom.scale);
    const maxShiftY = (height / 2) * Math.max(0, 1 - 1 / zoom.scale);
    const desiredCamX = videoX + videoW * zoom.focusX;
    const desiredCamY = videoY + videoH * zoom.focusY;
    const camX = Math.max(width / 2 - maxShiftX, Math.min(width / 2 + maxShiftX, desiredCamX));
    const camY = Math.max(height / 2 - maxShiftY, Math.min(height / 2 + maxShiftY, desiredCamY));

    let skewX = 0;
    let skewY = 0;
    if (project.beautification.perspectiveTilt3D && zoom.scale > 1.02) {
      const tiltStrength = Math.min(1, (zoom.scale - 1) * 0.85);
      const normShiftX = maxShiftX > 1 ? (camX - width / 2) / maxShiftX : 0;
      const normShiftY = maxShiftY > 1 ? (camY - height / 2) / maxShiftY : 0;
      skewX = -normShiftX * 0.022 * tiltStrength;
      skewY = -normShiftY * 0.014 * tiltStrength;
    }

    const blurPx =
      project.beautification.zoomMotionBlur && zoom.zoomVelocity > 0.08
        ? zoom.zoomVelocity * 2.4 * scaleUnit
        : 0;

    let cursorVisible = false;
    let cursorX = 0.5;
    let cursorY = 0.5;
    let cursorSway = 0;
    let cursorBounce = 0;
    let cursorAlpha = 0;

    if (project.cursor.show) {
      const cs = getSmoothedCursor(project.telemetry.cursor, sourceMs, project.cursor.smoothing);
      if (cs && cs.visible) {
        const idleFade =
          project.cursor.hideIdleMs > 0 && cs.idleMs > project.cursor.hideIdleMs
            ? Math.max(0, 1 - (cs.idleMs - project.cursor.hideIdleMs) / 380)
            : 1;
        if (idleFade > 0.01) {
          cursorVisible = true;
          cursorX = cs.x;
          cursorY = cs.y;
          cursorSway = Math.max(-0.35, Math.min(0.35, cs.vx * 8.5 * project.cursor.sway));
          cursorAlpha = idleFade;
          if (project.cursor.clickBounce) {
            for (let ci = 0; ci < downClicks.length; ci++) {
              const dt = sourceMs - downClicks[ci].t;
              if (dt >= 0 && dt <= 190) {
                cursorBounce = Math.sin((dt / 190) * Math.PI);
                break;
              }
            }
          }
        }
      }
    }

    rows[i] = {
      index: i,
      tMs,
      srcMs: sourceMs,
      zoomScale: zoom.scale,
      camX,
      camY,
      skewX,
      skewY,
      blurPx,
      webcamLayout: webcamLayoutCode(wcMode),
      cursorVisible,
      cursorX,
      cursorY,
      cursorSway,
      cursorBounce,
      cursorAlpha,
    };
  }

  return rows;
}
