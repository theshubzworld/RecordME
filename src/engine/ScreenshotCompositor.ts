import { resolveStudioGradient } from '../../shared/presets';
import type {
  DeviceFramePreset,
  ScreenshotAnnotation,
  ScreenshotProject,
} from '../../shared/types';

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenshotLayout {
  canvasW: number;
  canvasH: number;
  srcRect: RectBox;
  frameRect: RectBox;
  imageRect: RectBox;
  chromeH: number;
  radius: number;
  scaleUnit: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function getChromeHeight(frame: DeviceFramePreset, scaleUnit: number): number {
  if (frame === 'macos-dark') return Math.round(36 * scaleUnit);
  if (frame === 'browser-minimal') return Math.round(42 * scaleUnit);
  if (frame === 'studio-phone') return Math.round(28 * scaleUnit);
  return 0;
}

export function computeScreenshotLayout(
  shot: ScreenshotProject,
  rawW: number,
  rawH: number
): ScreenshotLayout {
  const w0 = Math.max(16, rawW || shot.width || 1280);
  const h0 = Math.max(16, rawH || shot.height || 720);

  const crop = shot.crop;
  const srcX = crop ? Math.max(0, Math.min(w0 - 16, Math.round(crop.x * w0))) : 0;
  const srcY = crop ? Math.max(0, Math.min(h0 - 16, Math.round(crop.y * h0))) : 0;
  const srcW = crop ? Math.max(16, Math.min(w0 - srcX, Math.round(crop.width * w0))) : w0;
  const srcH = crop ? Math.max(16, Math.min(h0 - srcY, Math.round(crop.height * h0))) : h0;

  const scaleUnit = Math.max(0.65, Math.min(2.2, Math.max(srcW, srcH) / 1080));
  const b = shot.beautification;

  if (!b.enabled) {
    return {
      canvasW: srcW,
      canvasH: srcH,
      srcRect: { x: srcX, y: srcY, w: srcW, h: srcH },
      frameRect: { x: 0, y: 0, w: srcW, h: srcH },
      imageRect: { x: 0, y: 0, w: srcW, h: srcH },
      chromeH: 0,
      radius: 0,
      scaleUnit,
    };
  }

  const chromeH = getChromeHeight(b.deviceFrame, scaleUnit);
  const pad = Math.round(b.padding * scaleUnit);
  const frameW = srcW;
  const frameH = srcH + chromeH;

  let canvasW = frameW + pad * 2;
  let canvasH = frameH + pad * 2;

  if (b.aspectRatio !== 'native') {
    const targetRatio =
      b.aspectRatio === '16:9'
        ? 16 / 9
        : b.aspectRatio === '9:16'
          ? 9 / 16
          : b.aspectRatio === '1:1'
            ? 1
            : 4 / 3;
    const curRatio = canvasW / Math.max(1, canvasH);
    if (curRatio < targetRatio) {
      canvasW = Math.round(canvasH * targetRatio);
    } else {
      canvasH = Math.round(canvasW / targetRatio);
    }
  }

  const frameX = Math.round((canvasW - frameW) / 2);
  const frameY = Math.round((canvasH - frameH) / 2);

  return {
    canvasW,
    canvasH,
    srcRect: { x: srcX, y: srcY, w: srcW, h: srcH },
    frameRect: { x: frameX, y: frameY, w: frameW, h: frameH },
    imageRect: { x: frameX, y: frameY + chromeH, w: srcW, h: srcH },
    chromeH,
    radius: Math.round(b.borderRadius * scaleUnit),
    scaleUnit,
  };
}

function drawShotBackground(ctx: CanvasRenderingContext2D, width: number, height: number, shot: ScreenshotProject) {
  const b = shot.beautification;
  if (b.backgroundType === 'solid') {
    ctx.fillStyle = b.solidColor || '#F4F5F8';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const preset = resolveStudioGradient(b.gradientId);
  const rad = ((preset.angle || 135) * Math.PI) / 180;
  const gx = Math.cos(rad) * width;
  const gy = Math.sin(rad) * height;
  const grad = ctx.createLinearGradient(
    width / 2 - gx / 2,
    height / 2 - gy / 2,
    width / 2 + gx / 2,
    height / 2 + gy / 2
  );
  preset.stops.forEach((col, i) => {
    grad.addColorStop(i / Math.max(1, preset.stops.length - 1), col || '#0F1021');
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Render organic multi-orb mesh depth when Mesh / Aurora mode is active
  if (b.backgroundType === 'aurora' && preset.meshOrbs.length > 0) {
    ctx.save();
    const maxDim = Math.max(width, height);
    for (const orb of preset.meshOrbs) {
      const cx = width * orb.x;
      const cy = height * orb.y;
      const r = maxDim * orb.r;
      const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, orb.color);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = orb.alpha;
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }
}

function drawShotChrome(
  ctx: CanvasRenderingContext2D,
  frame: DeviceFramePreset,
  fx: number,
  fy: number,
  fw: number,
  fh: number,
  chromeH: number,
  radius: number,
  title: string,
  scaleUnit: number
) {
  if (frame === 'none') return;
  if (frame === 'macos-dark' || frame === 'browser-minimal') {
    ctx.save();
    ctx.fillStyle = frame === 'macos-dark' ? '#161922' : '#11131B';
    ctx.fillRect(fx, fy, fw, chromeH);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(fx, fy + chromeH - 1, fw, 1);

    const dotY = fy + chromeH / 2;
    const dotR = Math.max(3.5, 5.2 * scaleUnit);
    const colors = ['#FF5F56', '#FFBD2E', '#27C93F'];
    colors.forEach((c, idx) => {
      ctx.beginPath();
      ctx.arc(fx + 18 * scaleUnit + idx * 18 * scaleUnit, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
    });

    if (frame === 'browser-minimal') {
      const barW = Math.min(fw * 0.44, 340 * scaleUnit);
      const barH = 22 * scaleUnit;
      const barX = fx + (fw - barW) / 2;
      const barY = fy + (chromeH - barH) / 2;
      drawRoundedRect(ctx, barX, barY, barW, barH, 6 * scaleUnit);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(226,232,240,0.72)';
    ctx.font = `600 ${Math.round(12 * scaleUnit)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title || 'Recordme Capture', fx + fw / 2, dotY);
    ctx.restore();
  } else if (frame === 'obsidian-bezel') {
    ctx.save();
    drawRoundedRect(ctx, fx, fy, fw, fh, radius);
    ctx.strokeStyle = 'rgba(139, 110, 255, 0.65)';
    ctx.lineWidth = Math.max(2, 3 * scaleUnit);
    ctx.stroke();
    ctx.restore();
  } else if (frame === 'studio-phone') {
    ctx.save();
    ctx.fillStyle = '#0A0B0F';
    ctx.fillRect(fx, fy, fw, chromeH);
    const pillW = Math.min(fw * 0.28, 96 * scaleUnit);
    const pillH = 12 * scaleUnit;
    drawRoundedRect(ctx, fx + (fw - pillW) / 2, fy + (chromeH - pillH) / 2, pillW, pillH, pillH / 2);
    ctx.fillStyle = '#1E2230';
    ctx.fill();
    ctx.restore();
  }
}

let shotScratch: HTMLCanvasElement | null = null;
function getShotScratch(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!shotScratch) shotScratch = document.createElement('canvas');
  if (shotScratch.width !== w || shotScratch.height !== h) {
    shotScratch.width = w;
    shotScratch.height = h;
  }
  return shotScratch;
}

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  imgRect: RectBox
) {
  if (pts.length === 0) return;
  const toX = (nx: number) => imgRect.x + nx * imgRect.w;
  const toY = (ny: number) => imgRect.y + ny * imgRect.h;

  ctx.beginPath();
  if (pts.length === 1) {
    const px = toX(pts[0].x);
    const py = toY(pts[0].y);
    ctx.moveTo(px, py);
    ctx.lineTo(px + 0.5, py + 0.5);
    ctx.stroke();
    return;
  }

  ctx.moveTo(toX(pts[0].x), toY(pts[0].y));
  for (let i = 1; i < pts.length - 1; i++) {
    const cx = toX(pts[i].x);
    const cy = toY(pts[i].y);
    const mx = (cx + toX(pts[i + 1].x)) / 2;
    const my = (cy + toY(pts[i + 1].y)) / 2;
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(toX(last.x), toY(last.y));
  ctx.stroke();
}

function drawAnnotationItem(
  ctx: CanvasRenderingContext2D,
  ann: ScreenshotAnnotation,
  imgRect: RectBox,
  scaleUnit: number
) {
  const ix = imgRect.x;
  const iy = imgRect.y;
  const iw = imgRect.w;
  const ih = imgRect.h;

  ctx.save();
  if (ann.type === 'redact') {
    const x = ix + ann.x * iw;
    const y = iy + ann.y * ih;
    const w = Math.max(4, ann.width * iw);
    const h = Math.max(4, ann.height * ih);

    if (ann.mode === 'blackout') {
      drawRoundedRect(ctx, x, y, w, h, 6 * scaleUnit);
      ctx.fillStyle = ann.fillColor || '#0B0B0F';
      ctx.fill();
    } else if (ann.mode === 'pixelate') {
      const block = Math.max(4, Math.round((ann.strength || 12) * scaleUnit));
      const smallW = Math.max(2, Math.round(w / block));
      const smallH = Math.max(2, Math.round(h / block));
      const scratch = getShotScratch(smallW, smallH);
      drawRoundedRect(ctx, x, y, w, h, 6 * scaleUnit);
      ctx.clip();
      if (scratch) {
        const sctx = scratch.getContext('2d');
        if (sctx) {
          sctx.imageSmoothingEnabled = true;
          sctx.clearRect(0, 0, smallW, smallH);
          sctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, smallW, smallH);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(scratch, 0, 0, smallW, smallH, x, y, w, h);
          ctx.imageSmoothingEnabled = true;
        }
      }
    } else {
      // Flicker-free scratch-canvas Gaussian blur strictly clipped to (x, y, w, h)
      const blurPx = Math.max(4, Math.round((ann.strength || 18) * scaleUnit));
      const pad = Math.min(48, blurPx * 2);
      const sx = Math.max(0, Math.floor(x - pad));
      const sy = Math.max(0, Math.floor(y - pad));
      const sw = Math.max(2, Math.min(ctx.canvas.width - sx, Math.ceil(w + pad * 2)));
      const sh = Math.max(2, Math.min(ctx.canvas.height - sy, Math.ceil(h + pad * 2)));
      const scratch = getShotScratch(sw, sh);
      drawRoundedRect(ctx, x, y, w, h, 6 * scaleUnit);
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
      ctx.fillStyle = 'rgba(12, 14, 20, 0.08)';
      ctx.fillRect(x, y, w, h);
    }
  } else if (ann.type === 'pen' || ann.type === 'highlighter') {
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scaleUnit);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Use translucent source-over (NOT multiply!) so Highlighter is clearly visible on BOTH dark terminals and light pages
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = ann.type === 'highlighter' ? (ann.opacity ?? 0.44) : (ann.opacity ?? 1);
    drawSmoothStroke(ctx, ann.points, imgRect);
  } else if (ann.type === 'line' || ann.type === 'arrow') {
    const x1 = ix + ann.x1 * iw;
    const y1 = iy + ann.y1 * ih;
    const x2 = ix + ann.x2 * iw;
    const y2 = iy + ann.y2 * ih;
    const lw = Math.max(2, ann.strokeWidth * scaleUnit);

    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const hasCurve = typeof ann.cx === 'number' && typeof ann.cy === 'number';
    const cpx = hasCurve ? ix + ann.cx! * iw : (x1 + x2) / 2;
    const cpy = hasCurve ? iy + ann.cy! * ih : (y1 + y2) / 2;

    const angle = Math.atan2(y2 - (hasCurve ? cpy : y1), x2 - (hasCurve ? cpx : x1));
    const headLen = Math.max(14 * scaleUnit, lw * 4.0);
    const tipInset = ann.type === 'arrow' ? headLen * 0.55 : 0;
    const endX = x2 - Math.cos(angle) * tipInset;
    const endY = y2 - Math.sin(angle) * tipInset;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (hasCurve) ctx.quadraticCurveTo(cpx, cpy, endX, endY);
    else ctx.lineTo(endX, endY);
    ctx.stroke();

    if (ann.type === 'arrow') {
      const spread = Math.PI / 6.2;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - spread), y2 - headLen * Math.sin(angle - spread));
      ctx.lineTo(x2 - headLen * 0.72 * Math.cos(angle), y2 - headLen * 0.72 * Math.sin(angle));
      ctx.lineTo(x2 - headLen * Math.cos(angle + spread), y2 - headLen * Math.sin(angle + spread));
      ctx.closePath();
      ctx.fill();
    }
  } else if (ann.type === 'rect') {
    const x = ix + ann.x * iw;
    const y = iy + ann.y * ih;
    const w = ann.width * iw;
    const h = ann.height * ih;
    const rad = (ann.cornerRadius ?? 8) * scaleUnit;
    drawRoundedRect(ctx, x, y, w, h, rad);
    if (ann.fillColor && ann.fillColor !== 'transparent') {
      ctx.fillStyle = ann.fillColor;
      ctx.fill();
    }
    if (ann.strokeWidth > 0) {
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scaleUnit);
      ctx.stroke();
    }
  } else if (ann.type === 'ellipse') {
    const cx = ix + (ann.x + ann.width / 2) * iw;
    const cy = iy + (ann.y + ann.height / 2) * ih;
    const rx = Math.max(2, (ann.width * iw) / 2);
    const ry = Math.max(2, (ann.height * ih) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (ann.fillColor && ann.fillColor !== 'transparent') {
      ctx.fillStyle = ann.fillColor;
      ctx.fill();
    }
    if (ann.strokeWidth > 0) {
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scaleUnit);
      ctx.stroke();
    }
  } else if (ann.type === 'text') {
    const x = ix + ann.x * iw;
    const y = iy + ann.y * ih;
    const fontSize = Math.max(12, Math.round((ann.fontSize || 26) * scaleUnit));
    const weight = ann.bold === false ? '600' : '800';
    ctx.font = `${weight} ${fontSize}px "Plus Jakarta Sans", "Inter", system-ui, sans-serif`;
    const lines = (ann.text || 'Text').split('\n');
    const lineH = fontSize * 1.28;
    const maxW = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width), fontSize * 1.5);
    const padX = Math.round(12 * scaleUnit);
    const padY = Math.round(7 * scaleUnit);
    const boxW = maxW + padX * 2;
    const boxH = lines.length * lineH + padY * 2;

    if (ann.backgroundColor && ann.backgroundColor !== 'transparent') {
      ctx.shadowColor = 'rgba(0,0,0,0.32)';
      ctx.shadowBlur = 12 * scaleUnit;
      ctx.shadowOffsetY = 4 * scaleUnit;
      drawRoundedRect(ctx, x, y, boxW, boxH, 9 * scaleUnit);
      ctx.fillStyle = ann.backgroundColor;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }

    ctx.fillStyle = ann.color || '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((line, idx) => {
      ctx.fillText(line, x + padX, y + padY + idx * lineH + fontSize * 0.12);
    });
  } else if (ann.type === 'step') {
    const cx = ix + ann.x * iw;
    const cy = iy + ann.y * ih;
    const r = Math.max(12, Math.round((ann.size || 20) * scaleUnit));
    ctx.shadowColor = 'rgba(0,0,0,0.38)';
    ctx.shadowBlur = 10 * scaleUnit;
    ctx.shadowOffsetY = 3 * scaleUnit;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = ann.color || '#8B6EFF';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineWidth = Math.max(2, 2.5 * scaleUnit);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.stroke();

    ctx.fillStyle = ann.textColor || '#FFFFFF';
    ctx.font = `800 ${Math.round(r * 1.1)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(ann.number), cx, cy + 0.5 * scaleUnit);
  }
  ctx.restore();
}

export function renderScreenshotFrame(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  shot: ScreenshotProject,
  previewAnn?: ScreenshotAnnotation | null
): ScreenshotLayout {
  const rawW = img instanceof HTMLImageElement ? img.naturalWidth || shot.width : img.width;
  const rawH = img instanceof HTMLImageElement ? img.naturalHeight || shot.height : img.height;
  const layout = computeScreenshotLayout(shot, rawW, rawH);

  if (ctx.canvas.width !== layout.canvasW || ctx.canvas.height !== layout.canvasH) {
    ctx.canvas.width = layout.canvasW;
    ctx.canvas.height = layout.canvasH;
  }

  ctx.clearRect(0, 0, layout.canvasW, layout.canvasH);
  const b = shot.beautification;

  if (b.enabled) {
    drawShotBackground(ctx, layout.canvasW, layout.canvasH, shot);

    // Outer drop shadow card
    ctx.save();
    if (b.shadowIntensity > 0.01 && b.padding > 2) {
      ctx.shadowColor = `rgba(0, 0, 0, ${(0.62 * b.shadowIntensity).toFixed(2)})`;
      ctx.shadowBlur = 48 * layout.scaleUnit * b.shadowIntensity;
      ctx.shadowOffsetY = 20 * layout.scaleUnit * b.shadowIntensity;
    }
    drawRoundedRect(ctx, layout.frameRect.x, layout.frameRect.y, layout.frameRect.w, layout.frameRect.h, layout.radius);
    ctx.fillStyle = '#090A0E';
    ctx.fill();
    ctx.restore();

    // Clip card
    ctx.save();
    drawRoundedRect(ctx, layout.frameRect.x, layout.frameRect.y, layout.frameRect.w, layout.frameRect.h, layout.radius);
    ctx.clip();
  }

  // Draw cropped source screenshot
  ctx.drawImage(
    img,
    layout.srcRect.x,
    layout.srcRect.y,
    layout.srcRect.w,
    layout.srcRect.h,
    layout.imageRect.x,
    layout.imageRect.y,
    layout.imageRect.w,
    layout.imageRect.h
  );

  // Clip annotations strictly to imageRect so blur/paint/spotlight never spill into backdrop or chrome
  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.imageRect.x, layout.imageRect.y, layout.imageRect.w, layout.imageRect.h);
  ctx.clip();

  const allAnns = previewAnn ? [...shot.annotations, previewAnn] : shot.annotations;

  // 1. Privacy Redactions (Blur / Pixelate / Blackout) first so arrows/text can label over them cleanly
  for (const ann of allAnns) {
    if (ann.type === 'redact') drawAnnotationItem(ctx, ann, layout.imageRect, layout.scaleUnit);
  }

  // 2. Spotlight Focus Mask (dims everything outside spotlight rectangles)
  const spotlights = allAnns.filter((a): a is Extract<ScreenshotAnnotation, { type: 'spotlight' }> => a.type === 'spotlight');
  if (spotlights.length > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(layout.imageRect.x, layout.imageRect.y, layout.imageRect.w, layout.imageRect.h);
    for (const sp of spotlights) {
      const sx = layout.imageRect.x + sp.x * layout.imageRect.w;
      const sy = layout.imageRect.y + sp.y * layout.imageRect.h;
      const sw = Math.max(4, sp.width * layout.imageRect.w);
      const sh = Math.max(4, sp.height * layout.imageRect.h);
      const r = Math.min((sp.cornerRadius ?? 10) * layout.scaleUnit, Math.min(sw, sh) / 2);
      ctx.moveTo(sx + r, sy);
      ctx.arcTo(sx + sw, sy, sx + sw, sy + sh, r);
      ctx.arcTo(sx + sw, sy + sh, sx, sy + sh, r);
      ctx.arcTo(sx, sy + sh, sx, sy, r);
      ctx.arcTo(sx, sy, sx + sw, sy, r);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(7, 8, 14, 0.62)';
    ctx.fill('evenodd');

    for (const sp of spotlights) {
      const sx = layout.imageRect.x + sp.x * layout.imageRect.w;
      const sy = layout.imageRect.y + sp.y * layout.imageRect.h;
      const sw = Math.max(4, sp.width * layout.imageRect.w);
      const sh = Math.max(4, sp.height * layout.imageRect.h);
      drawRoundedRect(ctx, sx, sy, sw, sh, (sp.cornerRadius ?? 10) * layout.scaleUnit);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = Math.max(1.5, 2 * layout.scaleUnit);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Highlighters
  for (const ann of allAnns) {
    if (ann.type === 'highlighter') drawAnnotationItem(ctx, ann, layout.imageRect, layout.scaleUnit);
  }

  // 4. Pen, Shapes, Lines, Arrows, Text, Step Badges (in user drawing order)
  for (const ann of allAnns) {
    if (ann.type !== 'redact' && ann.type !== 'spotlight' && ann.type !== 'highlighter') {
      drawAnnotationItem(ctx, ann, layout.imageRect, layout.scaleUnit);
    }
  }

  ctx.restore(); // end imageRect clip

  if (b.enabled) {
    drawShotChrome(
      ctx,
      b.deviceFrame,
      layout.frameRect.x,
      layout.frameRect.y,
      layout.frameRect.w,
      layout.frameRect.h,
      layout.chromeH,
      layout.radius,
      b.deviceFrameTitle,
      layout.scaleUnit
    );
    ctx.restore(); // end rounded card clip
  }

  return layout;
}

/**
 * Normalized bounding box (0..1 relative to imageRect) for selection UI & Eraser hit-testing.
 */
export function getAnnotationNormalizedBounds(
  ann: ScreenshotAnnotation,
  imageRect: RectBox,
  scaleUnit: number
): { x: number; y: number; width: number; height: number } {
  if (ann.type === 'rect' || ann.type === 'ellipse' || ann.type === 'redact' || ann.type === 'spotlight') {
    return { x: ann.x, y: ann.y, width: ann.width, height: ann.height };
  }
  if (ann.type === 'arrow' || ann.type === 'line') {
    const xs = [ann.x1, ann.x2, ...(typeof ann.cx === 'number' ? [ann.cx] : [])];
    const ys = [ann.y1, ann.y2, ...(typeof ann.cy === 'number' ? [ann.cy] : [])];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { x: minX, y: minY, width: Math.max(0.015, maxX - minX), height: Math.max(0.015, maxY - minY) };
  }
  if (ann.type === 'pen' || ann.type === 'highlighter') {
    if (ann.points.length === 0) return { x: 0, y: 0, width: 0.02, height: 0.02 };
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of ann.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, width: Math.max(0.015, maxX - minX), height: Math.max(0.015, maxY - minY) };
  }
  if (ann.type === 'step') {
    const rPx = Math.max(12, Math.round((ann.size || 20) * scaleUnit));
    const rx = rPx / Math.max(1, imageRect.w);
    const ry = rPx / Math.max(1, imageRect.h);
    return { x: ann.x - rx, y: ann.y - ry, width: rx * 2, height: ry * 2 };
  }
  if (ann.type === 'text') {
    const fontSize = Math.max(12, Math.round((ann.fontSize || 26) * scaleUnit));
    const lines = (ann.text || 'Text').split('\n');
    const longest = Math.max(...lines.map((l: string) => l.length), 3);
    const wPx = longest * fontSize * 0.62 + 24 * scaleUnit;
    const hPx = lines.length * fontSize * 1.28 + 14 * scaleUnit;
    return {
      x: ann.x,
      y: ann.y,
      width: Math.min(1 - ann.x, wPx / Math.max(1, imageRect.w)),
      height: Math.min(1 - ann.y, hPx / Math.max(1, imageRect.h)),
    };
  }
  return { x: 0, y: 0, width: 0.05, height: 0.05 };
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestScreenshotAnnotation(
  ann: ScreenshotAnnotation,
  nx: number,
  ny: number,
  imageRect: RectBox,
  scaleUnit: number
): boolean {
  const iw = Math.max(1, imageRect.w);
  const ih = Math.max(1, imageRect.h);
  const px = nx * iw;
  const py = ny * ih;
  const baseTolPx = 12 * scaleUnit;

  if (ann.type === 'pen' || ann.type === 'highlighter') {
    const tolPx = Math.max(baseTolPx, ann.strokeWidth * scaleUnit * 0.65);
    for (let i = 0; i < ann.points.length; i++) {
      const a = ann.points[i];
      const b = ann.points[Math.min(ann.points.length - 1, i + 1)];
      if (distToSegment(px, py, a.x * iw, a.y * ih, b.x * iw, b.y * ih) <= tolPx) return true;
    }
    return false;
  }
  if (ann.type === 'arrow' || ann.type === 'line') {
    const tolPx = Math.max(baseTolPx, ann.strokeWidth * scaleUnit * 1.1);
    if (typeof ann.cx === 'number' && typeof ann.cy === 'number') {
      let prevX = ann.x1 * iw;
      let prevY = ann.y1 * ih;
      for (let i = 1; i <= 12; i++) {
        const t = i / 12;
        const inv = 1 - t;
        const x = (inv * inv * ann.x1 + 2 * inv * t * ann.cx + t * t * ann.x2) * iw;
        const y = (inv * inv * ann.y1 + 2 * inv * t * ann.cy + t * t * ann.y2) * ih;
        if (distToSegment(px, py, prevX, prevY, x, y) <= tolPx) return true;
        prevX = x;
        prevY = y;
      }
      return false;
    }
    return distToSegment(px, py, ann.x1 * iw, ann.y1 * ih, ann.x2 * iw, ann.y2 * ih) <= tolPx;
  }
  const b = getAnnotationNormalizedBounds(ann, imageRect, scaleUnit);
  const padX = (6 * scaleUnit) / iw;
  const padY = (6 * scaleUnit) / ih;
  return nx >= b.x - padX && nx <= b.x + b.width + padX && ny >= b.y - padY && ny <= b.y + b.height + padY;
}
