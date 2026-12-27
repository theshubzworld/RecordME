import type {
  CursorStyleId,
  DeviceFramePreset,
  RecodmeProject,
  WebcamLayoutMode,
} from '../../shared/types';
import { resolveStudioGradient } from '../../shared/presets';
import {
  buildExportTimelineTimestamps,
  computeOutputDimensions,
  evaluateZoomState,
  getActiveWebcamLayout,
  getClipTimelineSlots,
  getDeviceChromeHeight,
  getPlaybackRateAt,
  getSequenceDurationMs,
  getSmoothedCursor,
  isTimeTrimmed,
  mapTimelineToSourceMs,
  type ClipLayoutSlot,
} from '../../shared/exportPlan';

export {
  buildExportTimelineTimestamps,
  computeOutputDimensions,
  evaluateZoomState,
  getClipTimelineSlots,
  getPlaybackRateAt,
  getSequenceDurationMs,
  isTimeTrimmed,
  mapTimelineToSourceMs,
  type ClipLayoutSlot,
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.closePath();
}

let staticBgCacheCanvas: HTMLCanvasElement | null = null;
let staticBgCacheKey = '';

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  timeMs: number,
  customBgImage: HTMLImageElement | null
) {
  const { backgroundType, gradientId, solidColor, backgroundBlur, customImageDataUrl } = project.beautification;
  const canCache = backgroundType !== 'aurora' && typeof document !== 'undefined';
  if (canCache) {
    const imgLoaded = backgroundType === 'image' ? Boolean(customBgImage && customBgImage.complete) : true;
    const key = `${width}x${height}|${backgroundType}|${gradientId}|${solidColor}|${backgroundBlur}|${imgLoaded ? (customImageDataUrl?.length || 0) : 0}`;
    if (staticBgCacheCanvas && staticBgCacheKey === key) {
      ctx.drawImage(staticBgCacheCanvas, 0, 0);
      return;
    }
    const cache = staticBgCacheCanvas || document.createElement('canvas');
    if (cache.width !== width || cache.height !== height) {
      cache.width = width;
      cache.height = height;
    }
    const cctx = cache.getContext('2d');
    if (cctx) {
      drawBackgroundDirect(cctx, width, height, project, timeMs, customBgImage);
      staticBgCacheCanvas = cache;
      staticBgCacheKey = key;
      ctx.drawImage(cache, 0, 0);
      return;
    }
  }
  drawBackgroundDirect(ctx, width, height, project, timeMs, customBgImage);
}

function drawBackgroundDirect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  timeMs: number,
  customBgImage: HTMLImageElement | null
) {
  const { backgroundType, gradientId, solidColor, backgroundBlur } = project.beautification;
  ctx.save();

  if (backgroundType === 'solid') {
    ctx.fillStyle = solidColor || '#0C0E14';
    ctx.fillRect(0, 0, width, height);
  } else if (backgroundType === 'image' && customBgImage && customBgImage.complete) {
    if (backgroundBlur > 0) {
      ctx.filter = `blur(${backgroundBlur}px)`;
    }
    const imgRatio = customBgImage.naturalWidth / Math.max(1, customBgImage.naturalHeight);
    const canvasRatio = width / height;
    let dw = width;
    let dh = height;
    let dx = 0;
    let dy = 0;
    if (imgRatio > canvasRatio) {
      dh = height;
      dw = height * imgRatio;
      dx = (width - dw) / 2;
    } else {
      dw = width;
      dh = width / imgRatio;
      dy = (height - dh) / 2;
    }
    ctx.drawImage(customBgImage, dx, dy, dw, dh);
    ctx.filter = 'none';
  } else {
    const preset = resolveStudioGradient(gradientId);
    const rad = ((preset.angle || 135) * Math.PI) / 180;
    const gx = Math.cos(rad) * width;
    const gy = Math.sin(rad) * height;
    const grad = ctx.createLinearGradient(
      width / 2 - gx / 2,
      height / 2 - gy / 2,
      width / 2 + gx / 2,
      height / 2 + gy / 2
    );
    grad.addColorStop(0, preset.stops[0]);
    grad.addColorStop(0.55, preset.stops[1]);
    grad.addColorStop(1, preset.stops[2] || preset.stops[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    if (backgroundType === 'aurora' && preset.meshOrbs.length > 0) {
      const t = timeMs / 2400;
      const maxDim = Math.max(width, height);
      preset.meshOrbs.forEach((orb, idx) => {
        const phase = idx * 1.4;
        const cx = width * (orb.x + 0.08 * Math.sin(t + phase));
        const cy = height * (orb.y + 0.07 * Math.cos(t * 0.85 + phase));
        const r = maxDim * orb.r;
        const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        rg.addColorStop(0, orb.color);
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = orb.alpha;
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      });
    }
  }
  ctx.restore();
}

function drawDeviceChrome(
  ctx: CanvasRenderingContext2D,
  frame: DeviceFramePreset,
  x: number,
  y: number,
  w: number,
  h: number,
  chromeH: number,
  radius: number,
  title: string,
  scaleUnit: number
) {
  if (frame === 'none') return;
  ctx.save();

  if (frame === 'macos-dark' || frame === 'browser-minimal') {
    // Top bar
    ctx.fillStyle = frame === 'macos-dark' ? '#141720' : '#11141C';
    ctx.fillRect(x, y, w, chromeH);

    // Subtle divider
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, y + chromeH - 1, w, 1);

    // Traffic lights
    const dotR = 5.5 * scaleUnit;
    const dotY = y + chromeH / 2;
    const colors = ['#EF4444', '#F5C518', '#22C55E'];
    colors.forEach((c, idx) => {
      ctx.beginPath();
      ctx.arc(x + (18 + idx * 18) * scaleUnit, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
    });

    if (frame === 'browser-minimal') {
      // Address bar pill
      const pillW = Math.min(w * 0.44, 380 * scaleUnit);
      const pillH = chromeH * 0.56;
      const pillX = x + (w - pillW) / 2;
      const pillY = y + (chromeH - pillH) / 2;
      drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = 'rgba(248,250,252,0.68)';
      ctx.font = `500 ${Math.round(12 * scaleUnit)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title || 'recordme.app', x + w / 2, dotY);
    } else {
      ctx.fillStyle = 'rgba(248,250,252,0.58)';
      ctx.font = `600 ${Math.round(12 * scaleUnit)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title || 'Recordme Studio', x + w / 2, dotY);
    }
  } else if (frame === 'obsidian-bezel') {
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.strokeStyle = 'rgba(245, 197, 24, 0.35)';
    ctx.lineWidth = Math.max(2, 3 * scaleUnit);
    ctx.stroke();
  } else if (frame === 'studio-phone') {
    ctx.fillStyle = '#0B0D13';
    ctx.fillRect(x, y, w, chromeH);
    const pillW = 76 * scaleUnit;
    const pillH = 14 * scaleUnit;
    drawRoundedRect(ctx, x + (w - pillW) / 2, y + (chromeH - pillH) / 2, pillW, pillH, pillH / 2);
    ctx.fillStyle = '#1E222E';
    ctx.fill();
  }

  ctx.restore();
}

function drawCustomCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  style: CursorStyleId,
  scale: number,
  swayAngleRad: number,
  clickCompression: number,
  spotlightHalo: boolean,
  canvasW: number,
  canvasH: number
) {
  ctx.save();

  if (spotlightHalo) {
    const rad = Math.max(canvasW, canvasH) * 0.11 * scale;
    const grad = ctx.createRadialGradient(x, y, rad * 0.2, x, y, rad);
    grad.addColorStop(0, 'rgba(245, 197, 24, 0.24)');
    grad.addColorStop(0.65, 'rgba(245, 197, 24, 0.08)');
    grad.addColorStop(1, 'rgba(245, 197, 24, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.translate(x, y);
  ctx.rotate(swayAngleRad);
  const s = scale * (1 - clickCompression * 0.18);
  ctx.scale(s, s);

  // Soft shadow under cursor
  ctx.shadowColor = 'rgba(0,0,0,0.52)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;

  if (style === 'minimal-dot') {
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#F5C518';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#090A0E';
    ctx.stroke();
  } else if (style === 'glass-halo') {
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.22)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#F8FAFC';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#F5C518';
    ctx.fill();
  } else if (style === 'precision-cross') {
    ctx.strokeStyle = '#F5C518';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-12, 0); ctx.lineTo(-4, 0);
    ctx.moveTo(4, 0); ctx.lineTo(12, 0);
    ctx.moveTo(0, -12); ctx.lineTo(0, -4);
    ctx.moveTo(0, 4); ctx.lineTo(0, 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
  } else {
    // Vector arrow pointer variants: obsidian-gold, studio-classic, amber-pointer
    const fill =
      style === 'amber-pointer'
        ? '#F5C518'
        : style === 'studio-classic'
          ? '#F8FAFC'
          : '#0C0E14';
    const stroke =
      style === 'obsidian-gold'
        ? '#F5C518'
        : style === 'amber-pointer'
          ? '#0C0E14'
          : '#090A0E';

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 25);
    ctx.lineTo(6.2, 19.2);
    ctx.lineTo(10.8, 28);
    ctx.lineTo(14.5, 26);
    ctx.lineTo(10, 17.5);
    ctx.lineTo(18.2, 17.5);
    ctx.closePath();

    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }

  ctx.restore();
}

function drawKeystrokeHud(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  timeMs: number,
  scaleUnit: number
) {
  if (project.keystrokes.mode === 'off') return;
  const dur = project.keystrokes.displayDurationMs || 1400;
  const recent = project.telemetry.keys.filter((k) => {
    if (timeMs < k.t || timeMs > k.t + dur) return false;
    if (project.keystrokes.mode === 'shortcuts' && !k.isShortcut) return false;
    return true;
  });
  if (recent.length === 0) return;

  const active = recent[recent.length - 1];
  const age = timeMs - active.t;
  const fadeIn = Math.min(1, age / 140);
  const fadeOut = Math.min(1, (dur - age) / 260);
  const alpha = Math.max(0, Math.min(fadeIn, fadeOut));

  const tokens = active.combo.split(' + ');
  const kScale = project.keystrokes.scale * scaleUnit;
  const fontSize = Math.round(16 * kScale);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;

  const padX = 14 * kScale;
  const keyGap = 8 * kScale;
  const keyH = 38 * kScale;
  const widths = tokens.map((tok) => Math.max(34 * kScale, ctx.measureText(tok).width + padX * 2));
  const totalW = widths.reduce((a, b) => a + b, 0) + keyGap * (tokens.length - 1) + 24 * kScale;
  const boxH = keyH + 18 * kScale;

  let bx = (width - totalW) / 2;
  let by = height - boxH - 46 * scaleUnit;
  if (project.keystrokes.position === 'bottom-left') bx = 42 * scaleUnit;
  else if (project.keystrokes.position === 'bottom-right') bx = width - totalW - 42 * scaleUnit;
  else if (project.keystrokes.position === 'top-center') by = 38 * scaleUnit;

  // Slide up slightly on entry
  by += (1 - fadeIn) * 12 * scaleUnit;

  // Obsidian pill backing
  drawRoundedRect(ctx, bx, by, totalW, boxH, 16 * kScale);
  ctx.fillStyle = 'rgba(10, 12, 18, 0.88)';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 24;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(245, 197, 24, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  let cx = bx + 12 * kScale;
  const ky = by + 9 * kScale;
  tokens.forEach((tok, idx) => {
    const kw = widths[idx];
    const isMod = ['Ctrl', 'Shift', 'Alt', 'Win'].includes(tok);
    drawRoundedRect(ctx, cx, ky, kw, keyH, 9 * kScale);
    ctx.fillStyle = isMod ? 'rgba(245, 197, 24, 0.16)' : '#1B2030';
    ctx.fill();
    ctx.strokeStyle = isMod ? 'rgba(245, 197, 24, 0.65)' : 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = isMod ? '#FACC15' : '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tok, cx + kw / 2, ky + keyH / 2 + 0.5);
    cx += kw + keyGap;
  });

  ctx.restore();
}

function drawWebcamOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  webcamVideo: HTMLVideoElement | null,
  layout: WebcamLayoutMode,
  zoomScale: number,
  scaleUnit: number
) {
  if (!project.media.webcamFile || !project.webcam.enabled || !webcamVideo || webcamVideo.readyState < 2 || layout === 'hidden') return;
  if (layout === 'fullscreen') return; // handled as full canvas layer

  const vw = webcamVideo.videoWidth || 640;
  const vh = webcamVideo.videoHeight || 480;
  const reactFactor = project.webcam.reactToZoom && zoomScale > 1.05 ? Math.max(0.72, 1 / Math.sqrt(zoomScale)) : 1;

  let boxW = width * project.webcam.size * reactFactor;
  let boxH = project.webcam.roundness > 0.85 ? boxW : (boxW * vh) / vw;
  const margin = 34 * scaleUnit;
  let bx = width - boxW - margin;
  let by = height - boxH - margin;

  if (layout === 'split') {
    boxW = width * 0.28;
    boxH = height - project.beautification.padding * 2 * scaleUnit;
    bx = width - boxW - project.beautification.padding * scaleUnit;
    by = project.beautification.padding * scaleUnit;
  } else {
    if (project.webcam.corner === 'bottom-left') {
      bx = margin;
      by = height - boxH - margin;
    } else if (project.webcam.corner === 'top-left') {
      bx = margin;
      by = margin;
    } else if (project.webcam.corner === 'top-right') {
      bx = width - boxW - margin;
      by = margin;
    }
  }

  const radius = layout === 'split' ? project.beautification.borderRadius * scaleUnit : (Math.min(boxW, boxH) / 2) * project.webcam.roundness;

  ctx.save();
  // Drop shadow
  ctx.shadowColor = `rgba(0,0,0,${0.65 * project.webcam.shadow})`;
  ctx.shadowBlur = 32 * scaleUnit;
  ctx.shadowOffsetY = 12 * scaleUnit;
  drawRoundedRect(ctx, bx, by, boxW, boxH, radius);
  ctx.fillStyle = '#090A0E';
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.clip();

  // Cover-fit webcam frame
  const srcRatio = vw / vh;
  const dstRatio = boxW / boxH;
  let dw = boxW;
  let dh = boxH;
  let dx = bx;
  let dy = by;
  if (srcRatio > dstRatio) {
    dh = boxH;
    dw = boxH * srcRatio;
    dx = bx + (boxW - dw) / 2;
  } else {
    dw = boxW;
    dh = boxW / srcRatio;
    dy = by + (boxH - dh) / 2;
  }

  if (project.webcam.mirror) {
    ctx.translate(bx + boxW / 2, 0);
    ctx.scale(-1, 1);
    ctx.translate(-(bx + boxW / 2), 0);
  }
  ctx.drawImage(webcamVideo, dx, dy, dw, dh);

  // Soft edge background blur vignette when enabled
  if (project.webcam.backgroundBlur) {
    const cx = bx + boxW / 2;
    const cy = by + boxH / 2;
    const rg = ctx.createRadialGradient(cx, cy, Math.min(boxW, boxH) * 0.25, cx, cy, Math.max(boxW, boxH) * 0.58);
    rg.addColorStop(0, 'rgba(0,0,0,0)');
    rg.addColorStop(1, 'rgba(9, 10, 14, 0.52)');
    ctx.fillStyle = rg;
    ctx.fillRect(bx, by, boxW, boxH);
  }

  ctx.restore();

  // Crisp Owlio gold/subtle rim
  ctx.save();
  drawRoundedRect(ctx, bx, by, boxW, boxH, radius);
  ctx.strokeStyle = project.webcam.borderColor || 'rgba(245, 197, 24, 0.7)';
  ctx.lineWidth = Math.max(2, 3 * scaleUnit);
  ctx.stroke();
  ctx.restore();
}

let blurScratchCanvas: HTMLCanvasElement | null = null;
function getBlurScratch(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!blurScratchCanvas) blurScratchCanvas = document.createElement('canvas');
  if (blurScratchCanvas.width !== w || blurScratchCanvas.height !== h) {
    blurScratchCanvas.width = w;
    blurScratchCanvas.height = h;
  }
  return blurScratchCanvas;
}

function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  timeMs: number,
  scaleUnit: number
) {
  const active = project.annotations.filter((a) => timeMs >= a.startMs && timeMs <= a.endMs);
  for (const ann of active) {
    const x = ann.x * width;
    const y = ann.y * height;
    const w = ann.width * width;
    const h = ann.height * height;
    const span = Math.max(100, ann.endMs - ann.startMs);
    const fadeDur = Math.min(200, span * 0.25);
    const fadeIn = fadeDur > 1 ? Math.min(1, (timeMs - ann.startMs) / fadeDur) : 1;
    const fadeOut = fadeDur > 1 ? Math.min(1, (ann.endMs - timeMs) / fadeDur) : 1;
    const annAlpha = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
    if (annAlpha <= 0.01) continue;
    ctx.save();
    ctx.globalAlpha = annAlpha;
    if (ann.type === 'blur') {
      const blurPx = Math.max(6, Math.round((ann.blurStrength ?? 18) * scaleUnit));
      const pad = Math.min(48, blurPx * 2);
      const sx = Math.max(0, Math.floor(x - pad));
      const sy = Math.max(0, Math.floor(y - pad));
      const sw = Math.max(2, Math.min(width - sx, Math.ceil(w + pad * 2)));
      const sh = Math.max(2, Math.min(height - sy, Math.ceil(h + pad * 2)));

      // Copy ONLY the local patch into an offscreen scratch canvas first (avoids GPU self-draw flicker + 10x faster!)
      const scratch = getBlurScratch(sw, sh);
      drawRoundedRect(ctx, x, y, w, h, 10 * scaleUnit);
      ctx.clip();
      if (scratch) {
        const sctx = scratch.getContext('2d');
        if (sctx) {
          sctx.clearRect(0, 0, sw, sh);
          sctx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
          ctx.filter = `blur(${blurPx}px)`;
          ctx.drawImage(scratch, sx, sy, sw, sh);
          ctx.filter = 'none';
        }
      }
      ctx.fillStyle = 'rgba(12, 14, 20, 0.14)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = Math.max(1, 1.5 * scaleUnit);
      drawRoundedRect(ctx, x, y, w, h, 10 * scaleUnit);
      ctx.stroke();
    } else if (ann.type === 'text') {
      const showPill = ann.backgroundColor !== 'transparent';
      if (showPill) {
        drawRoundedRect(ctx, x, y, w, h, 12 * scaleUnit);
        ctx.fillStyle = ann.backgroundColor || 'rgba(12, 14, 20, 0.86)';
        ctx.fill();
        ctx.strokeStyle = ann.color || '#F5C518';
        ctx.lineWidth = 2 * scaleUnit;
        ctx.stroke();
      }
      const fSize = Math.max(12, Math.round((ann.fontSize || 24) * scaleUnit));
      ctx.font = `700 ${fSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const rawText = (ann.text || 'Callout').trim();
      const maxTextW = Math.max(30, w - 16 * scaleUnit);
      const words = rawText.split(/\s+/);
      const lines: string[] = [];
      let cur = '';
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (cur && ctx.measureText(test).width > maxTextW) {
          lines.push(cur);
          cur = word;
        } else {
          cur = test;
        }
      }
      if (cur) lines.push(cur);
      const lh = fSize * 1.22;
      const startY = y + h / 2 - ((lines.length - 1) * lh) / 2;
      if (!showPill) {
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 10 * scaleUnit;
        ctx.lineWidth = Math.max(2.5, fSize * 0.12);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      }
      ctx.fillStyle = ann.color || '#F8FAFC';
      lines.forEach((ln, idx) => {
        const ly = startY + idx * lh;
        if (!showPill) ctx.strokeText(ln, x + w / 2, ly);
        ctx.fillText(ln, x + w / 2, ly);
      });
    } else if (ann.type === 'arrow') {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const headLen = Math.max(10, Math.min(22, Math.min(w, h) * 0.24));
      const len = Math.max(12, Math.min(w, h) * 0.42 - headLen * 0.25);
      ctx.translate(cx, cy);
      ctx.rotate(((ann.arrowAngle ?? -35) * Math.PI) / 180);
      ctx.strokeStyle = ann.color || '#F5C518';
      ctx.fillStyle = ann.color || '#F5C518';
      ctx.lineWidth = Math.max(3.5, 5.5 * scaleUnit);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.lineTo(len - headLen * 0.45, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(len + headLen * 0.35, 0);
      ctx.lineTo(len - headLen * 0.65, -headLen * 0.55);
      ctx.lineTo(len - headLen * 0.65, headLen * 0.55);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawCaptions(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: RecodmeProject,
  timeMs: number,
  scaleUnit: number
) {
  if (!project.captions.enabled) return;
  const cue = project.captionCues.find((c) => !c.deleted && timeMs >= c.startMs && timeMs <= c.endMs);
  if (!cue) return;

  // Scale font cleanly for both 16:9 and vertical 9:16 reels so lyrics never clip
  const narrowFactor = width < height ? Math.max(0.68, width / (height * 0.72)) : 1;
  const fontSize = Math.max(18, Math.round(project.captions.fontSize * scaleUnit * narrowFactor));
  ctx.save();
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';

  const words =
    cue.words && cue.words.length > 0
      ? cue.words
      : cue.text
          .split(/\s+/)
          .filter(Boolean)
          .map((word, idx, arr) => ({
            word,
            startMs: cue.startMs + (idx / Math.max(1, arr.length)) * (cue.endMs - cue.startMs),
            endMs: cue.startMs + ((idx + 1) / Math.max(1, arr.length)) * (cue.endMs - cue.startMs),
          }));

  if (words.length === 0) {
    ctx.restore();
    return;
  }

  const spaceW = ctx.measureText(' ').width;
  const measured = words.map((w) => ({ ...w, width: ctx.measureText(w.word).width }));

  // Word-wrap into centered lines that fit comfortably inside 84% of canvas width
  const padX = Math.round(22 * scaleUnit * narrowFactor);
  const padY = Math.round(12 * scaleUnit * narrowFactor);
  const maxTextW = Math.max(120, width * 0.84 - padX * 2);
  const lines: (typeof measured)[] = [];
  let curLine: typeof measured = [];
  let curLineW = 0;

  for (const w of measured) {
    const nextW = curLine.length === 0 ? w.width : curLineW + spaceW + w.width;
    if (curLine.length > 0 && nextW > maxTextW) {
      lines.push(curLine);
      curLine = [w];
      curLineW = w.width;
    } else {
      curLine.push(w);
      curLineW = nextW;
    }
  }
  if (curLine.length > 0) lines.push(curLine);

  const lineH = Math.round(fontSize * 1.28);
  const widestLineW = Math.max(
    ...lines.map((ln) => ln.reduce((s, w) => s + w.width, 0) + spaceW * Math.max(0, ln.length - 1))
  );

  const boxW = Math.min(width * 0.9, widestLineW + padX * 2);
  const boxH = lines.length * lineH + padY * 2;
  const bx = (width - boxW) / 2;
  const by = Math.max(padY, height - boxH - height * project.captions.bottomOffset);

  const anim = project.captions.animation || 'karaoke';
  if (anim === 'fade') {
    const fadeIn = Math.min(1, (timeMs - cue.startMs) / 180);
    const fadeOut = Math.min(1, (cue.endMs - timeMs) / 180);
    ctx.globalAlpha = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
  }

  // 'pop' is clean Reels/Lyrics style (crisp stroke + shadow, no heavy pill box); others draw a frosted pill
  const showBox = anim !== 'pop' && project.captions.backgroundColor !== 'transparent';
  if (showBox) {
    drawRoundedRect(ctx, bx, by, boxW, boxH, 14 * scaleUnit);
    ctx.fillStyle = project.captions.backgroundColor || 'rgba(10, 12, 18, 0.80)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  lines.forEach((ln, lineIdx) => {
    const lnW = ln.reduce((s, w) => s + w.width, 0) + spaceW * Math.max(0, ln.length - 1);
    let wx = width / 2 - lnW / 2;
    const wy = by + padY + lineH * (lineIdx + 0.5);

    for (const w of ln) {
      const isActive = (anim === 'karaoke' || anim === 'pop') && timeMs >= w.startMs && timeMs <= w.endMs;
      const fillCol = isActive
        ? project.captions.highlightColor || '#FACC15'
        : project.captions.textColor || '#FFFFFF';

      ctx.save();
      if (isActive) {
        const cx = wx + w.width / 2;
        ctx.translate(cx, wy);
        ctx.scale(1.06, 1.06);
        ctx.translate(-cx, -wy);
      }
      ctx.textAlign = 'left';
      if (!showBox) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
        ctx.shadowBlur = Math.max(6, 12 * scaleUnit);
        ctx.shadowOffsetY = Math.max(2, 3 * scaleUnit);
        ctx.lineWidth = Math.max(3, fontSize * 0.14);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
        ctx.strokeText(w.word, wx, wy);
      }
      ctx.fillStyle = fillCol;
      ctx.fillText(w.word, wx, wy);
      ctx.restore();

      wx += w.width + spaceW;
    }
  });

  ctx.restore();
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeMs: number;
  project: RecodmeProject;
  screenVideo: HTMLVideoElement | null;
  webcamVideo: HTMLVideoElement | null;
  customBgImage: HTMLImageElement | null;
}

export function renderCompositeFrame({
  ctx,
  width,
  height,
  timeMs,
  project,
  screenVideo,
  webcamVideo,
  customBgImage,
}: RenderFrameParams) {
  const scaleUnit = height / 1080;

  // 1. Background
  drawBackground(ctx, width, height, project, timeMs, customBgImage);

  // Check if webcam scene is Full-Screen (only when an actual webcam file is loaded!)
  const hasReadyWebcam = Boolean(
    project.media.webcamFile && project.webcam.enabled && webcamVideo && webcamVideo.readyState >= 2
  );
  const webcamLayout = getActiveWebcamLayout(project, timeMs);
  if (webcamLayout === 'fullscreen' && hasReadyWebcam && webcamVideo) {
    const pad = project.beautification.padding * scaleUnit;
    const fx = pad;
    const fy = pad;
    const fw = width - pad * 2;
    const fh = height - pad * 2;
    const radius = project.beautification.borderRadius * scaleUnit;
    ctx.save();
    drawRoundedRect(ctx, fx, fy, fw, fh, radius);
    ctx.clip();
    if (project.webcam.mirror) {
      ctx.translate(fx + fw / 2, 0);
      ctx.scale(-1, 1);
      ctx.translate(-(fx + fw / 2), 0);
    }
    // Aspect-preserving cover-fit so webcam never stretches on 16:9 or 9:16
    const vw = webcamVideo.videoWidth || 640;
    const vh = webcamVideo.videoHeight || 480;
    const srcRatio = vw / Math.max(1, vh);
    const dstRatio = fw / Math.max(1, fh);
    let dw = fw;
    let dh = fh;
    let dx = fx;
    let dy = fy;
    if (srcRatio > dstRatio) {
      dh = fh;
      dw = fh * srcRatio;
      dx = fx + (fw - dw) / 2;
    } else {
      dw = fw;
      dh = fw / srcRatio;
      dy = fy + (fh - dh) / 2;
    }
    ctx.drawImage(webcamVideo, dx, dy, dw, dh);
    ctx.restore();
    drawAnnotations(ctx, width, height, project, timeMs, scaleUnit);
    drawCaptions(ctx, width, height, project, timeMs, scaleUnit);
    return;
  }

  // 2. Map timeline time -> original recording source time for telemetry (cursor, clicks, keystrokes)
  const { sourceMs } = mapTimelineToSourceMs(project, timeMs);
  const cursorState = getSmoothedCursor(project.telemetry.cursor, sourceMs, project.cursor.smoothing);
  const zoom = evaluateZoomState(project, timeMs);

  // 3. Exact aspect-preserving screen card geometry inside canvas (zero distortion / zero black bars!)
  const padPx = project.beautification.padding * scaleUnit;
  const splitReserve = webcamLayout === 'split' && hasReadyWebcam ? width * 0.3 : 0;
  const availW = Math.max(64, width - padPx * 2 - splitReserve);
  const availH = Math.max(64, height - padPx * 2);

  const srcW = screenVideo?.videoWidth || project.media.width || 1920;
  const srcH = screenVideo?.videoHeight || project.media.height || 1080;
  const chromeH = getDeviceChromeHeight(project.beautification.deviceFrame, scaleUnit);
  const srcAspect = srcW / Math.max(1, srcH);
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
  const radius = project.beautification.borderRadius * scaleUnit;

  // 4. Clamped Cinema Camera Transform (Zoom + Pan + Optional Subtle 3D Tilt — NEVER exposes empty edge voids!)
  ctx.save();
  const maxShiftX = (width / 2) * Math.max(0, 1 - 1 / zoom.scale);
  const maxShiftY = (height / 2) * Math.max(0, 1 - 1 / zoom.scale);
  const desiredCamX = videoX + videoW * zoom.focusX;
  const desiredCamY = videoY + videoH * zoom.focusY;
  const camX = Math.max(width / 2 - maxShiftX, Math.min(width / 2 + maxShiftX, desiredCamX));
  const camY = Math.max(height / 2 - maxShiftY, Math.min(height / 2 + maxShiftY, desiredCamY));

  ctx.translate(width / 2, height / 2);
  ctx.scale(zoom.scale, zoom.scale);

  // Subtle 3D perspective skew feel when zoomed & off-center
  if (project.beautification.perspectiveTilt3D && zoom.scale > 1.02) {
    const tiltStrength = Math.min(1, (zoom.scale - 1) * 0.85);
    const normShiftX = maxShiftX > 1 ? (camX - width / 2) / maxShiftX : 0;
    const normShiftY = maxShiftY > 1 ? (camY - height / 2) / maxShiftY : 0;
    const skewX = -normShiftX * 0.022 * tiltStrength;
    const skewY = -normShiftY * 0.014 * tiltStrength;
    ctx.transform(1, skewY, skewX, 1, 0, 0);
  }
  ctx.translate(-camX, -camY);

  // Velocity-proportional zoom motion blur (only during fast transitions; 0px crisp at peak zoom!)
  if (project.beautification.zoomMotionBlur && zoom.zoomVelocity > 0.08) {
    ctx.filter = `blur(${(zoom.zoomVelocity * 2.4 * scaleUnit).toFixed(2)}px)`;
  }

  // 5. Outer drop shadow for the video card
  ctx.save();
  if (project.beautification.shadowIntensity > 0.01 && padPx > 2) {
    ctx.shadowColor = `rgba(0, 0, 0, ${(0.72 * project.beautification.shadowIntensity).toFixed(2)})`;
    ctx.shadowBlur = 54 * scaleUnit * project.beautification.shadowIntensity;
    ctx.shadowOffsetY = 22 * scaleUnit * project.beautification.shadowIntensity;
  }
  drawRoundedRect(ctx, frameX, frameY, frameW, frameH, radius);
  ctx.fillStyle = '#090A0E';
  ctx.fill();
  ctx.restore();

  // 6. Clipped video + device chrome + cursor + click ripples
  ctx.save();
  drawRoundedRect(ctx, frameX, frameY, frameW, frameH, radius);
  ctx.clip();

  if (screenVideo && screenVideo.readyState >= 2) {
    ctx.drawImage(screenVideo, videoX, videoY, videoW, videoH);
  } else {
    // Stylized placeholder canvas when no video loaded yet
    ctx.fillStyle = '#0F121A';
    ctx.fillRect(videoX, videoY, videoW, videoH);
  }

  drawDeviceChrome(
    ctx,
    project.beautification.deviceFrame,
    frameX,
    frameY,
    frameW,
    frameH,
    chromeH,
    radius,
    project.beautification.deviceFrameTitle,
    scaleUnit
  );

  // Click effects (ripple / echo / spotlight) inside screen coordinates
  if (project.cursor.show && project.cursor.clickEffect !== 'none') {
    const clickDur = 520;
    const recentClicks = project.telemetry.clicks.filter(
      (c) => c.kind === 'down' && sourceMs >= c.t && sourceMs <= c.t + clickDur
    );
    for (const c of recentClicks) {
      const p = (sourceMs - c.t) / clickDur;
      const cx = videoX + c.x * videoW;
      const cy = videoY + c.y * videoH;
      const alpha = Math.pow(1 - p, 1.6);
      const col = project.cursor.clickEffectColor || '#F5C518';

      ctx.save();
      ctx.globalAlpha = alpha;
      if (project.cursor.clickEffect === 'ripple') {
        ctx.beginPath();
        ctx.arc(cx, cy, (10 + p * 54) * scaleUnit, 0, Math.PI * 2);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1.5, (4.5 * (1 - p)) * scaleUnit);
        ctx.stroke();
      } else if (project.cursor.clickEffect === 'echo') {
        for (const offset of [0, 0.18]) {
          const ep = Math.max(0, (p - offset) / (1 - offset));
          if (ep <= 0) continue;
          ctx.beginPath();
          ctx.arc(cx, cy, (8 + ep * 48) * scaleUnit, 0, Math.PI * 2);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.5 * scaleUnit;
          ctx.stroke();
        }
      } else if (project.cursor.clickEffect === 'spotlight') {
        const rad = (24 + p * 40) * scaleUnit;
        const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        rg.addColorStop(0, col);
        rg.addColorStop(1, 'rgba(245,197,24,0)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Smooth spring vector cursor with sway & auto-hide during inactivity
  if (project.cursor.show && cursorState && cursorState.visible) {
    const idleFade =
      project.cursor.hideIdleMs > 0 && cursorState.idleMs > project.cursor.hideIdleMs
        ? Math.max(0, 1 - (cursorState.idleMs - project.cursor.hideIdleMs) / 380)
        : 1;

    if (idleFade > 0.01) {
      const cx = videoX + cursorState.x * videoW;
      const cy = videoY + cursorState.y * videoH;
      const sway = Math.max(-0.35, Math.min(0.35, cursorState.vx * 8.5 * project.cursor.sway));

      // Click bounce punch
      let clickBounce = 0;
      if (project.cursor.clickBounce) {
        const latestDown = project.telemetry.clicks.find(
          (c) => c.kind === 'down' && sourceMs >= c.t && sourceMs <= c.t + 190
        );
        if (latestDown) {
          clickBounce = Math.sin(((sourceMs - latestDown.t) / 190) * Math.PI);
        }
      }

      ctx.save();
      ctx.globalAlpha = idleFade;
      drawCustomCursor(
        ctx,
        cx,
        cy,
        project.cursor.style,
        project.cursor.size * scaleUnit,
        sway,
        clickBounce,
        project.cursor.spotlightHalo,
        width,
        height
      );
      ctx.restore();
    }
  }

  // Crisp subtle glass border on video frame
  drawRoundedRect(ctx, frameX, frameY, frameW, frameH, radius);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = Math.max(1, 1.5 * scaleUnit);
  ctx.stroke();

  ctx.restore(); // end clip
  ctx.filter = 'none';
  ctx.restore(); // end camera transform

  // 7. Screen-space overlays (always crisp, never blurred by zoom): Annotations, Webcam, Keystroke HUD, Captions
  drawAnnotations(ctx, width, height, project, timeMs, scaleUnit);
  drawWebcamOverlay(ctx, width, height, project, webcamVideo, webcamLayout, zoom.scale, scaleUnit);
  drawKeystrokeHud(ctx, width, height, project, sourceMs, scaleUnit);
  drawCaptions(ctx, width, height, project, timeMs, scaleUnit);
}
