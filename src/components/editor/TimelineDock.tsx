import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FastForward,
  Film,
  Layers,
  Magnet,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Scissors,
  ShieldAlert,
  Split,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEditorStore, type SelectedRef } from '../../store/editorStore';
import { getClipTimelineSlots, getSequenceDurationMs } from '../../engine/Compositor';

const SPEED_PRESETS = [0.5, 0.75, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 6, 8] as const;

type RegionDragKind = 'zoom' | 'trim' | 'speed' | 'annotation' | 'webcamScene' | 'clip';
type RegionDragEdge = 'move' | 'left' | 'right';

interface ContextMenuState {
  x: number;
  y: number;
  kind: SelectedRef['kind'];
  id: string;
  clickTimeMs: number;
}

interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  additive: boolean;
  baseSelection: SelectedRef[];
}

function fmtSec(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = (s % 60).toFixed(1).padStart(4, '0');
    return `${m}:${rem}`;
  }
  return `${s.toFixed(1)}s`;
}

export const TimelineDock: React.FC = () => {
  const [pxPerSec, setPxPerSec] = useState(52);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [bladeHoverX, setBladeHoverX] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const trackScrollRef = useRef<HTMLDivElement | null>(null);
  const tracksContainerRef = useRef<HTMLDivElement | null>(null);
  const rulerScrubRef = useRef(false);
  const regionDragRef = useRef<{
    kind: RegionDragKind;
    id: string;
    edge: RegionDragEdge;
    startClientX: number;
    origStartMs: number;
    origEndMs: number;
    multiOrigins?: Record<string, { kind: SelectedRef['kind']; startMs: number; endMs: number }>;
  } | null>(null);

  const project = useEditorStore((s) => s.project);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const selected = useEditorStore((s) => s.selected);
  const selectedItems = useEditorStore((s) => s.selectedItems);
  const toolMode = useEditorStore((s) => s.toolMode);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const clipboard = useEditorStore((s) => s.clipboard);
  const pastLen = useEditorStore((s) => s.past.length);
  const futureLen = useEditorStore((s) => s.future.length);
  const waveformPeaks = useEditorStore((s) => s.waveformPeaks);

  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setSelected = useEditorStore((s) => s.setSelected);
  const setSelectedItems = useEditorStore((s) => s.setSelectedItems);
  const toggleSelectItem = useEditorStore((s) => s.toggleSelectItem);
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const setToolMode = useEditorStore((s) => s.setToolMode);
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled);
  const setInPoint = useEditorStore((s) => s.setInPoint);
  const setOutPoint = useEditorStore((s) => s.setOutPoint);
  const clearInOut = useEditorStore((s) => s.clearInOut);
  const sliceItemAt = useEditorStore((s) => s.sliceItemAt);
  const moveSelectedRegionsBy = useEditorStore((s) => s.moveSelectedRegionsBy);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const addZoomAt = useEditorStore((s) => s.addZoomAt);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const addTrimAt = useEditorStore((s) => s.addTrimAt);
  const updateTrim = useEditorStore((s) => s.updateTrim);
  const applyTrimCut = useEditorStore((s) => s.applyTrimCut);
  const addSpeedAt = useEditorStore((s) => s.addSpeedAt);
  const updateSpeed = useEditorStore((s) => s.updateSpeed);
  const addAnnotationAt = useEditorStore((s) => s.addAnnotationAt);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const updateWebcamScene = useEditorStore((s) => s.updateWebcamScene);
  const splitClipAt = useEditorStore((s) => s.splitClipAt);
  const updateClip = useEditorStore((s) => s.updateClip);
  const trimClipStartToPlayhead = useEditorStore((s) => s.trimClipStartToPlayhead);
  const trimClipEndToPlayhead = useEditorStore((s) => s.trimClipEndToPlayhead);
  const moveClip = useEditorStore((s) => s.moveClip);
  const deleteSelectedItem = useEditorStore((s) => s.deleteSelectedItem);
  const copySelected = useEditorStore((s) => s.copySelected);
  const cutSelected = useEditorStore((s) => s.cutSelected);
  const pasteAtPlayhead = useEditorStore((s) => s.pasteAtPlayhead);
  const duplicateSelected = useEditorStore((s) => s.duplicateSelected);
  const pushHistorySnapshot = useEditorStore((s) => s.pushHistorySnapshot);
  const showToast = useEditorStore((s) => s.showToast);

  useEffect(() => {
    const el = trackScrollRef.current;
    if (!el) return;
    const sync = () => setViewportWidth(Math.max(320, Math.floor(el.clientWidth)));
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project?.id]);

  // Fit timeline cleanly with slight breathing room when opening a project
  useEffect(() => {
    if (!project) return;
    const durSec = Math.max(1, getSequenceDurationMs(project) / 1000);
    const fit = Math.max(2, (viewportWidth - 64) / durSec);
    setPxPerSec(Math.min(180, Math.max(2, fit)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  // Dismiss context menu on global click or Esc
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [ctxMenu]);

  if (!project) return null;

  const clipSlots = getClipTimelineSlots(project);
  const durationMs = Math.max(1000, getSequenceDurationMs(project));
  const durSec = durationMs / 1000;

  // True ShutDaCut-style zoom range: lets you shrink down to ~25% of viewport width OR zoom to 400 px/s!
  const fitPxPerSec = Math.max(2, (viewportWidth - 64) / durSec);
  const minPxPerSec = Math.max(1.5, Math.min(fitPxPerSec * 0.25, 18));
  const maxPxPerSec = Math.max(260, fitPxPerSec * 14);
  const clampedPxPerSec = Math.max(minPxPerSec, Math.min(maxPxPerSec, pxPerSec));

  // Direct pixel-per-second mapping (so shrinking Scale genuinely makes the timeline shorter!)
  const contentWidthPx = durSec * clampedPxPerSec;
  const canvasWidthPx = Math.max(viewportWidth, contentWidthPx + 140);
  const msToPx = (ms: number) => (ms / 1000) * clampedPxPerSec;
  const pxToMs = (px: number) => Math.max(0, Math.min(durationMs, (px / clampedPxPerSec) * 1000));

  // Logarithmic slider conversion (0..100) for smooth zoom across 25%..1400%
  const logMin = Math.log(minPxPerSec);
  const logMax = Math.log(maxPxPerSec);
  const scaleSliderVal =
    logMax > logMin ? Math.round(((Math.log(clampedPxPerSec) - logMin) / (logMax - logMin)) * 100) : 50;
  const scalePctOfFit = Math.round((clampedPxPerSec / fitPxPerSec) * 100);

  const isSelected = (kind: SelectedRef['kind'], id: string) =>
    selectedItems.some((s) => s.kind === kind && s.id === id) ||
    (selected?.kind === kind && selected.id === id);

  function setScaleAnchored(nextPx: number) {
    const el = trackScrollRef.current;
    const clamped = Math.max(minPxPerSec, Math.min(maxPxPerSec, nextPx));
    if (el) {
      const prevPlayheadX = (currentTimeMs / 1000) * clampedPxPerSec;
      const playheadInView = prevPlayheadX - el.scrollLeft;
      setPxPerSec(clamped);
      requestAnimationFrame(() => {
        if (!trackScrollRef.current) return;
        const nextPlayheadX = (currentTimeMs / 1000) * clamped;
        if (playheadInView >= 0 && playheadInView <= viewportWidth) {
          trackScrollRef.current.scrollLeft = Math.max(0, nextPlayheadX - playheadInView);
        }
      });
    } else {
      setPxPerSec(clamped);
    }
  }

  // Collect magnet snap targets (playhead + clip edges + In/Out markers)
  function snapMs(rawMs: number, excludeIds?: Set<string>): number {
    if (!snapEnabled) return Math.max(0, Math.min(durationMs, rawMs));
    const thresholdMs = (8 / clampedPxPerSec) * 1000;
    const targets: number[] = [0, durationMs, currentTimeMs];
    if (typeof project?.inPointMs === 'number') targets.push(project.inPointMs);
    if (typeof project?.outPointMs === 'number') targets.push(project.outPointMs);
    for (const sl of clipSlots) {
      if (!excludeIds?.has(sl.clip.id)) {
        targets.push(sl.timelineStartMs, sl.timelineEndMs);
      }
    }
    let best = rawMs;
    let bestDist = thresholdMs;
    for (const t of targets) {
      const d = Math.abs(rawMs - t);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return Math.max(0, Math.min(durationMs, best));
  }

  function clientXToTimelineMs(clientX: number): number {
    const el = tracksContainerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return pxToMs(clientX - rect.left);
  }

  function seekFromPointer(e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) {
    setCurrentTimeMs(clientXToTimelineMs(e.clientX));
  }

  function buildMultiRegionOrigins(): Record<string, { kind: SelectedRef['kind']; startMs: number; endMs: number }> {
    const out: Record<string, { kind: SelectedRef['kind']; startMs: number; endMs: number }> = {};
    if (!project) return out;
    for (const it of selectedItems) {
      if (it.kind === 'zoom') {
        const r = project.zoomRegions.find((x) => x.id === it.id);
        if (r) out[`zoom:${r.id}`] = { kind: 'zoom', startMs: r.startMs, endMs: r.endMs };
      } else if (it.kind === 'speed') {
        const r = project.speedRegions.find((x) => x.id === it.id);
        if (r) out[`speed:${r.id}`] = { kind: 'speed', startMs: r.startMs, endMs: r.endMs };
      } else if (it.kind === 'trim') {
        const r = project.trimRegions.find((x) => x.id === it.id);
        if (r) out[`trim:${r.id}`] = { kind: 'trim', startMs: r.startMs, endMs: r.endMs };
      } else if (it.kind === 'annotation') {
        const r = project.annotations.find((x) => x.id === it.id);
        if (r) out[`annotation:${r.id}`] = { kind: 'annotation', startMs: r.startMs, endMs: r.endMs };
      } else if (it.kind === 'webcamScene') {
        const r = project.webcamScenes.find((x) => x.id === it.id);
        if (r) out[`webcamScene:${r.id}`] = { kind: 'webcamScene', startMs: r.startMs, endMs: r.endMs };
      }
    }
    return out;
  }

  function startRegionDrag(
    e: React.PointerEvent,
    kind: RegionDragKind,
    id: string,
    edge: RegionDragEdge,
    origStartMs: number,
    origEndMs: number
  ) {
    if (e.button !== 0) return;
    e.stopPropagation();

    // Blade Tool: slice immediately right where the user clicked!
    if (toolMode === 'blade') {
      const clickedMs = snapMs(clientXToTimelineMs(e.clientX));
      sliceItemAt(kind, id, clickedMs);
      return;
    }

    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const alreadySelected = isSelected(kind, id);
    if (additive) {
      toggleSelectItem({ kind, id }, true);
      return; // additive toggle doesn't immediately drag
    }
    if (!alreadySelected) {
      setSelected({ kind, id });
    }

    pushHistorySnapshot();
    const multiOrigins =
      edge === 'move' && kind !== 'clip' && alreadySelected && selectedItems.length > 1
        ? buildMultiRegionOrigins()
        : undefined;

    regionDragRef.current = {
      kind,
      id,
      edge,
      startClientX: e.clientX,
      origStartMs,
      origEndMs,
      multiOrigins,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if (toolMode === 'blade') {
      const clickedMs = snapMs(clientXToTimelineMs(e.clientX));
      splitClipAt(clickedMs);
      return;
    }
    const el = tracksContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (y < 24) return; // ruler handled separately

    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!additive) {
      clearSelection();
    }
    setCurrentTimeMs(pxToMs(x));
    setMarquee({
      startX: x,
      startY: y,
      curX: x,
      curY: y,
      additive,
      baseSelection: additive ? [...selectedItems] : [],
    });
    el.setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!project) return;
    const el = tracksContainerRef.current;
    if (el && toolMode === 'blade') {
      const rect = el.getBoundingClientRect();
      setBladeHoverX(Math.max(0, Math.min(contentWidthPx, e.clientX - rect.left)));
    } else if (bladeHoverX !== null) {
      setBladeHoverX(null);
    }

    // Marquee rubber-band multi-selection
    if (marquee && el) {
      const rect = el.getBoundingClientRect();
      const curX = Math.max(0, Math.min(canvasWidthPx, e.clientX - rect.left));
      const curY = Math.max(24, Math.min(rect.height, e.clientY - rect.top));
      setMarquee((prev) => (prev ? { ...prev, curX, curY } : null));

      const x0 = Math.min(marquee.startX, curX);
      const x1 = Math.max(marquee.startX, curX);
      const y0 = Math.min(marquee.startY, curY);
      const y1 = Math.max(marquee.startY, curY);
      if (x1 - x0 < 5 && y1 - y0 < 5) return;

      const t0 = pxToMs(x0);
      const t1 = pxToMs(x1);
      const hits: SelectedRef[] = [...marquee.baseSelection];

      // Lane vertical bands inside tracksContainer (ruler=0..24, video=24..72, zooms=72..106, speed=106..136, layers=136..170)
      if (y1 >= 24 && y0 <= 72) {
        for (const sl of clipSlots) {
          if (sl.timelineEndMs >= t0 && sl.timelineStartMs <= t1) {
            hits.push({ kind: 'clip', id: sl.clip.id });
          }
        }
        for (const tr of project.trimRegions) {
          if (tr.endMs >= t0 && tr.startMs <= t1) hits.push({ kind: 'trim', id: tr.id });
        }
      }
      if (y1 >= 72 && y0 <= 106) {
        for (const z of project.zoomRegions) {
          if (z.endMs >= t0 && z.startMs <= t1) hits.push({ kind: 'zoom', id: z.id });
        }
      }
      if (y1 >= 106 && y0 <= 136) {
        for (const sp of project.speedRegions) {
          if (sp.endMs >= t0 && sp.startMs <= t1) hits.push({ kind: 'speed', id: sp.id });
        }
      }
      if (y1 >= 136 && y0 <= 176) {
        for (const a of project.annotations) {
          if (a.endMs >= t0 && a.startMs <= t1) hits.push({ kind: 'annotation', id: a.id });
        }
        for (const w of project.webcamScenes) {
          if (w.endMs >= t0 && w.startMs <= t1) hits.push({ kind: 'webcamScene', id: w.id });
        }
      }
      setSelectedItems(hits);
      return;
    }

    const d = regionDragRef.current;
    if (!d) return;
    const rawDeltaMs = ((e.clientX - d.startClientX) / clampedPxPerSec) * 1000;
    const minSpan = 250;

    // Multi-region group move!
    if (d.multiOrigins && d.edge === 'move') {
      moveSelectedRegionsBy(d.multiOrigins, rawDeltaMs);
      return;
    }

    let nextStart = d.origStartMs;
    let nextEnd = d.origEndMs;
    const ex = new Set([d.id]);

    if (d.edge === 'move') {
      const span = d.origEndMs - d.origStartMs;
      const snappedStart = snapMs(Math.max(0, Math.min(durationMs - span, d.origStartMs + rawDeltaMs)), ex);
      nextStart = Math.max(0, Math.min(durationMs - span, snappedStart));
      nextEnd = nextStart + span;
    } else if (d.edge === 'left') {
      nextStart = Math.max(0, Math.min(d.origEndMs - minSpan, snapMs(d.origStartMs + rawDeltaMs, ex)));
    } else if (d.edge === 'right') {
      nextEnd = Math.min(durationMs, Math.max(d.origStartMs + minSpan, snapMs(d.origEndMs + rawDeltaMs, ex)));
    }

    const patch = { startMs: Math.round(nextStart), endMs: Math.round(nextEnd) };
    if (d.kind === 'clip') {
      const mediaDur = Math.max(500, project.media.durationMs ?? 500);
      if (d.edge === 'left') {
        const nextSrcStart = Math.max(0, Math.min(d.origEndMs - 250, Math.round(d.origStartMs + rawDeltaMs)));
        updateClip(d.id, { sourceStartMs: nextSrcStart }, false);
      } else if (d.edge === 'right') {
        const nextSrcEnd = Math.min(mediaDur, Math.max(d.origStartMs + 250, Math.round(d.origEndMs + rawDeltaMs)));
        updateClip(d.id, { sourceEndMs: nextSrcEnd }, false);
      }
    } else if (d.kind === 'zoom') updateZoom(d.id, patch, false);
    else if (d.kind === 'trim') updateTrim(d.id, patch, false);
    else if (d.kind === 'speed') updateSpeed(d.id, patch, false);
    else if (d.kind === 'annotation') updateAnnotation(d.id, patch, false);
    else if (d.kind === 'webcamScene') updateWebcamScene(d.id, patch, false);
  }

  function handleCanvasPointerUp() {
    regionDragRef.current = null;
    if (marquee) setMarquee(null);
  }

  function openContextMenu(e: React.MouseEvent, kind: SelectedRef['kind'], id: string) {
    e.preventDefault();
    e.stopPropagation();
    if (!isSelected(kind, id)) {
      setSelected({ kind, id });
    }
    const clickTimeMs = clientXToTimelineMs(e.clientX);
    setCtxMenu({ x: e.clientX, y: e.clientY, kind, id, clickTimeMs });
  }

  // Ruler ticks covering full visible canvas
  const tickStepSec =
    clampedPxPerSec > 110 ? 1 : clampedPxPerSec > 48 ? 2 : clampedPxPerSec > 20 ? 5 : clampedPxPerSec > 8 ? 10 : clampedPxPerSec > 3 ? 30 : 60;
  const maxRulerSec = Math.ceil(Math.max(durSec, canvasWidthPx / clampedPxPerSec));
  const ticks: number[] = [];
  for (let s = 0; s <= maxRulerSec; s += tickStepSec) {
    ticks.push(s);
  }

  const hasInOut =
    typeof project.inPointMs === 'number' &&
    typeof project.outPointMs === 'number' &&
    project.outPointMs > project.inPointMs + 100;
  const inMs = typeof project.inPointMs === 'number' ? project.inPointMs : 0;
  const outMs = typeof project.outPointMs === 'number' ? project.outPointMs : durationMs;
  const selCount = selectedItems.length || (selected ? 1 : 0);

  return (
    <div className="h-[244px] shrink-0 border-t border-white/[0.08] bg-obsidian-950 flex flex-col select-none">
      {/* Timeline Action Toolbar */}
      <div className="h-11 px-3 border-b border-white/[0.07] flex items-center justify-between gap-2 bg-obsidian-950 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          {/* ShutDaCut-Style Select (V) / Blade (B) Tool Switcher */}
          <div className="flex items-center p-0.5 rounded-lg bg-obsidian-800 border border-white/10">
            <button
              onClick={() => setToolMode('select')}
              title="Select & Multi-Select Tool (V) — drag empty space to box-select, Ctrl+Click to add"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition ${
                toolMode === 'select'
                  ? 'bg-ambercore-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" /> Select
            </button>
            <button
              onClick={() => setToolMode('blade')}
              title="Blade / Razor Tool (B) — click any clip or region to slice right under cursor"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition ${
                toolMode === 'blade'
                  ? 'bg-red-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" /> Blade
            </button>
          </div>

          <button
            onClick={undo}
            disabled={pastLen === 0}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/5 disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={futureLen === 0}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/5 disabled:opacity-30"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Clip Edit Controls */}
          <button
            onClick={() => splitClipAt(currentTimeMs)}
            title="Split Clip at Playhead (C)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <Split className="w-3.5 h-3.5 text-ambercore-400" /> Split
          </button>
          <button
            onClick={() => trimClipStartToPlayhead(currentTimeMs)}
            title="Trim Clip Start to Playhead ([)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <ArrowRightToLine className="w-3.5 h-3.5 text-rose-400" /> In
          </button>
          <button
            onClick={() => trimClipEndToPlayhead(currentTimeMs)}
            title="Trim Clip End to Playhead (])"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <ArrowLeftToLine className="w-3.5 h-3.5 text-rose-400" /> Out
          </button>
          <button
            onClick={() => addTrimAt(currentTimeMs)}
            title="Add Cut Range (T)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <Scissors className="w-3.5 h-3.5 text-red-400" /> + Cut
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Layer Creators */}
          <button
            onClick={() => addZoomAt(currentTimeMs, 0.5, 0.5, 1.9)}
            title="Add Zoom at Playhead (Z)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <ZoomIn className="w-3.5 h-3.5 text-amber-500" /> + Zoom
          </button>
          <div className="relative">
            <button
              onClick={() => setSpeedMenuOpen((v) => !v)}
              title="Add Speed-Up / Slow-Mo Region (S)"
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
            >
              <FastForward className="w-3.5 h-3.5 text-sky-500" /> + Speed
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
            {speedMenuOpen && (
              <div
                onMouseLeave={() => setSpeedMenuOpen(false)}
                className="absolute left-0 bottom-full mb-1.5 z-50 w-52 p-2 rounded-xl bg-obsidian-900 border border-white/15 shadow-studio"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 pb-1.5">
                  Add Speed Region
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {SPEED_PRESETS.map((rate) => (
                    <button
                      key={rate}
                      onClick={() => {
                        addSpeedAt(currentTimeMs, rate);
                        setSpeedMenuOpen(false);
                      }}
                      className="py-1 rounded-md bg-obsidian-950 hover:bg-sky-500/25 border border-white/10 text-[11px] font-bold text-slate-200 transition"
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button
            onClick={() => addAnnotationAt(currentTimeMs, 'blur')}
            title="Add Privacy Blur Box"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-emerald-500" /> + Blur
          </button>
          <button
            onClick={() => addAnnotationAt(currentTimeMs, 'text')}
            title="Add Text Callout Overlay"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <Type className="w-3.5 h-3.5 text-emerald-500" /> + Text
          </button>
          <button
            onClick={() => addAnnotationAt(currentTimeMs, 'arrow')}
            title="Add Pointer Arrow Annotation"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-200 transition"
          >
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-500" /> + Arrow
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Export In/Out Range Markers */}
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => {
                setInPoint(currentTimeMs);
                showToast(`Export In set at ${fmtSec(currentTimeMs)}`, 'info');
              }}
              title="Mark Export In Point (I)"
              className="px-1.5 py-1 rounded-l-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[10px] font-mono font-bold text-slate-300"
            >
              [I
            </button>
            <button
              onClick={() => {
                setOutPoint(currentTimeMs);
                showToast(`Export Out set at ${fmtSec(currentTimeMs)}`, 'info');
              }}
              title="Mark Export Out Point (O)"
              className={`px-1.5 py-1 bg-obsidian-800 hover:bg-obsidian-700 border-y border-r border-white/10 text-[10px] font-mono font-bold text-slate-300 ${
                hasInOut ? '' : 'rounded-r-lg'
              }`}
            >
              O]
            </button>
            {hasInOut && (
              <button
                onClick={() => {
                  clearInOut();
                  showToast('Cleared Export In/Out range', 'info');
                }}
                title="Clear Export In/Out Range (Alt+X)"
                className="px-1.5 py-1 rounded-r-lg bg-ambercore-500/20 hover:bg-ambercore-500/30 border-y border-r border-ambercore-500/40 text-[10px] font-bold text-ambercore-400 flex items-center gap-0.5"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>

          {/* Selection Actions */}
          {selCount > 0 && (
            <>
              <div className="h-4 w-px bg-white/10 mx-0.5" />
              <span className="px-1.5 py-0.5 rounded bg-ambercore-500/15 border border-ambercore-500/40 text-[10px] font-bold text-ambercore-400">
                {selCount > 1 ? `${selCount} selected` : selected?.kind}
              </span>
              {selCount === 1 && selected?.kind === 'clip' && (
                <>
                  <button
                    onClick={() => moveClip(selected.id, -1)}
                    title="Move Clip Earlier"
                    className="p-1 rounded-md bg-obsidian-800 border border-white/10 text-slate-300 hover:text-ambercore-400"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => moveClip(selected.id, 1)}
                    title="Move Clip Later"
                    className="p-1 rounded-md bg-obsidian-800 border border-white/10 text-slate-300 hover:text-ambercore-400"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  if (copySelected()) showToast('Copied selection', 'info');
                }}
                title="Copy (Ctrl+C)"
                className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                onClick={() => {
                  if (cutSelected()) showToast('Cut selection', 'info');
                }}
                title="Cut (Ctrl+X)"
                className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300"
              >
                <Scissors className="w-3 h-3" />
              </button>
              <button
                onClick={deleteSelectedItem}
                title="Delete Selected (Del)"
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-500/15 border border-red-500/40 text-red-400 text-[11px] font-bold hover:bg-red-500/25"
              >
                <Trash2 className="w-3 h-3" /> {selCount > 1 ? `Del (${selCount})` : 'Del'}
              </button>
            </>
          )}
          {clipboard && selCount === 0 && (
            <button
              onClick={() => {
                if (pasteAtPlayhead()) showToast('Pasted at playhead', 'success');
              }}
              title="Paste at Playhead (Ctrl+V)"
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-ambercore-400"
            >
              <ClipboardPaste className="w-3 h-3" /> Paste
            </button>
          )}
        </div>

        {/* Right Controls: Magnet Snap + True Shrinkable Scale Zoom */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setSnapEnabled(!snapEnabled)}
            title={snapEnabled ? 'Magnet Snap ON (edges snap to playhead & cuts)' : 'Magnet Snap OFF'}
            className={`p-1.5 rounded-lg border transition ${
              snapEnabled
                ? 'bg-ambercore-500/15 border-ambercore-500/50 text-ambercore-400'
                : 'bg-obsidian-800 border-white/10 text-slate-400'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setScaleAnchored(fitPxPerSec)}
            title="Fit timeline to viewport (100%)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[10px] font-bold text-slate-300"
          >
            <Maximize2 className="w-2.5 h-2.5" /> Fit
          </button>

          <button
            onClick={() => setScaleAnchored(clampedPxPerSec / 1.35)}
            title="Zoom Out (shrink timeline length)"
            className="p-1 rounded-md bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300"
          >
            <Minus className="w-3 h-3" />
          </button>

          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={scaleSliderVal}
            onChange={(e) => {
              const frac = Number(e.target.value) / 100;
              setScaleAnchored(Math.exp(logMin + frac * (logMax - logMin)));
            }}
            title={`Timeline Scale (${scalePctOfFit}% of Fit)`}
            className="studio-slider w-24"
          />

          <button
            onClick={() => setScaleAnchored(clampedPxPerSec * 1.35)}
            title="Zoom In (expand timeline detail)"
            className="p-1 rounded-md bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300"
          >
            <Plus className="w-3 h-3" />
          </button>

          <span className="w-10 text-right text-[10px] font-mono font-bold text-slate-400">
            {scalePctOfFit}%
          </span>
        </div>
      </div>

      {/* Multi-Track Scrollable Timeline Area */}
      <div className="flex-1 flex min-h-0">
        {/* Track Headers Column with Clear Color Dots & Item Counts */}
        <div className="w-28 shrink-0 border-r border-white/[0.08] bg-obsidian-950 flex flex-col pt-6 text-[10px] font-bold uppercase tracking-wider">
          <div className="h-12 px-2.5 flex items-center justify-between border-b border-white/[0.05]">
            <span className="flex items-center gap-1.5 text-slate-300">
              <Film className="w-3 h-3 text-indigo-400" /> Video
            </span>
            <span className="font-mono text-[9px] text-slate-500">{clipSlots.length}</span>
          </div>
          <div className="h-[34px] px-2.5 flex items-center justify-between border-b border-white/[0.05]">
            <span className="flex items-center gap-1.5 text-amber-500">
              <ZoomIn className="w-3 h-3" /> Zooms
            </span>
            <span className="font-mono text-[9px] text-slate-500">{project.zoomRegions.length}</span>
          </div>
          <div className="h-[30px] px-2.5 flex items-center justify-between border-b border-white/[0.05]">
            <span className="flex items-center gap-1.5 text-sky-500">
              <FastForward className="w-3 h-3" /> Speed
            </span>
            <span className="font-mono text-[9px] text-slate-500">{project.speedRegions.length}</span>
          </div>
          <div className="h-[34px] px-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-emerald-500">
              <Layers className="w-3 h-3" /> Layers
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              {project.annotations.length + project.webcamScenes.length}
            </span>
          </div>
        </div>

        {/* Tracks Canvas */}
        <div
          ref={trackScrollRef}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.2 : 0.83;
              setScaleAnchored(clampedPxPerSec * factor);
            }
          }}
          style={{ background: 'var(--tl-canvas-bg)' }}
          className={`flex-1 overflow-x-auto overflow-y-hidden relative ${
            toolMode === 'blade' ? 'cursor-crosshair' : ''
          }`}
        >
          <div
            ref={tracksContainerRef}
            style={{ width: canvasWidthPx }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerLeave={() => setBladeHoverX(null)}
            className="relative h-full"
          >
            {/* Interactive Scrubbing Time Ruler + In/Out Bracket */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                rulerScrubRef.current = true;
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                seekFromPointer(e);
              }}
              onPointerMove={(e) => {
                if (rulerScrubRef.current) seekFromPointer(e);
              }}
              onPointerUp={() => {
                rulerScrubRef.current = false;
              }}
              className="h-6 border-b border-white/[0.08] relative cursor-ew-resize bg-obsidian-950/75"
            >
              {hasInOut && (
                <div
                  style={{
                    left: msToPx(inMs),
                    width: Math.max(4, msToPx(outMs - inMs)),
                  }}
                  title={`Export Range: ${fmtSec(inMs)} → ${fmtSec(outMs)}`}
                  className="absolute top-0 bottom-0 bg-ambercore-500/25 border-x-2 border-ambercore-500 pointer-events-none"
                />
              )}
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: msToPx(sec * 1000) }}
                  className="absolute top-0 bottom-0 border-l border-white/10 pl-1 text-[10px] font-mono text-slate-500 pointer-events-none"
                >
                  {sec}s
                </div>
              ))}
              {/* End-of-timeline boundary marker */}
              <div
                style={{ left: contentWidthPx }}
                className="absolute top-0 bottom-0 border-l border-dashed border-ambercore-500/45 pointer-events-none"
              />
            </div>

            {/* Track 1: Ordered Sequence Video Clips + Per-Clip Waveform + Trim Cuts */}
            <div
              style={{ borderColor: 'var(--tl-lane-border)' }}
              className="h-12 relative border-b flex items-center"
            >
              {clipSlots.map((slot) => {
                const left = msToPx(slot.timelineStartMs);
                const width = Math.max(16, msToPx(slot.durationMs) - 2);
                const isSel = isSelected('clip', slot.clip.id);

                // Slice waveform peaks to match this exact clip's source window!
                const mediaDur = Math.max(500, project.media.durationMs || durationMs);
                let clipPeaks: number[] = [];
                if (waveformPeaks.length > 0) {
                  const sIdx = Math.max(0, Math.floor((slot.clip.sourceStartMs / mediaDur) * waveformPeaks.length));
                  const eIdx = Math.max(sIdx + 1, Math.ceil((slot.clip.sourceEndMs / mediaDur) * waveformPeaks.length));
                  clipPeaks = waveformPeaks.slice(sIdx, eIdx);
                }

                return (
                  <div
                    key={slot.clip.id}
                    onPointerDown={(e) => {
                      if (toolMode === 'blade') {
                        e.stopPropagation();
                        sliceItemAt('clip', slot.clip.id, snapMs(clientXToTimelineMs(e.clientX)));
                      } else {
                        e.stopPropagation();
                        toggleSelectItem({ kind: 'clip', id: slot.clip.id }, e.ctrlKey || e.metaKey || e.shiftKey);
                      }
                    }}
                    onContextMenu={(e) => openContextMenu(e, 'clip', slot.clip.id)}
                    style={{ left, width }}
                    className={`tl-clip absolute top-1 bottom-1 rounded-lg border overflow-hidden flex items-center px-3 transition ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-pointer'
                    } ${isSel ? 'tl-selected' : 'hover:brightness-105'}`}
                  >
                    {/* Left Trim Grip */}
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) =>
                          startRegionDrag(e, 'clip', slot.clip.id, 'left', slot.clip.sourceStartMs, slot.clip.sourceEndMs)
                        }
                        title="Drag to trim clip start"
                        className="absolute left-0 top-0 bottom-0 w-2.5 z-20 cursor-ew-resize hover:bg-ambercore-500/50 flex items-center justify-center"
                      >
                        <div className="w-[3px] h-4 rounded-full bg-current opacity-45 pointer-events-none" />
                      </div>
                    )}

                    {/* Per-Clip Audio Waveform */}
                    {clipPeaks.length > 0 && !slot.clip.muted && (
                      <div className="absolute inset-x-2 bottom-0.5 h-5 flex items-end gap-[1.5px] pointer-events-none">
                        {clipPeaks.map((pk, idx) => (
                          <div
                            key={idx}
                            style={{
                              height: `${Math.max(12, Math.min(100, pk * 100))}%`,
                              background: 'var(--tl-clip-wave)',
                            }}
                            className="flex-1 rounded-t-[1px]"
                          />
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 z-10 min-w-0 pointer-events-none">
                      {slot.clip.muted && <VolumeX className="w-3 h-3 text-red-500 shrink-0" />}
                      <span className="text-[11px] font-bold truncate">
                        {slot.clip.label || 'Clip'}
                      </span>
                      <span className="text-[10px] font-mono opacity-75 shrink-0">
                        {fmtSec(slot.durationMs)}
                      </span>
                    </div>

                    {/* Right Trim Grip */}
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) =>
                          startRegionDrag(e, 'clip', slot.clip.id, 'right', slot.clip.sourceStartMs, slot.clip.sourceEndMs)
                        }
                        title="Drag to trim clip end"
                        className="absolute right-0 top-0 bottom-0 w-2.5 z-20 cursor-ew-resize hover:bg-ambercore-500/50 flex items-center justify-center"
                      >
                        <div className="w-[3px] h-4 rounded-full bg-current opacity-45 pointer-events-none" />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Non-Destructive Cut Overlays */}
              {project.trimRegions.map((trim) => {
                const isSel = isSelected('trim', trim.id);
                return (
                  <div
                    key={trim.id}
                    onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'move', trim.startMs, trim.endMs)}
                    onContextMenu={(e) => openContextMenu(e, 'trim', trim.id)}
                    style={{
                      left: msToPx(trim.startMs),
                      width: Math.max(26, msToPx(trim.endMs - trim.startMs)),
                    }}
                    title="Cut range (right-click to Apply Ripple Cut)"
                    className={`tl-cut absolute top-1 bottom-1 z-20 rounded-md border flex items-center justify-center ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${isSel ? 'tl-selected' : ''}`}
                  >
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'left', trim.startMs, trim.endMs)}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-red-500/40 rounded-l"
                      />
                    )}
                    <span className="text-[10px] font-extrabold uppercase truncate px-2 pointer-events-none">
                      {trim.reason === 'silence' ? 'Silence' : 'Cut'} {fmtSec(trim.endMs - trim.startMs)}
                    </span>
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'right', trim.startMs, trim.endMs)}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-red-500/40 rounded-r"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Track 2: Zoom Regions (High-Contrast Warm Amber) */}
            <div
              style={{ borderColor: 'var(--tl-lane-border)', background: 'var(--tl-lane-alt)' }}
              className="h-[34px] relative border-b"
            >
              {project.zoomRegions.map((z) => {
                const isSel = isSelected('zoom', z.id);
                return (
                  <div
                    key={z.id}
                    onPointerDown={(e) => {
                      startRegionDrag(e, 'zoom', z.id, 'move', z.startMs, z.endMs);
                      if (toolMode === 'select' && (currentTimeMs < z.startMs || currentTimeMs > z.endMs)) {
                        setCurrentTimeMs(Math.min(z.endMs, z.startMs + 250));
                      }
                    }}
                    onContextMenu={(e) => openContextMenu(e, 'zoom', z.id)}
                    style={{
                      left: msToPx(z.startMs),
                      width: Math.max(24, msToPx(z.endMs - z.startMs)),
                    }}
                    title={`${z.scale.toFixed(1)}× Zoom (${fmtSec(z.startMs)}–${fmtSec(z.endMs)})`}
                    className={`tl-zoom absolute top-1 bottom-1 rounded-md border px-2 flex items-center ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${isSel ? 'tl-selected' : ''}`}
                  >
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'zoom', z.id, 'left', z.startMs, z.endMs)}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-500/40 rounded-l"
                      />
                    )}
                    <span className="text-[10px] font-bold truncate pointer-events-none">
                      {z.scale.toFixed(1)}× {z.mode === 'auto' ? 'Auto' : 'Zoom'}
                    </span>
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'zoom', z.id, 'right', z.startMs, z.endMs)}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-500/40 rounded-r"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Track 3: Speed Regions (High-Contrast Sky Blue) */}
            <div
              style={{ borderColor: 'var(--tl-lane-border)' }}
              className="h-[30px] relative border-b"
            >
              {project.speedRegions.map((sp) => {
                const isSel = isSelected('speed', sp.id);
                return (
                  <div
                    key={sp.id}
                    onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'move', sp.startMs, sp.endMs)}
                    onContextMenu={(e) => openContextMenu(e, 'speed', sp.id)}
                    style={{
                      left: msToPx(sp.startMs),
                      width: Math.max(24, msToPx(sp.endMs - sp.startMs)),
                    }}
                    title={`${sp.rate}× Speed (${fmtSec(sp.startMs)}–${fmtSec(sp.endMs)})`}
                    className={`tl-speed absolute top-1 bottom-1 rounded-md border px-2 flex items-center ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${isSel ? 'tl-selected' : ''}`}
                  >
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'left', sp.startMs, sp.endMs)}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-500/40 rounded-l"
                      />
                    )}
                    <span className="text-[10px] font-bold truncate pointer-events-none flex items-center gap-1">
                      {sp.muteAudio && <VolumeX className="w-2.5 h-2.5 shrink-0 opacity-80" />}
                      {sp.rate}×
                    </span>
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'right', sp.startMs, sp.endMs)}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-500/40 rounded-r"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Track 4: Annotations (Emerald) & Webcam Scenes (Violet) */}
            <div
              style={{ background: 'var(--tl-lane-alt)' }}
              className="h-[34px] relative"
            >
              {project.webcamScenes.map((ws) => {
                const isSel = isSelected('webcamScene', ws.id);
                return (
                  <div
                    key={ws.id}
                    onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'move', ws.startMs, ws.endMs)}
                    onContextMenu={(e) => openContextMenu(e, 'webcamScene', ws.id)}
                    style={{
                      left: msToPx(ws.startMs),
                      width: Math.max(26, msToPx(ws.endMs - ws.startMs)),
                    }}
                    className={`tl-cam absolute top-1 bottom-1 rounded-md border px-2 flex items-center ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${isSel ? 'tl-selected' : ''}`}
                  >
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'left', ws.startMs, ws.endMs)}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-violet-500/40 rounded-l"
                      />
                    )}
                    <span className="text-[10px] font-bold capitalize truncate pointer-events-none">
                      Cam: {ws.layout}
                    </span>
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'right', ws.startMs, ws.endMs)}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-violet-500/40 rounded-r"
                      />
                    )}
                  </div>
                );
              })}

              {project.annotations.map((ann) => {
                const isSel = isSelected('annotation', ann.id);
                return (
                  <div
                    key={ann.id}
                    onPointerDown={(e) => {
                      startRegionDrag(e, 'annotation', ann.id, 'move', ann.startMs, ann.endMs);
                      if (toolMode === 'select' && (currentTimeMs < ann.startMs || currentTimeMs > ann.endMs)) {
                        setCurrentTimeMs(Math.min(ann.endMs, ann.startMs + 100));
                      }
                    }}
                    onContextMenu={(e) => openContextMenu(e, 'annotation', ann.id)}
                    style={{
                      left: msToPx(ann.startMs),
                      width: Math.max(26, msToPx(ann.endMs - ann.startMs)),
                    }}
                    title={`${ann.type} (${fmtSec(ann.startMs)}–${fmtSec(ann.endMs)})`}
                    className={`tl-layer absolute top-1 bottom-1 rounded-md border px-2 flex items-center ${
                      toolMode === 'blade' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${isSel ? 'tl-selected' : ''}`}
                  >
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'annotation', ann.id, 'left', ann.startMs, ann.endMs)}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-500/40 rounded-l"
                      />
                    )}
                    <span className="text-[10px] font-bold capitalize truncate pointer-events-none">
                      {ann.type === 'text' ? ann.text || 'Text' : ann.type}
                    </span>
                    {toolMode === 'select' && (
                      <div
                        onPointerDown={(e) => startRegionDrag(e, 'annotation', ann.id, 'right', ann.startMs, ann.endMs)}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-500/40 rounded-r"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Blade Razor Hover Line */}
            {toolMode === 'blade' && bladeHoverX !== null && (
              <div
                style={{ left: bladeHoverX }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-red-500 pointer-events-none z-30"
              >
                <div className="px-1.5 py-0.5 rounded bg-red-500 text-white text-[9px] font-mono font-bold -ml-5 mt-0.5 whitespace-nowrap shadow">
                  {fmtSec(pxToMs(bladeHoverX))}
                </div>
              </div>
            )}

            {/* Marquee Box Multi-Selection Overlay */}
            {marquee && (Math.abs(marquee.curX - marquee.startX) > 4 || Math.abs(marquee.curY - marquee.startY) > 4) && (
              <div
                style={{
                  left: Math.min(marquee.startX, marquee.curX),
                  top: Math.min(marquee.startY, marquee.curY),
                  width: Math.abs(marquee.curX - marquee.startX),
                  height: Math.abs(marquee.curY - marquee.startY),
                }}
                className="absolute border border-ambercore-500 bg-ambercore-500/15 rounded-sm pointer-events-none z-30"
              />
            )}

            {/* Playhead Needle */}
            <div
              style={{ left: msToPx(currentTimeMs) }}
              className="absolute top-0 bottom-0 w-[2px] bg-ambercore-500 pointer-events-none z-30"
            >
              <div className="w-3 h-3 -ml-[5px] -mt-0.5 rounded-full bg-ambercore-500 shadow-amberGlow" />
            </div>
          </div>
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {ctxMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: Math.min(window.innerWidth - 210, ctxMenu.x),
            top: Math.max(8, Math.min(window.innerHeight - 220, ctxMenu.y - 12)),
          }}
          className="fixed z-50 w-48 py-1.5 rounded-xl studio-glass shadow-studio text-xs font-semibold"
        >
          <button
            onClick={() => {
              sliceItemAt(ctxMenu.kind, ctxMenu.id, ctxMenu.clickTimeMs);
              setCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-slate-200"
          >
            <Scissors className="w-3.5 h-3.5 text-red-400" /> Blade Split Here
          </button>
          {ctxMenu.kind === 'clip' && (
            <>
              <button
                onClick={() => {
                  const cl = project.clips.find((c) => c.id === ctxMenu.id);
                  if (cl) updateClip(cl.id, { muted: !cl.muted });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-slate-200"
              >
                {project.clips.find((c) => c.id === ctxMenu.id)?.muted ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> Unmute Clip
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-slate-400" /> Mute Clip
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  trimClipStartToPlayhead(ctxMenu.clickTimeMs);
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-slate-200"
              >
                <ArrowRightToLine className="w-3.5 h-3.5 text-rose-400" /> Trim Start Here
              </button>
              <button
                onClick={() => {
                  trimClipEndToPlayhead(ctxMenu.clickTimeMs);
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-slate-200"
              >
                <ArrowLeftToLine className="w-3.5 h-3.5 text-rose-400" /> Trim End Here
              </button>
            </>
          )}
          {ctxMenu.kind === 'trim' && (
            <button
              onClick={() => {
                applyTrimCut(ctxMenu.id);
                setCtxMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-amber-400"
            >
              <Scissors className="w-3.5 h-3.5" /> Apply Cut & Ripple
            </button>
          )}
          <button
            onClick={() => {
              if (duplicateSelected()) showToast('Duplicated selection', 'success');
              setCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center gap-2 text-slate-200"
          >
            <Copy className="w-3.5 h-3.5 text-ambercore-400" /> Duplicate
          </button>
          <div className="my-1 border-t border-white/10" />
          <button
            onClick={() => {
              deleteSelectedItem();
              setCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-red-500/20 flex items-center gap-2 text-red-400"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete {selCount > 1 ? `(${selCount})` : ''}
          </button>
        </div>
      )}
    </div>
  );
};
