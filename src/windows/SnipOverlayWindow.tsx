import React, { useEffect, useRef } from 'react';
import type { DetectedWindowRect } from '../../shared/types';

interface SnipSession {
  img: HTMLImageElement;
  physWidth: number;
  physHeight: number;
  mode: 'copy' | 'paint' | 'ocr';
  windows: DetectedWindowRect[];
  // Offscreen copy for O(1) pixel RGB lookup inside the 4x magnifier loupe
  samplerCtx: CanvasRenderingContext2D | null;
}

function hitTestWindow(mx: number, my: number, windows: DetectedWindowRect[]): DetectedWindowRect | null {
  if (mx < 0 || my < 0 || windows.length === 0) return null;
  for (const w of windows) {
    if (mx >= w.x && mx <= w.x + w.width && my >= w.y && my <= w.y + w.height) {
      return w;
    }
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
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

export const SnipOverlayWindow: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionRef = useRef<SnipSession | null>(null);
  const mouseRef = useRef({ x: -1, y: -1 });
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; cx: number; cy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    cx: 0,
    cy: 0,
  });

  const redraw = () => {
    const canvas = canvasRef.current;
    const sess = sessionRef.current;
    if (!canvas || !sess) return;

    const dpr = window.devicePixelRatio || 1;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.round(vw * dpr);
    const ch = Math.round(vh * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Draw the frozen desktop screenshot edge-to-edge
    ctx.drawImage(sess.img, 0, 0, vw, vh);

    const drag = dragRef.current;
    const mx = mouseRef.current.x;
    const my = mouseRef.current.y;
    const accentHex = sess.mode === 'ocr' ? '#10B981' : '#8B6EFF';
    const accentRgba = sess.mode === 'ocr' ? 'rgba(16, 185, 129, 0.85)' : 'rgba(139, 110, 255, 0.85)';

    if (drag.active) {
      const rx = Math.min(drag.sx, drag.cx);
      const ry = Math.min(drag.sy, drag.cy);
      const rw = Math.abs(drag.cx - drag.sx);
      const rh = Math.abs(drag.cy - drag.sy);

      // 2. Subtle dark veil strictly OUTSIDE the selected box (inside is 100% un-dimmed!)
      ctx.fillStyle = 'rgba(7, 8, 14, 0.42)';
      ctx.beginPath();
      ctx.rect(0, 0, vw, vh);
      ctx.rect(rx, ry, rw, rh);
      ctx.fill('evenodd');

      // 3. Crisp accent selection border + white corner brackets
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 2;
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));

      const tick = Math.min(12, Math.max(5, Math.min(rw, rh) * 0.25));
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      // TL
      ctx.moveTo(rx, ry + tick);
      ctx.lineTo(rx, ry);
      ctx.lineTo(rx + tick, ry);
      // TR
      ctx.moveTo(rx + rw - tick, ry);
      ctx.lineTo(rx + rw, ry);
      ctx.lineTo(rx + rw, ry + tick);
      // BL
      ctx.moveTo(rx, ry + rh - tick);
      ctx.lineTo(rx, ry + rh);
      ctx.lineTo(rx + tick, ry + rh);
      // BR
      ctx.moveTo(rx + rw - tick, ry + rh);
      ctx.lineTo(rx + rw, ry + rh);
      ctx.lineTo(rx + rw, ry + rh - tick);
      ctx.stroke();

      // 4. Live physical dimensions pill above selection
      const pxW = Math.round((rw / Math.max(1, vw)) * sess.physWidth);
      const pxH = Math.round((rh / Math.max(1, vh)) * sess.physHeight);
      const dimLabel = sess.mode === 'ocr' ? `OCR • ${pxW} × ${pxH} px` : `${pxW} × ${pxH} px`;
      ctx.font = '700 12px "JetBrains Mono", Consolas, monospace';
      const tw = ctx.measureText(dimLabel).width;
      const pillW = tw + 18;
      const pillH = 24;
      const pillX = Math.max(8, Math.min(vw - pillW - 8, rx));
      const pillY = ry > 34 ? ry - pillH - 8 : ry + 8;

      drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 7);
      ctx.fillStyle = 'rgba(11, 11, 15, 0.9)';
      ctx.fill();
      ctx.strokeStyle = accentRgba;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#F4F4F8';
      ctx.textBaseline = 'middle';
      ctx.fillText(dimLabel, pillX + 9, pillY + pillH / 2 + 0.5);
    } else {
      const hoveredWin = hitTestWindow(mx, my, sess.windows);
      if (hoveredWin) {
        // Auto-detected Window Snap: dim strictly OUTSIDE the hovered window so it pops cleanly!
        ctx.fillStyle = 'rgba(7, 8, 14, 0.36)';
        ctx.beginPath();
        ctx.rect(0, 0, vw, vh);
        ctx.rect(hoveredWin.x, hoveredWin.y, hoveredWin.width, hoveredWin.height);
        ctx.fill('evenodd');

        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(
          hoveredWin.x + 1,
          hoveredWin.y + 1,
          Math.max(1, hoveredWin.width - 2),
          Math.max(1, hoveredWin.height - 2)
        );

        // Crisp white corner brackets on hovered window
        const tick = Math.min(16, Math.max(8, Math.min(hoveredWin.width, hoveredWin.height) * 0.12));
        const rx = hoveredWin.x;
        const ry = hoveredWin.y;
        const rw = hoveredWin.width;
        const rh = hoveredWin.height;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(rx, ry + tick);
        ctx.lineTo(rx, ry);
        ctx.lineTo(rx + tick, ry);
        ctx.moveTo(rx + rw - tick, ry);
        ctx.lineTo(rx + rw, ry);
        ctx.lineTo(rx + rw, ry + tick);
        ctx.moveTo(rx, ry + rh - tick);
        ctx.lineTo(rx, ry + rh);
        ctx.lineTo(rx + tick, ry + rh);
        ctx.moveTo(rx + rw - tick, ry + rh);
        ctx.lineTo(rx + rw, ry + rh);
        ctx.lineTo(rx + rw, ry + rh - tick);
        ctx.stroke();

        // Compact floating window badge (Title + size + Click to snap)
        const shortTitle =
          hoveredWin.title.length > 34 ? `${hoveredWin.title.slice(0, 33)}…` : hoveredWin.title;
        const pxW = Math.round((hoveredWin.width / Math.max(1, vw)) * sess.physWidth);
        const pxH = Math.round((hoveredWin.height / Math.max(1, vh)) * sess.physHeight);
        const winLabel = `${shortTitle}  •  ${pxW}×${pxH}  •  Click to snap`;
        ctx.font = '700 11px "Plus Jakarta Sans", system-ui, sans-serif';
        const ww = ctx.measureText(winLabel).width + 20;
        const wh = 24;
        const wx = Math.max(10, Math.min(vw - ww - 10, rx + 10));
        const wy = ry > 56 ? ry - wh - 8 : ry + 10;
        drawRoundedRect(ctx, wx, wy, ww, wh, 8);
        ctx.fillStyle = 'rgba(11, 11, 15, 0.92)';
        ctx.fill();
        ctx.strokeStyle = accentRgba;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.textBaseline = 'middle';
        ctx.fillText(winLabel, wx + 10, wy + wh / 2 + 0.5);
      } else {
        // Gentle dim over frozen screen before drag begins
        ctx.fillStyle = 'rgba(7, 8, 14, 0.22)';
        ctx.fillRect(0, 0, vw, vh);
      }

      // Full-screen ShareX precision crosshair lines
      if (mx >= 0 && my >= 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mx + 0.5, 0);
        ctx.lineTo(mx + 0.5, vh);
        ctx.moveTo(0, my + 0.5);
        ctx.lineTo(vw, my + 0.5);
        ctx.stroke();

        ctx.strokeStyle = accentRgba;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(mx + 0.5, 0);
        ctx.lineTo(mx + 0.5, vh);
        ctx.moveTo(0, my + 0.5);
        ctx.lineTo(vw, my + 0.5);
        ctx.stroke();
        ctx.restore();
      }

      // Ultra-minimal top-center hint pill (never gets in the way)
      const hint =
        sess.mode === 'ocr'
          ? 'OCR Extractor  •  Click window or drag around text  •  Esc / Right-click to cancel'
          : sess.mode === 'paint'
            ? 'Click window or drag custom area → Paint Studio  •  Esc / Right-click to cancel'
            : 'Click any window to snap  •  Or drag custom area  •  Shift+Release to paint  •  Esc to cancel';
      ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
      const hw = ctx.measureText(hint).width + 28;
      const hx = (vw - hw) / 2;
      const hy = 16;
      drawRoundedRect(ctx, hx, hy, hw, 30, 15);
      ctx.fillStyle = 'rgba(11, 11, 15, 0.9)';
      ctx.fill();
      ctx.strokeStyle = sess.mode === 'ocr' ? 'rgba(16, 185, 129, 0.65)' : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = sess.mode === 'ocr' ? '#6EE7B7' : '#E2E8F0';
      ctx.textBaseline = 'middle';
      ctx.fillText(hint, hx + 14, hy + 15.5);
    }

    // 5. ShareX-Style 4× Pixel Magnifier Loupe near cursor
    const lxRef = drag.active ? drag.cx : mx;
    const lyRef = drag.active ? drag.cy : my;
    if (lxRef >= 0 && lyRef >= 0) {
      const loupeSize = 124;
      const infoH = 34;
      const totalH = loupeSize + infoH;
      const offset = 22;
      const lx = lxRef + offset + loupeSize > vw - 10 ? lxRef - offset - loupeSize : lxRef + offset;
      const ly = lyRef + offset + totalH > vh - 10 ? lyRef - offset - totalH : lyRef + offset;

      const srcX = Math.round((lxRef / Math.max(1, vw)) * sess.physWidth);
      const srcY = Math.round((lyRef / Math.max(1, vh)) * sess.physHeight);
      const sampleSpan = 25; // 25x25 physical pixels zoomed ~5x into 124px

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      drawRoundedRect(ctx, lx, ly, loupeSize, totalH, 12);
      ctx.fillStyle = '#0B0B0F';
      ctx.fill();
      ctx.restore();

      // Clipped 4x pixel view
      ctx.save();
      drawRoundedRect(ctx, lx, ly, loupeSize, loupeSize, 12);
      ctx.clip();
      ctx.fillStyle = '#0B0B0F';
      ctx.fillRect(lx, ly, loupeSize, loupeSize);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        sess.img,
        srcX - Math.floor(sampleSpan / 2),
        srcY - Math.floor(sampleSpan / 2),
        sampleSpan,
        sampleSpan,
        lx,
        ly,
        loupeSize,
        loupeSize
      );
      ctx.imageSmoothingEnabled = true;

      // Center 1-pixel target reticle
      const cell = loupeSize / sampleSpan;
      const midX = lx + Math.floor(sampleSpan / 2) * cell;
      const midY = ly + Math.floor(sampleSpan / 2) * cell;
      ctx.strokeStyle = 'rgba(139, 110, 255, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx, midY + cell / 2);
      ctx.lineTo(lx + loupeSize, midY + cell / 2);
      ctx.moveTo(midX + cell / 2, ly);
      ctx.lineTo(midX + cell / 2, ly + loupeSize);
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(midX, midY, cell, cell);
      ctx.restore();

      // Bottom coordinate + live HEX readout bar
      let hex = '#000000';
      if (sess.samplerCtx && srcX >= 0 && srcY >= 0 && srcX < sess.physWidth && srcY < sess.physHeight) {
        try {
          const px = sess.samplerCtx.getImageData(srcX, srcY, 1, 1).data;
          hex = rgbToHex(px[0], px[1], px[2]);
        } catch {
          // ignore
        }
      }

      ctx.save();
      drawRoundedRect(ctx, lx, ly, loupeSize, totalH, 12);
      ctx.strokeStyle = 'rgba(139, 110, 255, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Swatch + HEX + coords
      drawRoundedRect(ctx, lx + 8, ly + loupeSize + 9, 14, 14, 4);
      ctx.fillStyle = hex;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = '700 10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = '#F4F4F8';
      ctx.textBaseline = 'top';
      ctx.fillText(hex, lx + 28, ly + loupeSize + 6);
      ctx.fillStyle = '#9494A6';
      ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
      ctx.fillText(`${srcX}, ${srcY}`, lx + 28, ly + loupeSize + 19);
      ctx.restore();
    }

    ctx.restore();
  };

  useEffect(() => {
    const unsub = window.recodme.onSnipStart(({ previewDataUrl, physWidth, physHeight, mode, windows }) => {
      dragRef.current = { active: false, sx: 0, sy: 0, cx: 0, cy: 0 };
      const img = new Image();
      img.onload = () => {
        // Prepare lightweight offscreen sampler for HEX color inside the 4x magnifier
        const sampler = document.createElement('canvas');
        sampler.width = physWidth;
        sampler.height = physHeight;
        const samplerCtx = sampler.getContext('2d', { willReadFrequently: true });
        samplerCtx?.drawImage(img, 0, 0, physWidth, physHeight);

        sessionRef.current = {
          img,
          physWidth,
          physHeight,
          mode: mode || 'copy',
          windows: Array.isArray(windows) ? windows : [],
          samplerCtx,
        };
        redraw();
        // Tell Electron main process the frozen frame is painted -> show window with ZERO blank flash!
        window.recodme.snipReady();
      };
      img.src = previewDataUrl;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dragRef.current.active = false;
        window.recodme.snipCancel();
      } else if (e.key === 'Enter' || e.key.toLowerCase() === 'f') {
        dragRef.current.active = false;
        window.recodme.snipCommit({ nx: 0, ny: 0, nw: 1, nh: 1, openEditor: e.shiftKey });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsub();
      window.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button === 2) {
      e.preventDefault();
      dragRef.current.active = false;
      window.recodme.snipCancel();
      return;
    }
    if (e.button !== 0) return;
    mouseRef.current = { x: e.clientX, y: e.clientY };
    dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    redraw();
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    mouseRef.current = { x: e.clientX, y: e.clientY };
    if (dragRef.current.active) {
      dragRef.current.cx = e.clientX;
      dragRef.current.cy = e.clientY;
    }
    redraw();
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragRef.current.active) return;
    const { sx, sy } = dragRef.current;
    const cx = e.clientX;
    const cy = e.clientY;
    dragRef.current.active = false;

    const rw = Math.abs(cx - sx);
    const rh = Math.abs(cy - sy);
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    if (rw < 6 && rh < 6) {
      // Single click on a highlighted app window → 1-click instant window snap!
      const clickedWin = sessionRef.current ? hitTestWindow(sx, sy, sessionRef.current.windows) : null;
      if (clickedWin && clickedWin.width >= 32 && clickedWin.height >= 32) {
        const nx = Math.max(0, Math.min(1, clickedWin.x / vw));
        const ny = Math.max(0, Math.min(1, clickedWin.y / vh));
        const nw = Math.max(0.01, Math.min(1 - nx, clickedWin.width / vw));
        const nh = Math.max(0.01, Math.min(1 - ny, clickedWin.height / vh));
        window.recodme.snipCommit({ nx, ny, nw, nh, openEditor: e.shiftKey });
        return;
      }
      redraw();
      return;
    }

    if (rw < 6 || rh < 6) {
      redraw();
      return;
    }

    const nx = Math.max(0, Math.min(1, Math.min(sx, cx) / vw));
    const ny = Math.max(0, Math.min(1, Math.min(sy, cy) / vh));
    const nw = Math.max(0.005, Math.min(1 - nx, rw / vw));
    const nh = Math.max(0.005, Math.min(1 - ny, rh / vh));

    // ShareX-instant release-to-capture! Zero Confirm button!
    window.recodme.snipCommit({ nx, ny, nw, nh, openEditor: e.shiftKey });
  }

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onContextMenu={(e) => {
        e.preventDefault();
        dragRef.current.active = false;
        window.recodme.snipCancel();
      }}
      className="fixed inset-0 w-screen h-screen block cursor-crosshair select-none"
    />
  );
};
