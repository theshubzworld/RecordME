import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FastForward,
  Redo2,
  Scissors,
  ShieldAlert,
  Split,
  Trash2,
  Undo2,
  ZoomIn,
} from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { getClipTimelineSlots, getSequenceDurationMs } from '../../engine/Compositor';

type RegionDragKind = 'zoom' | 'trim' | 'speed' | 'annotation' | 'webcamScene';
type RegionDragEdge = 'move' | 'left' | 'right';

export const TimelineDock: React.FC = () => {
  const [pxPerSec, setPxPerSec] = useState(52);
  const trackScrollRef = useRef<HTMLDivElement | null>(null);
  const rulerScrubRef = useRef(false);
  const regionDragRef = useRef<{
    kind: RegionDragKind;
    id: string;
    edge: RegionDragEdge;
    startClientX: number;
    origStartMs: number;
    origEndMs: number;
  } | null>(null);

  const project = useEditorStore((s) => s.project);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const selected = useEditorStore((s) => s.selected);
  const clipboard = useEditorStore((s) => s.clipboard);
  const pastLen = useEditorStore((s) => s.past.length);
  const futureLen = useEditorStore((s) => s.future.length);
  const waveformPeaks = useEditorStore((s) => s.waveformPeaks);

  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setSelected = useEditorStore((s) => s.setSelected);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const addZoomAt = useEditorStore((s) => s.addZoomAt);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const addTrimAt = useEditorStore((s) => s.addTrimAt);
  const updateTrim = useEditorStore((s) => s.updateTrim);
  const addSpeedAt = useEditorStore((s) => s.addSpeedAt);
  const updateSpeed = useEditorStore((s) => s.updateSpeed);
  const addAnnotationAt = useEditorStore((s) => s.addAnnotationAt);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const updateWebcamScene = useEditorStore((s) => s.updateWebcamScene);
  const splitClipAt = useEditorStore((s) => s.splitClipAt);
  const moveClip = useEditorStore((s) => s.moveClip);
  const deleteSelectedItem = useEditorStore((s) => s.deleteSelectedItem);
  const copySelected = useEditorStore((s) => s.copySelected);
  const cutSelected = useEditorStore((s) => s.cutSelected);
  const pasteAtPlayhead = useEditorStore((s) => s.pasteAtPlayhead);
  const pushHistorySnapshot = useEditorStore((s) => s.pushHistorySnapshot);
  const showToast = useEditorStore((s) => s.showToast);

  if (!project) return null;

  const clipSlots = getClipTimelineSlots(project);
  const durationMs = Math.max(1000, getSequenceDurationMs(project));
  const totalWidthPx = Math.max(760, (durationMs / 1000) * pxPerSec);
  const msToPx = (ms: number) => (ms / durationMs) * totalWidthPx;
  const pxToMs = (px: number) => (px / totalWidthPx) * durationMs;

  function seekFromPointer(e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(totalWidthPx, e.clientX - rect.left));
    setCurrentTimeMs((x / totalWidthPx) * durationMs);
  }

  function startRegionDrag(
    e: React.PointerEvent,
    kind: RegionDragKind,
    id: string,
    edge: RegionDragEdge,
    origStartMs: number,
    origEndMs: number
  ) {
    e.stopPropagation();
    setSelected({ kind, id });
    pushHistorySnapshot();
    regionDragRef.current = { kind, id, edge, startClientX: e.clientX, origStartMs, origEndMs };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleRegionPointerMove(e: React.PointerEvent) {
    const d = regionDragRef.current;
    if (!d) return;
    const deltaMs = pxToMs(e.clientX - d.startClientX);
    const minSpan = 250;
    let nextStart = d.origStartMs;
    let nextEnd = d.origEndMs;

    if (d.edge === 'move') {
      const span = d.origEndMs - d.origStartMs;
      nextStart = Math.max(0, Math.min(durationMs - span, d.origStartMs + deltaMs));
      nextEnd = nextStart + span;
    } else if (d.edge === 'left') {
      nextStart = Math.max(0, Math.min(d.origEndMs - minSpan, d.origStartMs + deltaMs));
    } else if (d.edge === 'right') {
      nextEnd = Math.min(durationMs, Math.max(d.origStartMs + minSpan, d.origEndMs + deltaMs));
    }

    const patch = { startMs: Math.round(nextStart), endMs: Math.round(nextEnd) };
    if (d.kind === 'zoom') updateZoom(d.id, patch, false);
    else if (d.kind === 'trim') updateTrim(d.id, patch, false);
    else if (d.kind === 'speed') updateSpeed(d.id, patch, false);
    else if (d.kind === 'annotation') updateAnnotation(d.id, patch, false);
    else if (d.kind === 'webcamScene') updateWebcamScene(d.id, patch, false);
  }

  function handleRegionPointerUp() {
    regionDragRef.current = null;
  }

  const tickStepSec = pxPerSec > 70 ? 1 : pxPerSec > 35 ? 2 : 5;
  const ticks: number[] = [];
  for (let s = 0; s <= Math.ceil(durationMs / 1000); s += tickStepSec) {
    ticks.push(s);
  }

  return (
    <div className="h-[230px] shrink-0 border-t border-white/[0.07] bg-obsidian-950 flex flex-col select-none">
      {/* Timeline Action Toolbar */}
      <div className="h-10 px-4 border-b border-white/[0.06] flex items-center justify-between bg-obsidian-950">
        <div className="flex items-center gap-1.5 flex-wrap">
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

          {/* Split, Add Zoom, Cut/Trim, Speed, Blur */}
          <button
            onClick={() => splitClipAt(currentTimeMs)}
            title="Split Clip at Playhead (C)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-200 transition"
          >
            <Split className="w-3.5 h-3.5 text-ambercore-400" /> Split
          </button>
          <button
            onClick={() => addZoomAt(currentTimeMs, 0.5, 0.5, 1.9)}
            title="Add Zoom at Playhead (Z)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-200 transition"
          >
            <ZoomIn className="w-3.5 h-3.5 text-amber-400" /> + Zoom
          </button>
          <button
            onClick={() => addTrimAt(currentTimeMs)}
            title="Cut / Trim Segment (T)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-200 transition"
          >
            <Scissors className="w-3.5 h-3.5 text-red-400" /> + Trim Cut
          </button>
          <button
            onClick={() => addSpeedAt(currentTimeMs, 2)}
            title="Add 2x Speed Region (S)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-200 transition"
          >
            <FastForward className="w-3.5 h-3.5 text-sky-400" /> + 2× Speed
          </button>
          <button
            onClick={() => addAnnotationAt(currentTimeMs, 'blur')}
            title="Add Draggable & Resizable Privacy Blur"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-200 transition"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" /> + Blur
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Cut / Copy / Paste Clipboard Controls */}
          <button
            onClick={() => {
              if (copySelected()) showToast('Copied selection', 'info');
            }}
            disabled={!selected}
            title="Copy Selected Item (Ctrl+C)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-300 disabled:opacity-35 transition"
          >
            <Copy className="w-3 h-3" /> Copy
          </button>
          <button
            onClick={() => {
              if (cutSelected()) showToast('Cut selection to clipboard', 'info');
            }}
            disabled={!selected}
            title="Cut Selected Item (Ctrl+X)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-slate-300 disabled:opacity-35 transition"
          >
            <Scissors className="w-3 h-3" /> Cut
          </button>
          <button
            onClick={() => {
              if (pasteAtPlayhead()) showToast('Pasted at playhead', 'success');
            }}
            disabled={!clipboard}
            title="Paste at Playhead (Ctrl+V)"
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/[0.08] text-[11px] font-semibold text-ambercore-300 disabled:opacity-35 transition"
          >
            <ClipboardPaste className="w-3 h-3" /> Paste
          </button>

          {selected && (
            <>
              <div className="h-4 w-px bg-white/10 mx-0.5" />
              {selected.kind === 'clip' && (
                <>
                  <button
                    onClick={() => moveClip(selected.id, -1)}
                    title="Move Clip Earlier"
                    className="p-1.5 rounded-lg bg-obsidian-800 text-slate-200 hover:text-ambercore-400"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => moveClip(selected.id, 1)}
                    title="Move Clip Later"
                    className="p-1.5 rounded-lg bg-obsidian-800 text-slate-200 hover:text-ambercore-400"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <button
                onClick={deleteSelectedItem}
                title="Delete Selected (Del)"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-[11px] font-bold hover:bg-red-500/25"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            </>
          )}
        </div>

        {/* Timeline Zoom Control */}
        <div className="flex items-center gap-2 w-32">
          <span className="text-[10px] font-semibold text-slate-500 uppercase">Scale</span>
          <input
            type="range"
            min={20}
            max={140}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="studio-slider"
          />
        </div>
      </div>

      {/* Multi-Track Scrollable Timeline Area */}
      <div className="flex-1 flex min-h-0">
        {/* Track Labels Column */}
        <div className="w-24 shrink-0 border-r border-white/[0.06] bg-obsidian-950 flex flex-col pt-6 text-[10px] font-bold uppercase tracking-wider text-slate-500">
          <div className="h-10 px-3 flex items-center">Video</div>
          <div className="h-8 px-3 flex items-center text-amber-400/80">Zooms</div>
          <div className="h-7 px-3 flex items-center text-sky-400/80">Speed</div>
          <div className="h-8 px-3 flex items-center text-emerald-400/80">Layers</div>
        </div>

        {/* Tracks Canvas */}
        <div ref={trackScrollRef} className="flex-1 overflow-x-auto overflow-y-hidden relative bg-obsidian-900/60">
          <div
            style={{ width: totalWidthPx }}
            onPointerMove={handleRegionPointerMove}
            onPointerUp={handleRegionPointerUp}
            className="relative h-full"
          >
            {/* Interactive Scrubbing Time Ruler */}
            <div
              onPointerDown={(e) => {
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
              className="h-6 border-b border-white/[0.06] relative cursor-ew-resize bg-obsidian-950/60"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: msToPx(sec * 1000) }}
                  className="absolute top-0 bottom-0 border-l border-white/10 pl-1 text-[10px] font-mono text-slate-500 pointer-events-none"
                >
                  {sec}s
                </div>
              ))}
            </div>

            {/* Track 1: Ordered Sequence Video Clips + Waveform + Draggable/Resizable Trim Cuts */}
            <div onClick={seekFromPointer} className="h-10 relative border-b border-white/[0.05] flex items-center">
              {clipSlots.map((slot) => {
                const left = msToPx(slot.timelineStartMs);
                const width = Math.max(14, msToPx(slot.durationMs) - 2);
                const isSel = selected?.kind === 'clip' && selected.id === slot.clip.id;
                return (
                  <div
                    key={slot.clip.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected({ kind: 'clip', id: slot.clip.id });
                    }}
                    style={{ left, width }}
                    className={`absolute top-1 bottom-1 rounded-lg bg-obsidian-800 border overflow-hidden flex items-center px-2.5 cursor-pointer transition ${
                      isSel ? 'border-ambercore-400 ring-1 ring-ambercore-500/50' : 'border-white/15 hover:border-white/25'
                    }`}
                  >
                    <span className="text-[10px] font-bold text-slate-200 truncate z-10">
                      {slot.clip.label || 'Clip'} ({(slot.durationMs / 1000).toFixed(1)}s)
                    </span>
                    {waveformPeaks.length > 0 && (
                      <div className="absolute inset-0 flex items-end gap-[2px] opacity-25 px-1 pointer-events-none">
                        {waveformPeaks.map((pk, idx) => (
                          <div
                            key={idx}
                            style={{ height: `${Math.max(8, pk * 100)}%` }}
                            className="flex-1 bg-ambercore-400 rounded-t-sm"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {project.trimRegions.map((trim) => {
                const isSel = selected?.kind === 'trim' && selected.id === trim.id;
                return (
                  <div
                    key={trim.id}
                    onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'move', trim.startMs, trim.endMs)}
                    style={{
                      left: msToPx(trim.startMs),
                      width: Math.max(14, msToPx(trim.endMs - trim.startMs)),
                    }}
                    title="Drag to move or pull edges to resize cut"
                    className={`absolute top-1 bottom-1 rounded-md bg-red-500/35 border cursor-grab active:cursor-grabbing flex items-center justify-center ${
                      isSel ? 'border-red-300 ring-1 ring-red-400' : 'border-red-500/70'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'left', trim.startMs, trim.endMs)}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-red-300/40 rounded-l"
                    />
                    <span className="text-[9px] font-extrabold text-red-100 uppercase truncate px-2 pointer-events-none">
                      {trim.reason === 'silence' ? 'Silence' : 'Cut'}
                    </span>
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'trim', trim.id, 'right', trim.startMs, trim.endMs)}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-red-300/40 rounded-r"
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 2: Draggable/Resizable Zoom Regions (Warm Amber) */}
            <div onClick={seekFromPointer} className="h-8 relative border-b border-white/[0.05]">
              {project.zoomRegions.map((z) => {
                const isSel = selected?.kind === 'zoom' && selected.id === z.id;
                return (
                  <div
                    key={z.id}
                    onPointerDown={(e) => {
                      startRegionDrag(e, 'zoom', z.id, 'move', z.startMs, z.endMs);
                      if (currentTimeMs < z.startMs || currentTimeMs > z.endMs) {
                        setCurrentTimeMs(Math.min(z.endMs, z.startMs + 250));
                      }
                    }}
                    style={{
                      left: msToPx(z.startMs),
                      width: Math.max(22, msToPx(z.endMs - z.startMs)),
                    }}
                    title="Drag to move or pull edges to resize zoom"
                    className={`absolute top-1 bottom-1 rounded-md bg-amber-500/20 border px-2 flex items-center cursor-grab active:cursor-grabbing ${
                      isSel ? 'border-amber-300 ring-1 ring-amber-400 bg-amber-500/35' : 'border-amber-500/60'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'zoom', z.id, 'left', z.startMs, z.endMs)}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-300/50 rounded-l"
                    />
                    <span className="text-[10px] font-bold text-amber-200 truncate pointer-events-none">
                      {z.scale.toFixed(1)}× {z.mode === 'auto' ? 'Auto' : 'Zoom'}
                    </span>
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'zoom', z.id, 'right', z.startMs, z.endMs)}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-300/50 rounded-r"
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 3: Draggable/Resizable Speed Regions (Cyan) */}
            <div onClick={seekFromPointer} className="h-7 relative border-b border-white/[0.05]">
              {project.speedRegions.map((sp) => {
                const isSel = selected?.kind === 'speed' && selected.id === sp.id;
                return (
                  <div
                    key={sp.id}
                    onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'move', sp.startMs, sp.endMs)}
                    style={{
                      left: msToPx(sp.startMs),
                      width: Math.max(22, msToPx(sp.endMs - sp.startMs)),
                    }}
                    className={`absolute top-1 bottom-1 rounded-md bg-sky-500/20 border px-2 flex items-center cursor-grab active:cursor-grabbing ${
                      isSel ? 'border-sky-300 ring-1 ring-sky-400' : 'border-sky-500/60'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'left', sp.startMs, sp.endMs)}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-300/50 rounded-l"
                    />
                    <span className="text-[10px] font-bold text-sky-200 truncate pointer-events-none">{sp.rate}×</span>
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'speed', sp.id, 'right', sp.startMs, sp.endMs)}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-300/50 rounded-r"
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 4: Draggable & Resizable Blur / Annotations & Webcam Scenes */}
            <div onClick={seekFromPointer} className="h-8 relative">
              {project.webcamScenes.map((ws) => {
                const isSel = selected?.kind === 'webcamScene' && selected.id === ws.id;
                return (
                  <div
                    key={ws.id}
                    onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'move', ws.startMs, ws.endMs)}
                    style={{
                      left: msToPx(ws.startMs),
                      width: Math.max(24, msToPx(ws.endMs - ws.startMs)),
                    }}
                    className={`absolute top-1 bottom-1 rounded-md bg-ambercore-500/25 border px-2 flex items-center cursor-grab active:cursor-grabbing ${
                      isSel ? 'border-ambercore-300 ring-1 ring-ambercore-400' : 'border-ambercore-500/60'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'left', ws.startMs, ws.endMs)}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-ambercore-300/50 rounded-l"
                    />
                    <span className="text-[10px] font-bold text-ambercore-200 capitalize truncate pointer-events-none">
                      Cam: {ws.layout}
                    </span>
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'webcamScene', ws.id, 'right', ws.startMs, ws.endMs)}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-ambercore-300/50 rounded-r"
                    />
                  </div>
                );
              })}

              {project.annotations.map((ann) => {
                const isSel = selected?.kind === 'annotation' && selected.id === ann.id;
                return (
                  <div
                    key={ann.id}
                    onPointerDown={(e) => {
                      startRegionDrag(e, 'annotation', ann.id, 'move', ann.startMs, ann.endMs);
                      if (currentTimeMs < ann.startMs || currentTimeMs > ann.endMs) {
                        setCurrentTimeMs(Math.min(ann.endMs, ann.startMs + 100));
                      }
                    }}
                    style={{
                      left: msToPx(ann.startMs),
                      width: Math.max(24, msToPx(ann.endMs - ann.startMs)),
                    }}
                    title="Drag to move or pull edges to resize duration"
                    className={`absolute top-1 bottom-1 rounded-md bg-emerald-500/20 border px-2 flex items-center cursor-grab active:cursor-grabbing ${
                      isSel ? 'border-emerald-300 ring-1 ring-emerald-400 bg-emerald-500/35' : 'border-emerald-500/60'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'annotation', ann.id, 'left', ann.startMs, ann.endMs)}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-300/50 rounded-l"
                    />
                    <span className="text-[10px] font-bold text-emerald-200 capitalize truncate pointer-events-none">
                      {ann.type}
                    </span>
                    <div
                      onPointerDown={(e) => startRegionDrag(e, 'annotation', ann.id, 'right', ann.startMs, ann.endMs)}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-300/50 rounded-r"
                    />
                  </div>
                );
              })}
            </div>

            {/* Owlio Violet Playhead Needle */}
            <div
              style={{ left: msToPx(currentTimeMs) }}
              className="absolute top-0 bottom-0 w-[2px] bg-ambercore-400 pointer-events-none z-20"
            >
              <div className="w-3 h-3 -ml-[5px] -mt-0.5 rounded-full bg-ambercore-400 shadow-amberGlow" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
