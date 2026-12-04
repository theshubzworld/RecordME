import React, { useEffect, useRef, useState } from 'react';
import { AppWindow, Check, Maximize2, Move, X } from 'lucide-react';
import type { DetectedWindowRect } from '../../shared/types';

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
const LAST_BOX_KEY = 'recordme_last_region_box_v1';

function loadInitialBox(): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  try {
    const raw = localStorage.getItem(LAST_BOX_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Box>;
      if (
        typeof saved.x === 'number' &&
        typeof saved.y === 'number' &&
        typeof saved.width === 'number' &&
        typeof saved.height === 'number' &&
        saved.width >= MIN_SIZE &&
        saved.height >= MIN_SIZE
      ) {
        const width = Math.min(vw, Math.max(MIN_SIZE, Math.round(saved.width)));
        const height = Math.min(vh, Math.max(MIN_SIZE, Math.round(saved.height)));
        const x = Math.max(0, Math.min(vw - width, Math.round(saved.x)));
        const y = Math.max(0, Math.min(vh - height, Math.round(saved.y)));
        return { x, y, width, height };
      }
    }
  } catch {
    // ignore invalid saved box
  }
  const w = Math.min(1120, Math.round(vw * 0.68));
  const h = Math.min(630, Math.round(vh * 0.68));
  return {
    x: Math.round((vw - w) / 2),
    y: Math.round((vh - h) / 2),
    width: w,
    height: h,
  };
}

export const RegionSelectorWindow: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const displayId = Number(params.get('displayId') || 0);
  const scaleFactor = Number(params.get('scale') || 1);
  const autoRecord = params.get('autoRecord') === '1';
  const frozenMode = params.get('frozen') === '1';

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  const [box, setBox] = useState<Box>(() => loadInitialBox());
  // Freeze-frame backdrop: the real screen captured at hotkey time, shown behind the dim + selection so the
  // area is always visible (YouTube / hardware-overlay video / fullscreen apps never show a blank white hole).
  const [backdrop, setBackdrop] = useState<string | null>(null);
  const [detectedWindows, setDetectedWindows] = useState<DetectedWindowRect[]>([]);
  const [windowSnapMode, setWindowSnapMode] = useState(false);
  const [hoveredWindow, setHoveredWindow] = useState<DetectedWindowRect | null>(null);

  useEffect(() => {
    window.recodme
      .getRegionDetectedWindows?.()
      .then((list) => {
        if (Array.isArray(list)) setDetectedWindows(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewport({ w, h });
      setBox((prev) => {
        const bw = Math.min(w, Math.max(MIN_SIZE, prev.width));
        const bh = Math.min(h, Math.max(MIN_SIZE, prev.height));
        const bx = Math.max(0, Math.min(w - bw, prev.x));
        const by = Math.max(0, Math.min(h - bh, prev.y));
        if (bx === prev.x && by === prev.y && bw === prev.width && bh === prev.height) return prev;
        return { x: bx, y: by, width: bw, height: bh };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!frozenMode) return;
    let cancelled = false;
    window.recodme
      .getRegionBackdrop()
      .then((url) => {
        if (cancelled) return;
        if (!url) {
          window.recodme.regionReady();
          return;
        }
        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          setBackdrop(url);
          // Wait two frames so the painted backdrop is on screen before the window is revealed
          requestAnimationFrame(() => requestAnimationFrame(() => window.recodme.regionReady()));
        };
        img.onerror = () => window.recodme.regionReady();
        img.src = url;
      })
      .catch(() => window.recodme.regionReady());
    return () => {
      cancelled = true;
    };
  }, [frozenMode]);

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
      if (e.key === 'Escape') {
        if (windowSnapMode) {
          setWindowSnapMode(false);
          setHoveredWindow(null);
          return;
        }
        window.recodme.submitRegionSelection(null);
      }
      if (e.key === 'Enter' && box.width >= MIN_SIZE && box.height >= MIN_SIZE) confirm();
      if (e.key.toLowerCase() === 'w' && detectedWindows.length > 0) {
        setWindowSnapMode((v) => !v);
        setHoveredWindow(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, windowSnapMode, detectedWindows.length]);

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

  function hitTestWindowAt(px: number, py: number): DetectedWindowRect | null {
    for (const w of detectedWindows) {
      if (px >= w.x && px <= w.x + w.width && py >= w.y && py <= w.y + w.height) {
        return w;
      }
    }
    return null;
  }

  function snapToWindow(win: DetectedWindowRect) {
    setBox({
      x: Math.max(0, Math.min(viewport.w - MIN_SIZE, win.x)),
      y: Math.max(0, Math.min(viewport.h - MIN_SIZE, win.y)),
      width: Math.max(MIN_SIZE, Math.min(viewport.w, win.width)),
      height: Math.max(MIN_SIZE, Math.min(viewport.h, win.height)),
    });
    setWindowSnapMode(false);
    setHoveredWindow(null);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d.mode) {
      if ((windowSnapMode || e.altKey) && detectedWindows.length > 0) {
        const target = e.target as HTMLElement;
        if (target.closest('[data-region-bar]')) {
          setHoveredWindow(null);
        } else {
          setHoveredWindow(hitTestWindowAt(e.clientX, e.clientY));
        }
      } else if (hoveredWindow) {
        setHoveredWindow(null);
      }
      return;
    }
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
    const d = dragRef.current;
    if (d.mode === 'draw' && (box.width < 24 || box.height < 24)) {
      // Prevent accidental single click outside the box from wiping out the resizer frame
      setBox(d.originBox);
    }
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

  function applyFullScreen() {
    setBox({
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    });
  }

  function confirm() {
    const finalBox: Box = {
      x: Math.max(0, Math.round(box.x)),
      y: Math.max(0, Math.round(box.y)),
      width: Math.max(MIN_SIZE, Math.round(box.width)),
      height: Math.max(MIN_SIZE, Math.round(box.height)),
    };
    try {
      localStorage.setItem(LAST_BOX_KEY, JSON.stringify(finalBox));
    } catch {
      // ignore storage errors
    }
    window.recodme.submitRegionSelection({
      ...finalBox,
      viewportWidth: Math.max(1, Math.round(window.innerWidth)),
      viewportHeight: Math.max(1, Math.round(window.innerHeight)),
      displayId,
      scaleFactor,
    });
  }

  const vw = viewport.w;
  const vh = viewport.h;
  const rightEdge = Math.min(vw, box.x + box.width);
  const bottomEdge = Math.min(vh, box.y + box.height);
  const canConfirm = box.width >= MIN_SIZE && box.height >= MIN_SIZE;

  // Place contextual floating record button cleanly below the box (or tucked inside bottom-right if near bottom edge)
  const floatingActionInside = bottomEdge > vh - 58;

  return (
    <div
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('[data-region-bar]')) return;
        if ((windowSnapMode || e.altKey) && hoveredWindow) {
          e.stopPropagation();
          snapToWindow(hoveredWindow);
          return;
        }
        if ((e.target as HTMLElement).closest('[data-region-ui]')) return;
        startDrag(e, 'draw');
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="fixed inset-0 bg-transparent cursor-crosshair select-none overflow-hidden"
    >
      {/* Frozen real-screen backdrop (1:1 exact match to display bounds, always visible) */}
      {backdrop && (
        <img
          data-region-backdrop
          src={backdrop}
          alt=""
          draggable={false}
          className="fixed inset-0 w-full h-full object-fill pointer-events-none select-none"
        />
      )}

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

      {/* Auto-Detected Window Hover Highlight (Window Snap Mode or Alt+Hover) */}
      {hoveredWindow && (
        <div
          style={{
            left: hoveredWindow.x,
            top: hoveredWindow.y,
            width: hoveredWindow.width,
            height: hoveredWindow.height,
          }}
          className="fixed z-25 pointer-events-none border-2 border-sky-400 bg-sky-400/12 rounded-md shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
        >
          <div
            className={`absolute ${
              hoveredWindow.y < 42 ? 'top-2.5' : '-top-8'
            } left-2 px-2.5 py-1 rounded-lg bg-obsidian-950/95 border border-sky-400/70 text-[11px] font-bold text-sky-200 shadow-studio whitespace-nowrap`}
          >
            Click to snap: {hoveredWindow.title.length > 36 ? `${hoveredWindow.title.slice(0, 35)}…` : hoveredWindow.title} ({hoveredWindow.width}×{hoveredWindow.height})
          </div>
        </div>
      )}

      {/* Top Floating Control Bar */}
      <div
        data-region-ui
        data-region-bar
        className="fixed top-5 left-1/2 -translate-x-1/2 flex items-center gap-2 px-4 py-2 rounded-full studio-glass shadow-studio z-30 whitespace-nowrap"
      >
        <span className="text-xs font-bold text-ambercore-400">
          {windowSnapMode
            ? 'Click any window to snap frame (Esc to cancel)'
            : autoRecord
              ? 'Resize or draw area → Start Recording'
              : 'Drag edges or draw new area'}
        </span>
        <div className="h-4 w-px bg-white/10" />
        {detectedWindows.length > 0 && (
          <button
            onClick={() => {
              setWindowSnapMode((v) => !v);
              setHoveredWindow(null);
            }}
            title="Auto-detect and snap to any visible window (Shortcut: W or hold Alt)"
            className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition ${
              windowSnapMode
                ? 'bg-sky-500 text-white shadow-sm'
                : 'bg-obsidian-800 hover:bg-obsidian-700 text-sky-300 border border-sky-500/35'
            }`}
          >
            <AppWindow className="w-3 h-3" /> Snap Window
          </button>
        )}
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
        <button
          onClick={applyFullScreen}
          title="Snap to full display"
          className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 transition"
        >
          <Maximize2 className="w-3 h-3 text-ambercore-400" /> Full
        </button>
        <div className="h-4 w-px bg-white/10" />
        <button
          disabled={!canConfirm}
          onClick={confirm}
          className={`flex items-center gap-1.5 px-3.5 py-1 rounded-full font-extrabold text-xs transition disabled:opacity-45 ${
            autoRecord
              ? 'bg-signal-red hover:bg-red-500 text-white shadow-lg shadow-red-500/30'
              : 'bg-ambercore-500 text-white hover:bg-ambercore-400 shadow-amberGlow'
          }`}
        >
          {autoRecord ? (
            <>
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              Start Recording
              <span className="ml-0.5 text-[10px] font-mono opacity-80">(Enter)</span>
            </>
          ) : (
            <>
              <Check className="w-3.5 h-3.5" /> Confirm Area
            </>
          )}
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
          className={`fixed z-20 border-2 rounded-md bg-transparent ${
            windowSnapMode ? 'pointer-events-none opacity-40' : 'cursor-move'
          } ${autoRecord ? 'border-signal-red' : 'border-ambercore-400'}`}
        >
          {/* Live Size + Move Hint Pill */}
          <div
            className={`absolute ${
              box.y < 42 ? 'top-2.5' : '-top-9'
            } left-0 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-obsidian-900/95 border shadow-studio pointer-events-none ${
              autoRecord ? 'border-signal-red/70' : 'border-ambercore-500/70'
            }`}
          >
            <Move className={`w-3 h-3 ${autoRecord ? 'text-signal-red' : 'text-ambercore-400'}`} />
            <span className="font-mono text-xs font-bold text-white">
              {Math.round(box.width)} × {Math.round(box.height)} px
            </span>
          </div>

          {/* Quick-Start Floating Pill right at bottom-right of selection when in autoRecord mode */}
          {autoRecord && canConfirm && (
            <div
              data-region-ui
              onPointerDown={(e) => e.stopPropagation()}
              className={`absolute right-2 ${
                floatingActionInside ? 'bottom-3' : '-bottom-12'
              } flex items-center gap-1.5 z-30`}
            >
              <button
                onClick={confirm}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-signal-red hover:bg-red-500 text-white font-extrabold text-xs shadow-studio border border-white/20 transition active:scale-95"
              >
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                Record This Area
              </button>
              <button
                onClick={() => window.recodme.submitRegionSelection(null)}
                title="Cancel (Esc)"
                className="px-2.5 py-1.5 rounded-full bg-obsidian-900/90 hover:bg-obsidian-800 text-slate-300 hover:text-white border border-white/15 text-xs font-bold transition"
              >
                Esc
              </button>
            </div>
          )}

          {/* 4 Corner Handles */}
          <div
            onPointerDown={(e) => startDrag(e, 'nw')}
            className={`absolute -top-2 -left-2 w-4 h-4 rounded-full border-2 border-obsidian-950 cursor-nwse-resize shadow ${
              autoRecord ? 'bg-signal-red' : 'bg-ambercore-400'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 'ne')}
            className={`absolute -top-2 -right-2 w-4 h-4 rounded-full border-2 border-obsidian-950 cursor-nesw-resize shadow ${
              autoRecord ? 'bg-signal-red' : 'bg-ambercore-400'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 'sw')}
            className={`absolute -bottom-2 -left-2 w-4 h-4 rounded-full border-2 border-obsidian-950 cursor-nesw-resize shadow ${
              autoRecord ? 'bg-signal-red' : 'bg-ambercore-400'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 'se')}
            className={`absolute -bottom-2 -right-2 w-4 h-4 rounded-full border-2 border-obsidian-950 cursor-nwse-resize shadow ${
              autoRecord ? 'bg-signal-red' : 'bg-ambercore-400'
            }`}
          />

          {/* 4 Edge Midpoint Handles */}
          <div
            onPointerDown={(e) => startDrag(e, 'n')}
            className={`absolute -top-1.5 left-1/2 -translate-x-1/2 w-10 h-3 rounded-full border border-obsidian-950 cursor-ns-resize ${
              autoRecord ? 'bg-signal-red/90' : 'bg-ambercore-400/90'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 's')}
            className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-10 h-3 rounded-full border border-obsidian-950 cursor-ns-resize ${
              autoRecord ? 'bg-signal-red/90' : 'bg-ambercore-400/90'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 'w')}
            className={`absolute top-1/2 -left-1.5 -translate-y-1/2 w-3 h-10 rounded-full border border-obsidian-950 cursor-ew-resize ${
              autoRecord ? 'bg-signal-red/90' : 'bg-ambercore-400/90'
            }`}
          />
          <div
            onPointerDown={(e) => startDrag(e, 'e')}
            className={`absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-10 rounded-full border border-obsidian-950 cursor-ew-resize ${
              autoRecord ? 'bg-signal-red/90' : 'bg-ambercore-400/90'
            }`}
          />
        </div>
      )}
    </div>
  );
};
