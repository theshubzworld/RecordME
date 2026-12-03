import React, { useEffect, useRef, useState } from 'react';
import { Check, Move, X } from 'lucide-react';

type DragMode =
  | null
  | 'draw'
  | 'move'
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_SIZE = 80;

export const RegionSelectorWindow: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const displayId = Number(params.get('displayId') || 0);
  const scaleFactor = Number(params.get('scale') || 1);

  const [box, setBox] = useState<Box>(() => {
    const w = Math.min(1120, Math.round(window.innerWidth * 0.68));
    const h = Math.min(630, Math.round(window.innerHeight * 0.68));
    return {
      x: Math.round((window.innerWidth - w) / 2),
      y: Math.round((window.innerHeight - h) / 2),
      width: w,
      height: h,
    };
  });

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    originBox: Box;
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    originBox: { x: 0, y: 0, width: 0, height: 0 },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') window.recodme.submitRegionSelection(null);
      if (e.key === 'Enter' && box.width >= MIN_SIZE && box.height >= MIN_SIZE) confirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box]);

  function startDrag(e: React.PointerEvent, mode: DragMode) {
    e.stopPropagation();
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      originBox: { ...box },
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d.mode) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const o = d.originBox;

    if (d.mode === 'draw') {
      const x = Math.max(0, Math.min(d.startX, e.clientX));
      const y = Math.max(0, Math.min(d.startY, e.clientY));
      const width = Math.min(vw - x, Math.abs(e.clientX - d.startX));
      const height = Math.min(vh - y, Math.abs(e.clientY - d.startY));
      setBox({ x, y, width, height });
      return;
    }

    if (d.mode === 'move') {
      const nx = Math.max(0, Math.min(vw - o.width, o.x + dx));
      const ny = Math.max(0, Math.min(vh - o.height, o.y + dy));
      setBox({ ...o, x: nx, y: ny });
      return;
    }

    let left = o.x;
    let top = o.y;
    let right = o.x + o.width;
    let bottom = o.y + o.height;

    if (d.mode.includes('w')) left = Math.max(0, Math.min(right - MIN_SIZE, o.x + dx));
    if (d.mode.includes('e')) right = Math.min(vw, Math.max(left + MIN_SIZE, o.x + o.width + dx));
    if (d.mode.includes('n')) top = Math.max(0, Math.min(bottom - MIN_SIZE, o.y + dy));
    if (d.mode.includes('s')) bottom = Math.min(vh, Math.max(top + MIN_SIZE, o.y + o.height + dy));

    setBox({ x: left, y: top, width: right - left, height: bottom - top });
  }

  function handlePointerUp() {
    dragRef.current.mode = null;
  }

  function applyPreset(w: number, h: number) {
    const cw = Math.min(w, window.innerWidth - 48);
    const ch = Math.min(h, window.innerHeight - 120);
    setBox({
      x: Math.round((window.innerWidth - cw) / 2),
      y: Math.round((window.innerHeight - ch) / 2),
      width: cw,
      height: ch,
    });
  }

  function confirm() {
    window.recodme.submitRegionSelection({
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.max(MIN_SIZE, Math.round(box.width)),
      height: Math.max(MIN_SIZE, Math.round(box.height)),
      viewportWidth: Math.max(1, Math.round(window.innerWidth)),
      viewportHeight: Math.max(1, Math.round(window.innerHeight)),
      displayId,
      scaleFactor,
    });
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rightEdge = Math.min(vw, box.x + box.width);
  const bottomEdge = Math.min(vh, box.y + box.height);

  return (
    <div
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('[data-region-ui]')) return;
        startDrag(e, 'draw');
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="fixed inset-0 bg-transparent cursor-crosshair select-none overflow-hidden"
    >
      {/* 4 Crisp Dark Backdrop Panels AROUND the cutout — always dark scrim in both Dark & Light themes! */}
      <div
        style={{ left: 0, top: 0, right: 0, height: Math.max(0, box.y) }}
        className="fixed bg-black/55 pointer-events-none"
      />
      <div
        style={{ left: 0, top: bottomEdge, right: 0, bottom: 0 }}
        className="fixed bg-black/55 pointer-events-none"
      />
      <div
        style={{ left: 0, top: box.y, width: Math.max(0, box.x), height: Math.max(0, box.height) }}
        className="fixed bg-black/55 pointer-events-none"
      />
      <div
        style={{ left: rightEdge, top: box.y, right: 0, height: Math.max(0, box.height) }}
        className="fixed bg-black/55 pointer-events-none"
      />

      {/* Top Floating Control Bar */}
      <div
        data-region-ui
        className="fixed top-5 left-1/2 -translate-x-1/2 flex items-center gap-2 px-4 py-2 rounded-full studio-glass shadow-studio z-30"
      >
        <span className="text-xs font-bold text-ambercore-400">Drag edges or draw new area</span>
        <div className="h-4 w-px bg-white/10" />
        <button
          onClick={() => applyPreset(1280, 720)}
          className="px-2.5 py-1 rounded-full text-xs font-semibold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 transition"
        >
          16:9 HD
        </button>
        <button
          onClick={() => applyPreset(540, 960)}
          className="px-2.5 py-1 rounded-full text-xs font-semibold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 transition"
        >
          9:16 Vertical
        </button>
        <button
          onClick={() => applyPreset(820, 820)}
          className="px-2.5 py-1 rounded-full text-xs font-semibold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 transition"
        >
          1:1 Square
        </button>
        <div className="h-4 w-px bg-white/10" />
        <button
          onClick={confirm}
          className="flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-ambercore-500 text-white font-extrabold text-xs hover:bg-ambercore-400 shadow-amberGlow transition"
        >
          <Check className="w-3.5 h-3.5" /> Confirm Area
        </button>
        <button
          onClick={() => window.recodme.submitRegionSelection(null)}
          title="Cancel (Esc)"
          className="p-1 rounded-full text-slate-400 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Crystal-Clear Cutout Frame with Drag-to-Move & 8 Resize Handles */}
      {box.width > 4 && box.height > 4 && (
        <div
          data-region-ui
          onPointerDown={(e) => startDrag(e, 'move')}
          style={{
            left: box.x,
            top: box.y,
            width: box.width,
            height: box.height,
          }}
          className="fixed z-20 border-2 border-ambercore-400 rounded-md cursor-move bg-transparent"
        >
          {/* Live Size + Move Hint Pill */}
          <div className="absolute -top-9 left-0 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-obsidian-900/95 border border-ambercore-500/70 shadow-studio pointer-events-none">
            <Move className="w-3 h-3 text-ambercore-400" />
            <span className="font-mono text-xs font-bold text-ambercore-300">
              {Math.round(box.width)} × {Math.round(box.height)} px
            </span>
          </div>

          {/* 4 Corner Handles */}
          <div
            onPointerDown={(e) => startDrag(e, 'nw')}
            className="absolute -top-2 -left-2 w-4 h-4 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nwse-resize shadow"
          />
          <div
            onPointerDown={(e) => startDrag(e, 'ne')}
            className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nesw-resize shadow"
          />
          <div
            onPointerDown={(e) => startDrag(e, 'sw')}
            className="absolute -bottom-2 -left-2 w-4 h-4 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nesw-resize shadow"
          />
          <div
            onPointerDown={(e) => startDrag(e, 'se')}
            className="absolute -bottom-2 -right-2 w-4 h-4 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nwse-resize shadow"
          />

          {/* 4 Edge Midpoint Handles */}
          <div
            onPointerDown={(e) => startDrag(e, 'n')}
            className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-10 h-3 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ns-resize"
          />
          <div
            onPointerDown={(e) => startDrag(e, 's')}
            className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-10 h-3 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ns-resize"
          />
          <div
            onPointerDown={(e) => startDrag(e, 'w')}
            className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-3 h-10 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ew-resize"
          />
          <div
            onPointerDown={(e) => startDrag(e, 'e')}
            className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-10 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ew-resize"
          />
        </div>
      )}
    </div>
  );
};
