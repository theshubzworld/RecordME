import React, { useEffect, useRef, useState } from 'react';
import { Camera, Crosshair, Move, Pause, Play, RotateCcw, SkipBack, SkipForward, Trash2 } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import {
  computeOutputDimensions,
  getPlaybackRateAt,
  getSequenceDurationMs,
  isTimeTrimmed,
  mapTimelineToSourceMs,
  renderCompositeFrame,
} from '../../engine/Compositor';
import type { AnnotationRegion, AspectRatioPreset } from '../../../shared/types';

const ASPECT_OPTIONS: AspectRatioPreset[] = ['16:9', '9:16', '1:1', '4:3', 'native'];

type AnnDragMode = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const PreviewStage: React.FC = () => {
  const project = useEditorStore((s) => s.project);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const clickToZoomMode = useEditorStore((s) => s.clickToZoomMode);
  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const setClickToZoomMode = useEditorStore((s) => s.setClickToZoomMode);
  const selected = useEditorStore((s) => s.selected);
  const setSelected = useEditorStore((s) => s.setSelected);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const addZoomAt = useEditorStore((s) => s.addZoomAt);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const deleteAnnotation = useEditorStore((s) => s.deleteAnnotation);
  const updateBeautification = useEditorStore((s) => s.updateBeautification);
  const pushHistorySnapshot = useEditorStore((s) => s.pushHistorySnapshot);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const micAudioRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const customBgImgRef = useRef<HTMLImageElement | null>(null);
  const [snapshotToast, setSnapshotToast] = useState(false);
  const [canvasRect, setCanvasRect] = useState({ left: 0, top: 0, width: 0, height: 0 });

  // Keep overlay box pixel-locked 1:1 to the actual rendered <canvas> rect at every window size & aspect ratio
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = stageWrapperRef.current;
    if (!canvas || !wrapper) return;
    const sync = () => {
      const cRect = canvas.getBoundingClientRect();
      const wRect = wrapper.getBoundingClientRect();
      setCanvasRect({
        left: cRect.left - wRect.left,
        top: cRect.top - wRect.top,
        width: cRect.width,
        height: cRect.height,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(canvas);
    ro.observe(wrapper);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [project?.beautification.aspectRatio, project?.id]);

  // Interactive drag/resize state for Blur, Text, and Arrow overlays directly on the preview!
  const annDragRef = useRef<{
    id: string;
    mode: AnnDragMode;
    startClientX: number;
    startClientY: number;
    orig: { x: number; y: number; width: number; height: number };
    stageRect: DOMRect;
  } | null>(null);

  const stateRef = useRef({ project, currentTimeMs, isPlaying });
  stateRef.current = { project, currentTimeMs, isPlaying };

  async function handleSaveFrameSnapshot() {
    if (!canvasRef.current || !project) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    await window.recodme.saveSnapshotPng(dataUrl, project.name);
    setSnapshotToast(true);
    setTimeout(() => setSnapshotToast(false), 1800);
  }

  // Release all <video>/<audio> file streams immediately on unmount (critical on Windows so deleting an open project never hits EBUSY!)
  useEffect(() => {
    const screenV = screenVideoRef.current;
    const camV = webcamVideoRef.current;
    const micA = micAudioRef.current;
    const musA = musicAudioRef.current;
    return () => {
      for (const el of [screenV, camV, micA, musA]) {
        if (!el) continue;
        try {
          el.pause();
          el.removeAttribute('src');
          el.load();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, []);

  // Load media sources whenever project changes
  useEffect(() => {
    if (!project) return;
    const screenUrl = window.recodme.getMediaUrl(project.media.screenFile);
    if (screenVideoRef.current && screenVideoRef.current.src !== screenUrl) {
      screenVideoRef.current.src = screenUrl;
      screenVideoRef.current.load();
    }
    if (webcamVideoRef.current) {
      if (project.media.webcamFile) {
        const camUrl = window.recodme.getMediaUrl(project.media.webcamFile);
        if (webcamVideoRef.current.src !== camUrl) {
          webcamVideoRef.current.src = camUrl;
          webcamVideoRef.current.load();
        }
      } else {
        webcamVideoRef.current.removeAttribute('src');
      }
    }
    if (micAudioRef.current) {
      if (project.media.micFile) {
        const micUrl = window.recodme.getMediaUrl(project.media.micFile);
        if (micAudioRef.current.src !== micUrl) {
          micAudioRef.current.src = micUrl;
          micAudioRef.current.load();
        }
      } else {
        micAudioRef.current.removeAttribute('src');
      }
    }
    if (musicAudioRef.current) {
      if (project.audio.musicPath) {
        const musUrl = window.recodme.getMediaUrl(project.audio.musicPath);
        if (musicAudioRef.current.src !== musUrl) {
          musicAudioRef.current.src = musUrl;
          musicAudioRef.current.loop = true;
          musicAudioRef.current.load();
        }
      } else {
        musicAudioRef.current.removeAttribute('src');
      }
    }
  }, [project?.id, project?.media.screenFile, project?.media.webcamFile, project?.media.micFile, project?.audio.musicPath]);

  useEffect(() => {
    const url = project?.beautification.customImageDataUrl;
    if (!url) {
      customBgImgRef.current = null;
      return;
    }
    const img = new Image();
    img.src = url;
    customBgImgRef.current = img;
  }, [project?.beautification.customImageDataUrl]);

  useEffect(() => {
    if (!project) return;
    if (screenVideoRef.current) {
      screenVideoRef.current.muted = project.audio.systemMuted;
      screenVideoRef.current.volume = Math.min(1, project.audio.systemVolume);
    }
    if (micAudioRef.current) {
      micAudioRef.current.muted = project.audio.micMuted;
      micAudioRef.current.volume = Math.min(1, project.audio.micVolume);
    }
    if (musicAudioRef.current) {
      musicAudioRef.current.volume = Math.min(1, project.audio.musicVolume);
    }
  }, [
    project?.audio.systemMuted,
    project?.audio.systemVolume,
    project?.audio.micMuted,
    project?.audio.micVolume,
    project?.audio.musicVolume,
  ]);

  // Sync play/pause with sequence-mapped media elements
  useEffect(() => {
    const v = screenVideoRef.current;
    const cam = webcamVideoRef.current;
    const mic = micAudioRef.current;
    const mus = musicAudioRef.current;
    if (!v || !project) return;

    const totalDur = getSequenceDurationMs(project);
    if (isPlaying) {
      let startTl = currentTimeMs;
      if (startTl >= totalDur - 40) {
        startTl = 0;
        setCurrentTimeMs(0);
      }
      const { sourceMs } = mapTimelineToSourceMs(project, startTl);
      v.currentTime = sourceMs / 1000;
      if (cam && cam.src) cam.currentTime = sourceMs / 1000;
      if (mic && mic.src) mic.currentTime = sourceMs / 1000;
      if (mus && mus.src) mus.currentTime = startTl / 1000;

      v.play().catch(() => {});
      if (cam && cam.src) cam.play().catch(() => {});
      if (mic && mic.src) mic.play().catch(() => {});
      if (mus && mus.src) mus.play().catch(() => {});
    } else {
      v.pause();
      cam?.pause();
      mic?.pause();
      mus?.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  // Sync seeking ONLY when timeline time, play state, or clip order actually changes (NEVER on blur/style drags!)
  const clipOrderKey = project?.clips.map((c) => `${c.id}:${c.sourceStartMs}-${c.sourceEndMs}`).join('|') || '';
  useEffect(() => {
    const v = screenVideoRef.current;
    const cam = webcamVideoRef.current;
    const mic = micAudioRef.current;
    if (!v || !project) return;
    const { sourceMs } = mapTimelineToSourceMs(project, currentTimeMs);
    const targetSec = sourceMs / 1000;
    if (!Number.isFinite(targetSec)) return;
    // Skip redundant seeks when video is already sitting on this frame (prevents Chromium readyState<2 black flicker!)
    if (Math.abs(v.currentTime - targetSec) > (isPlaying ? 0.22 : 0.015)) {
      v.currentTime = targetSec;
      if (cam && cam.src && cam.readyState >= 1) cam.currentTime = targetSec;
      if (mic && mic.src && mic.readyState >= 1) mic.currentTime = targetSec;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTimeMs, isPlaying, project?.id, clipOrderKey]);

  // 60 FPS live studio render loop (fully sequence-aware for Split/Delete/Reorder clips!)
  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(80, now - lastTs);
      lastTs = now;
      const { project: proj, isPlaying: playing } = stateRef.current;
      const canvas = canvasRef.current;
      const v = screenVideoRef.current;

      if (proj && canvas) {
        let tMs = stateRef.current.currentTimeMs;
        const seqDur = getSequenceDurationMs(proj);

        if (playing) {
          const rate = getPlaybackRateAt(proj, tMs);
          tMs += dt * rate;

          // Auto-skip trimmed/cut regions during playback
          if (isTimeTrimmed(proj, tMs)) {
            const activeTrim = proj.trimRegions.find((r) => tMs >= r.startMs && tMs < r.endMs);
            if (activeTrim) tMs = activeTrim.endMs + 10;
          }

          if (tMs >= seqDur) {
            tMs = seqDur;
            setCurrentTimeMs(seqDur);
            setIsPlaying(false);
          } else {
            setCurrentTimeMs(tMs);
          }

          // Keep underlying video/audio locked to mapped clip source time
          const { sourceMs, muted } = mapTimelineToSourceMs(proj, tMs);
          const targetSec = sourceMs / 1000;
          if (v && v.readyState >= 1) {
            v.playbackRate = rate;
            v.muted = proj.audio.systemMuted || muted;
            if (Math.abs(v.currentTime - targetSec) > 0.22) {
              v.currentTime = targetSec;
            }
          }
          if (webcamVideoRef.current && webcamVideoRef.current.src && webcamVideoRef.current.readyState >= 1) {
            webcamVideoRef.current.playbackRate = rate;
            if (Math.abs(webcamVideoRef.current.currentTime - targetSec) > 0.25) {
              webcamVideoRef.current.currentTime = targetSec;
            }
          }
          if (micAudioRef.current && micAudioRef.current.src && micAudioRef.current.readyState >= 1) {
            micAudioRef.current.playbackRate = rate;
            micAudioRef.current.muted = proj.audio.micMuted || muted;
            if (Math.abs(micAudioRef.current.currentTime - targetSec) > 0.22) {
              micAudioRef.current.currentTime = targetSec;
            }
          }
        }

        const dims = computeOutputDimensions(
          proj.beautification.aspectRatio,
          '1080p',
          v?.videoWidth || proj.media.width,
          v?.videoHeight || proj.media.height
        );

        if (canvas.width !== dims.width || canvas.height !== dims.height) {
          canvas.width = dims.width;
          canvas.height = dims.height;
        }
        const ctx = canvas.getContext('2d');
        // Never overwrite canvas with a blank frame if video is mid-seek (prevents any black flash!)
        if (ctx && (!v || !v.src || v.readyState >= 2)) {
          renderCompositeFrame({
            ctx,
            width: canvas.width,
            height: canvas.height,
            timeMs: tMs,
            project: proj,
            screenVideo: v,
            webcamVideo: webcamVideoRef.current,
            customBgImage: customBgImgRef.current,
          });
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [setCurrentTimeMs, setIsPlaying]);

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!project) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0.04, Math.min(0.96, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.04, Math.min(0.96, (e.clientY - rect.top) / rect.height));

    if (clickToZoomMode || e.altKey) {
      if (selected?.kind === 'zoom') {
        const z = project.zoomRegions.find((r) => r.id === selected.id);
        if (z && currentTimeMs >= z.startMs && currentTimeMs <= z.endMs) {
          updateZoom(z.id, { focusX: nx, focusY: ny, mode: 'manual' });
          setClickToZoomMode(false);
          return;
        }
      }
      addZoomAt(currentTimeMs, nx, ny, 2.0);
      setClickToZoomMode(false);
      return;
    }

    setIsPlaying(!isPlaying);
  }

  function startAnnDrag(e: React.PointerEvent, ann: AnnotationRegion, mode: AnnDragMode) {
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSelected({ kind: 'annotation', id: ann.id });
    pushHistorySnapshot();
    annDragRef.current = {
      id: ann.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: { x: ann.x, y: ann.y, width: ann.width, height: ann.height },
      stageRect: canvas.getBoundingClientRect(),
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleAnnPointerMove(e: React.PointerEvent) {
    const d = annDragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.startClientX) / Math.max(1, d.stageRect.width);
    const dy = (e.clientY - d.startClientY) / Math.max(1, d.stageRect.height);
    const o = d.orig;
    const minW = 0.04;
    const minH = 0.04;

    if (d.mode === 'move') {
      const nx = Math.max(0, Math.min(1 - o.width, o.x + dx));
      const ny = Math.max(0, Math.min(1 - o.height, o.y + dy));
      updateAnnotation(d.id, { x: nx, y: ny }, false);
      return;
    }

    let left = o.x;
    let top = o.y;
    let right = o.x + o.width;
    let bottom = o.y + o.height;

    if (d.mode.includes('w')) left = Math.max(0, Math.min(right - minW, o.x + dx));
    if (d.mode.includes('e')) right = Math.min(1, Math.max(left + minW, o.x + o.width + dx));
    if (d.mode.includes('n')) top = Math.max(0, Math.min(bottom - minH, o.y + dy));
    if (d.mode.includes('s')) bottom = Math.min(1, Math.max(top + minH, o.y + o.height + dy));

    updateAnnotation(
      d.id,
      {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      },
      false
    );
  }

  function handleAnnPointerUp() {
    annDragRef.current = null;
  }

  const fmt = (ms: number) => {
    const totalSec = Math.max(0, ms) / 1000;
    const m = Math.floor(totalSec / 60);
    const s = Math.floor(totalSec % 60);
    const tenth = Math.floor((Math.max(0, ms) % 1000) / 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenth}`;
  };

  if (!project) return null;

  const seqDurationMs = getSequenceDurationMs(project);
  const activeAnnotations = project.annotations.filter(
    (a) => currentTimeMs >= a.startMs && currentTimeMs <= a.endMs
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-obsidian-900 relative overflow-hidden">
      {/* Hidden synchronized source media */}
      <video
        ref={screenVideoRef}
        playsInline
        preload="auto"
        className="hidden"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (
            Number.isFinite(v.duration) &&
            v.duration > 0 &&
            Math.abs(v.duration * 1000 - project.media.durationMs) > 500
          ) {
            const dur = Math.round(v.duration * 1000);
            useEditorStore.getState().mutateProject(
              (p) => ({
                ...p,
                media: {
                  ...p.media,
                  durationMs: dur,
                  width: v.videoWidth || p.media.width,
                  height: v.videoHeight || p.media.height,
                },
                clips:
                  p.clips.length === 1 && p.clips[0].sourceStartMs === 0
                    ? [{ ...p.clips[0], sourceEndMs: dur }]
                    : p.clips,
              }),
              false
            );
          }
        }}
      />
      <video ref={webcamVideoRef} playsInline muted preload="auto" className="hidden" />
      <audio ref={micAudioRef} preload="auto" className="hidden" />
      <audio ref={musicAudioRef} preload="auto" className="hidden" />

      {/* Preview Canvas Viewport */}
      <div className="flex-1 flex items-center justify-center p-5 min-h-0 relative">
        {clickToZoomMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-ambercore-500 text-white text-xs font-bold shadow-amberGlow flex items-center gap-2">
            <Crosshair className="w-3.5 h-3.5" />
            Click anywhere on the preview to drop a Zoom focus point
          </div>
        )}

        {/* Exact-Fit Stage Wrapper + Pixel-Locked Canvas Overlay Layer */}
        <div
          ref={stageWrapperRef}
          onPointerMove={handleAnnPointerMove}
          onPointerUp={handleAnnPointerUp}
          className="relative flex w-full h-full items-center justify-center min-h-0 min-w-0"
        >
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            className={`max-w-full max-h-full block rounded-xl shadow-studio ring-1 ring-white/[0.08] transition ${
              clickToZoomMode ? 'cursor-crosshair ring-2 ring-ambercore-500/80' : 'cursor-pointer'
            }`}
          />

          {/* Pixel-locked overlay container matching exact rendered <canvas> offsetLeft/Top/Width/Height */}
          {!clickToZoomMode && canvasRect.width > 0 && canvasRect.height > 0 && (
            <div
              style={{
                left: canvasRect.left,
                top: canvasRect.top,
                width: canvasRect.width,
                height: canvasRect.height,
              }}
              className="absolute pointer-events-none"
            >
              {activeAnnotations.map((ann) => {
                const isSel = selected?.kind === 'annotation' && selected.id === ann.id;
                return (
                  <div
                    key={ann.id}
                    onPointerDown={(e) => startAnnDrag(e, ann, 'move')}
                    style={{
                      left: `${ann.x * 100}%`,
                      top: `${ann.y * 100}%`,
                      width: `${ann.width * 100}%`,
                      height: `${ann.height * 100}%`,
                    }}
                    title="Drag to move or pull handles to resize"
                    className={`absolute box-border pointer-events-auto rounded-lg cursor-move transition-colors ${
                      isSel
                        ? 'border-2 border-ambercore-400 ring-2 ring-ambercore-500/35 z-20'
                        : 'border border-dashed border-white/35 hover:border-ambercore-400/80 z-10'
                    }`}
                  >
                    {/* Floating badge + quick delete when selected */}
                    {isSel && (
                      <>
                        <div className="absolute -top-7 left-0 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-obsidian-950/95 border border-ambercore-500/60 text-[10px] font-bold text-ambercore-300 shadow whitespace-nowrap">
                          <Move className="w-2.5 h-2.5" />
                          <span className="capitalize">{ann.type}</span>
                          <span className="font-mono text-slate-400">
                            {Math.round(ann.width * 100)}%×{Math.round(ann.height * 100)}%
                          </span>
                          <button
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteAnnotation(ann.id);
                            }}
                            title="Delete overlay (Del)"
                            className="ml-1 text-slate-400 hover:text-red-400"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>

                        {/* 4 Corner Resize Handles */}
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'nw')}
                          className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nwse-resize shadow"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'ne')}
                          className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nesw-resize shadow"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'sw')}
                          className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nesw-resize shadow"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'se')}
                          className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 cursor-nwse-resize shadow"
                        />

                        {/* 4 Edge Midpoint Handles */}
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'n')}
                          className="absolute -top-1 left-1/2 -translate-x-1/2 w-7 h-2 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ns-resize"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 's')}
                          className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-7 h-2 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ns-resize"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'w')}
                          className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-7 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ew-resize"
                        />
                        <div
                          onPointerDown={(e) => startAnnDrag(e, ann, 'e')}
                          className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-7 rounded-full bg-ambercore-400/90 border border-obsidian-950 cursor-ew-resize"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {selected?.kind === 'zoom' &&
          (() => {
            const z = project.zoomRegions.find((r) => r.id === selected.id);
            if (!z || currentTimeMs < z.startMs || currentTimeMs > z.endMs) return null;
            return (
              <div className="absolute bottom-7 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1 rounded-full bg-obsidian-950/95 border border-ambercore-500/45 text-[11px] font-semibold text-ambercore-300 shadow">
                Zoom {z.scale.toFixed(2)}× • Focus ({Math.round(z.focusX * 100)}%, {Math.round(z.focusY * 100)}%) • Alt+Click preview to retarget
              </div>
            );
          })()}
      </div>

      {/* Transport & Quick Stage Controls Bar */}
      <div className="h-12 px-5 border-t border-white/[0.07] bg-obsidian-950/90 flex items-center justify-between gap-4 shrink-0">
        {/* Aspect Ratio Segmented Control */}
        <div className="flex items-center gap-0.5 bg-obsidian-700/70 p-1 rounded-xl border border-white/[0.06]">
          {ASPECT_OPTIONS.map((ar) => (
            <button
              key={ar}
              onClick={() => updateBeautification({ aspectRatio: ar })}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                project.beautification.aspectRatio === ar
                  ? 'bg-ambercore-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {ar === 'native' ? 'Native' : ar}
            </button>
          ))}
        </div>

        {/* Center Playback Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCurrentTimeMs(0)}
            title="Restart"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            onClick={() => setCurrentTimeMs(currentTimeMs - 2000)}
            title="Back 2s"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            title="Play / Pause (Space)"
            className="w-9 h-9 rounded-full bg-ambercore-500 hover:bg-ambercore-400 text-white flex items-center justify-center shadow-amberGlow transition active:scale-95"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            onClick={() => setCurrentTimeMs(currentTimeMs + 2000)}
            title="Forward 2s"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <SkipForward className="w-4 h-4" />
          </button>
          <div className="ml-2 font-mono text-xs text-slate-300 bg-obsidian-800 px-2.5 py-1 rounded-lg border border-white/[0.07]">
            <span className="text-ambercore-400 font-semibold">{fmt(currentTimeMs)}</span>
            <span className="text-slate-600 mx-1">/</span>
            <span>{fmt(seqDurationMs)}</span>
          </div>
        </div>

        {/* Right Transport Tools: Snapshot + Click-to-Add Zoom */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleSaveFrameSnapshot}
            title="Save Current Beautified Frame as PNG & Copy to Clipboard"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-obsidian-800 border border-white/[0.08] text-slate-300 hover:text-ambercore-300 hover:border-ambercore-500/50 transition"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{snapshotToast ? 'PNG Copied!' : 'Snapshot'}</span>
          </button>

          <button
            onClick={() => setClickToZoomMode(!clickToZoomMode)}
            title="Click directly on preview to place a Zoom (or Alt+Click)"
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              clickToZoomMode
                ? 'bg-ambercore-500 text-white border-ambercore-400 shadow-amberGlow'
                : 'bg-obsidian-800 border-white/[0.08] text-slate-200 hover:border-ambercore-500/50 hover:text-ambercore-300'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            Click-to-Zoom
          </button>
        </div>
      </div>
    </div>
  );
};
