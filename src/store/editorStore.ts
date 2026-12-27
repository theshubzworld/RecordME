import { create } from 'zustand';
import type {
  AnnotationRegion,
  AudioSettings,
  BeautificationSettings,
  CaptionCue,
  CaptionSettings,
  CursorSettings,
  KeystrokeSettings,
  RecodmeProject,
  SpeedRegion,
  TrimRegion,
  VisualPreset,
  WebcamLayoutMode,
  WebcamSceneRegion,
  WebcamSettings,
  ZoomRegion,
} from '../../shared/types';
import { DEFAULT_BEAUTIFICATION, DEFAULT_CURSOR } from '../../shared/presets';
import { getClipTimelineSlots, getSequenceDurationMs } from '../engine/Compositor';

export type SelectedRef =
  | { kind: 'zoom'; id: string }
  | { kind: 'trim'; id: string }
  | { kind: 'speed'; id: string }
  | { kind: 'annotation'; id: string }
  | { kind: 'webcamScene'; id: string }
  | { kind: 'clip'; id: string };

type SelectedItem = SelectedRef | null;
export type TimelineToolMode = 'select' | 'blade';

type ClipboardItem =
  | { kind: 'zoom'; data: ZoomRegion }
  | { kind: 'trim'; data: TrimRegion }
  | { kind: 'speed'; data: SpeedRegion }
  | { kind: 'annotation'; data: AnnotationRegion }
  | { kind: 'webcamScene'; data: WebcamSceneRegion }
  | { kind: 'clip'; data: RecodmeProject['clips'][number] }
  | null;

export interface StudioToast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface EditorState {
  project: RecodmeProject | null;
  past: RecodmeProject[];
  future: RecodmeProject[];
  currentTimeMs: number;
  isPlaying: boolean;
  selected: SelectedItem;
  selectedItems: SelectedRef[];
  toolMode: TimelineToolMode;
  snapEnabled: boolean;
  clipboard: ClipboardItem;
  waveformPeaks: number[];
  saveStatus: 'saved' | 'saving' | 'unsaved';
  clickToZoomMode: boolean;
  toast: StudioToast | null;

  flushPending: () => boolean;
  setProject: (proj: RecodmeProject | null, deleting?: boolean) => void;
  setCurrentTimeMs: (ms: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setSelected: (sel: SelectedItem) => void;
  setSelectedItems: (items: SelectedRef[]) => void;
  toggleSelectItem: (item: SelectedRef, additive?: boolean) => void;
  selectAllTimelineItems: () => void;
  clearSelection: () => void;
  setToolMode: (mode: TimelineToolMode) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setInPoint: (ms: number | null) => void;
  setOutPoint: (ms: number | null) => void;
  clearInOut: () => void;
  sliceItemAt: (kind: SelectedRef['kind'], id: string, timelineMs: number) => boolean;
  moveSelectedRegionsBy: (
    origStarts: Record<string, { kind: SelectedRef['kind']; startMs: number; endMs: number }>,
    deltaMs: number
  ) => void;
  setWaveformPeaks: (peaks: number[]) => void;
  setClickToZoomMode: (enabled: boolean) => void;
  showToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  pushHistorySnapshot: () => void;

  mutateProject: (updater: (draft: RecodmeProject) => RecodmeProject, recordHistory?: boolean) => void;
  undo: () => void;
  redo: () => void;

  updateBeautification: (patch: Partial<BeautificationSettings>) => void;
  applyVisualPreset: (preset: VisualPreset) => void;
  updateCursor: (patch: Partial<CursorSettings>) => void;
  updateKeystrokes: (patch: Partial<KeystrokeSettings>) => void;
  updateWebcam: (patch: Partial<WebcamSettings>) => void;
  updateCaptions: (patch: Partial<CaptionSettings>) => void;
  updateAudio: (patch: Partial<AudioSettings>) => void;
  renameProject: (name: string) => void;

  addZoomAt: (timeMs: number, focusX: number, focusY: number, scale?: number) => void;
  updateZoom: (id: string, patch: Partial<ZoomRegion>, recordHistory?: boolean) => void;
  deleteZoom: (id: string) => void;
  replaceZooms: (zooms: ZoomRegion[]) => void;

  addTrimAt: (timeMs: number, durationMs?: number) => void;
  updateTrim: (id: string, patch: Partial<TrimRegion>, recordHistory?: boolean) => void;
  deleteTrim: (id: string) => void;
  addTrimBatch: (trims: TrimRegion[]) => void;

  addSpeedAt: (timeMs: number, rate?: number) => void;
  updateSpeed: (id: string, patch: Partial<SpeedRegion>, recordHistory?: boolean) => void;
  deleteSpeed: (id: string) => void;
  addSpeedBatch: (speeds: SpeedRegion[]) => void;

  addWebcamSceneAt: (timeMs: number, layout: WebcamLayoutMode) => void;
  updateWebcamScene: (id: string, patch: Partial<WebcamSceneRegion>, recordHistory?: boolean) => void;
  deleteWebcamScene: (id: string) => void;

  addAnnotationAt: (timeMs: number, type: AnnotationRegion['type']) => void;
  updateAnnotation: (id: string, patch: Partial<AnnotationRegion>, recordHistory?: boolean) => void;
  deleteAnnotation: (id: string) => void;

  splitClipAt: (timeMs: number) => boolean;
  updateClip: (id: string, patch: Partial<RecodmeProject['clips'][number]>, recordHistory?: boolean) => void;
  trimClipStartToPlayhead: (timeMs: number) => boolean;
  trimClipEndToPlayhead: (timeMs: number) => boolean;
  applyTrimCut: (id: string) => boolean;
  deleteClip: (id: string) => boolean;
  moveClip: (id: string, dir: -1 | 1) => boolean;

  setCaptionCues: (cues: CaptionCue[]) => void;
  toggleCaptionDeleted: (id: string) => void;
  updateCaptionText: (id: string, text: string) => void;

  resetStyleToDefaults: () => void;
  clearAllZooms: () => void;
  clearAllTrims: () => void;
  deleteSelectedItem: () => boolean;
  copySelected: () => boolean;
  cutSelected: () => boolean;
  pasteAtPlayhead: () => boolean;
  duplicateSelected: () => boolean;
  forceSaveNow: () => Promise<void>;
}

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function cancelAutoSave() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
}

function scheduleAutoSave(project: RecodmeProject, setStatus: (s: 'saved' | 'saving' | 'unsaved') => void) {
  setStatus('saving');
  cancelAutoSave();
  autoSaveTimer = setTimeout(async () => {
    autoSaveTimer = null;
    try {
      if (window.recodme?.saveProject) {
        await window.recodme.saveProject(project);
      }
      setStatus('saved');
    } catch {
      setStatus('unsaved');
    }
  }, 550);
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: null,
  past: [],
  future: [],
  currentTimeMs: 0,
  isPlaying: false,
  selected: null,
  selectedItems: [],
  toolMode: 'select',
  snapEnabled: true,
  clipboard: null,
  waveformPeaks: [],
  saveStatus: 'saved',
  clickToZoomMode: false,
  toast: null,

  flushPending: () => {
    cancelAutoSave();
    const {project,saveStatus} = get();
    if (!project || saveStatus === 'saved' || typeof window === 'undefined') return true;
    const saved = window.recodme.flushEdit('project', project);
    set({saveStatus:saved ? 'saved' : 'unsaved'});
    if (!saved) get().showToast('Save failed. Check storage and retry before switching.', 'error');
    return saved;
  },

  setProject: (proj, deleting = false) => {
    if (deleting) cancelAutoSave();
    else if (!get().flushPending()) return;
    set({
      project: proj,
      past: [],
      future: [],
      currentTimeMs: 0,
      isPlaying: false,
      selected: null,
      selectedItems: [],
      toolMode: 'select',
      waveformPeaks: proj ? get().waveformPeaks : [],
      saveStatus: 'saved',
    });
  },

  setCurrentTimeMs: (ms) => {
    const proj = get().project;
    const dur = proj ? getSequenceDurationMs(proj) : 0;
    set({ currentTimeMs: Math.max(0, Math.min(dur, ms)) });
  },

  setIsPlaying: (playing) => set({ isPlaying: playing }),
  setSelected: (sel) => set({ selected: sel, selectedItems: sel ? [sel] : [] }),
  setSelectedItems: (items) => {
    const dedup: SelectedRef[] = [];
    const seen = new Set<string>();
    for (const it of items) {
      const k = `${it.kind}:${it.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        dedup.push(it);
      }
    }
    set({ selectedItems: dedup, selected: dedup.length > 0 ? dedup[dedup.length - 1] : null });
  },
  toggleSelectItem: (item, additive = false) => {
    if (!additive) {
      set({ selected: item, selectedItems: [item] });
      return;
    }
    const curr = get().selectedItems;
    const exists = curr.some((x) => x.kind === item.kind && x.id === item.id);
    const next = exists
      ? curr.filter((x) => !(x.kind === item.kind && x.id === item.id))
      : [...curr, item];
    set({ selectedItems: next, selected: next.length > 0 ? next[next.length - 1] : null });
  },
  selectAllTimelineItems: () => {
    const p = get().project;
    if (!p) return;
    const all: SelectedRef[] = [
      ...p.clips.map((c) => ({ kind: 'clip' as const, id: c.id })),
      ...p.trimRegions.map((t) => ({ kind: 'trim' as const, id: t.id })),
      ...p.zoomRegions.map((z) => ({ kind: 'zoom' as const, id: z.id })),
      ...p.speedRegions.map((s) => ({ kind: 'speed' as const, id: s.id })),
      ...p.annotations.map((a) => ({ kind: 'annotation' as const, id: a.id })),
      ...p.webcamScenes.map((w) => ({ kind: 'webcamScene' as const, id: w.id })),
    ];
    get().setSelectedItems(all);
  },
  clearSelection: () => set({ selected: null, selectedItems: [] }),
  setToolMode: (toolMode) => set({ toolMode }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setInPoint: (ms) =>
    get().mutateProject((p) => {
      const maxDur = getSequenceDurationMs(p);
      if (ms === null) return { ...p, inPointMs: null };
      const clamped = Math.max(0, Math.min(maxDur - 200, Math.round(ms)));
      const out = typeof p.outPointMs === 'number' && p.outPointMs <= clamped + 200 ? null : p.outPointMs;
      return { ...p, inPointMs: clamped, outPointMs: out };
    }),
  setOutPoint: (ms) =>
    get().mutateProject((p) => {
      const maxDur = getSequenceDurationMs(p);
      if (ms === null) return { ...p, outPointMs: null };
      const clamped = Math.max(200, Math.min(maxDur, Math.round(ms)));
      const inp = typeof p.inPointMs === 'number' && p.inPointMs >= clamped - 200 ? 0 : p.inPointMs;
      return { ...p, inPointMs: inp, outPointMs: clamped };
    }),
  clearInOut: () => get().mutateProject((p) => ({ ...p, inPointMs: null, outPointMs: null })),
  sliceItemAt: (kind, id, timelineMs) => {
    if (kind === 'clip') {
      return get().splitClipAt(timelineMs);
    }
    let sliced = false;
    const t = Math.round(timelineMs);
    get().mutateProject((p) => {
      const splitList = <T extends { id: string; startMs: number; endMs: number }>(list: T[], prefix: string): T[] => {
        const idx = list.findIndex((r) => r.id === id);
        if (idx === -1) return list;
        const r = list[idx];
        if (t <= r.startMs + 200 || t >= r.endMs - 200) return list;
        const left = { ...r, endMs: t };
        const right = {
          ...r,
          id: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          startMs: t,
        };
        const next = [...list];
        next.splice(idx, 1, left, right);
        sliced = true;
        return next;
      };
      if (kind === 'zoom') return { ...p, zoomRegions: splitList(p.zoomRegions, 'zoom') };
      if (kind === 'speed') return { ...p, speedRegions: splitList(p.speedRegions, 'speed') };
      if (kind === 'trim') return { ...p, trimRegions: splitList(p.trimRegions, 'trim') };
      if (kind === 'annotation') return { ...p, annotations: splitList(p.annotations, 'ann') };
      if (kind === 'webcamScene') return { ...p, webcamScenes: splitList(p.webcamScenes, 'cam') };
      return p;
    });
    if (sliced) {
      get().showToast(`Sliced ${kind} at ${(t / 1000).toFixed(2)}s`, 'success');
    } else {
      get().showToast('Click further inside the segment to blade-cut', 'info');
    }
    return sliced;
  },
  moveSelectedRegionsBy: (origStarts, deltaMs) => {
    const p = get().project;
    if (!p) return;
    const totalDur = getSequenceDurationMs(p);
    get().mutateProject((draft) => {
      const moveList = <T extends { id: string; startMs: number; endMs: number }>(
        list: T[],
        kind: SelectedRef['kind']
      ): T[] =>
        list.map((r) => {
          const rec = origStarts[`${kind}:${r.id}`];
          if (!rec) return r;
          const span = rec.endMs - rec.startMs;
          const nextStart = Math.max(0, Math.min(totalDur - span, Math.round(rec.startMs + deltaMs)));
          return { ...r, startMs: nextStart, endMs: nextStart + span };
        });
      return {
        ...draft,
        zoomRegions: moveList(draft.zoomRegions, 'zoom'),
        speedRegions: moveList(draft.speedRegions, 'speed'),
        trimRegions: moveList(draft.trimRegions, 'trim'),
        annotations: moveList(draft.annotations, 'annotation'),
        webcamScenes: moveList(draft.webcamScenes, 'webcamScene'),
      };
    }, false);
  },
  setWaveformPeaks: (peaks) => set({ waveformPeaks: peaks }),
  setClickToZoomMode: (enabled) => set({ clickToZoomMode: enabled }),

  showToast: (text, tone = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    const id = Date.now();
    set({ toast: { id, text, tone } });
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2600);
  },

  pushHistorySnapshot: () => {
    const curr = get().project;
    if (!curr) return;
    set((state) => ({
      past: [...state.past.slice(-39), curr],
      future: [],
    }));
  },

  mutateProject: (updater, recordHistory = true) => {
    const curr = get().project;
    if (!curr) return;
    const next = updater(curr);
    // Skip no-op mutations so Undo history isn't polluted and disk isn't touched unnecessarily
    if (next === curr) return;
    set((state) => ({
      project: next,
      past: recordHistory ? [...state.past.slice(-39), curr] : state.past,
      future: recordHistory ? [] : state.future,
    }));
    scheduleAutoSave(next, (saveStatus) => { if(get().project === next) set({saveStatus}); });
  },

  undo: () => {
    const { past, project, future } = get();
    if (!project || past.length === 0) return;
    const previous = past[past.length - 1];
    set({
      project: previous,
      past: past.slice(0, -1),
      future: [project, ...future.slice(0, 39)],
    });
    scheduleAutoSave(previous, (saveStatus) => { if(get().project === previous) set({saveStatus}); });
  },

  redo: () => {
    const { past, project, future } = get();
    if (!project || future.length === 0) return;
    const next = future[0];
    set({
      project: next,
      past: [...past, project],
      future: future.slice(1),
    });
    scheduleAutoSave(next, (saveStatus) => { if(get().project === next) set({saveStatus}); });
  },

  updateBeautification: (patch) =>
    get().mutateProject((p) => ({ ...p, beautification: { ...p.beautification, ...patch } })),

  applyVisualPreset: (preset) =>
    get().mutateProject((p) => ({
      ...p,
      beautification: { ...p.beautification, ...preset.beautification },
      cursor: preset.cursor ? { ...p.cursor, ...preset.cursor } : p.cursor,
    })),

  updateCursor: (patch) => get().mutateProject((p) => ({ ...p, cursor: { ...p.cursor, ...patch } })),
  updateKeystrokes: (patch) => get().mutateProject((p) => ({ ...p, keystrokes: { ...p.keystrokes, ...patch } })),
  updateWebcam: (patch) => get().mutateProject((p) => ({ ...p, webcam: { ...p.webcam, ...patch } })),
  updateCaptions: (patch) => get().mutateProject((p) => ({ ...p, captions: { ...p.captions, ...patch } })),
  updateAudio: (patch) => get().mutateProject((p) => ({ ...p, audio: { ...p.audio, ...patch } })),
  renameProject: (name) => get().mutateProject((p) => ({ ...p, name })),

  addZoomAt: (timeMs, focusX, focusY, scale = 1.9) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const id = `zoom-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 400), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 400, startMs + 2200));
    const region: ZoomRegion = {
      id,
      startMs,
      endMs,
      scale,
      focusX: Math.max(0.05, Math.min(0.95, focusX)),
      focusY: Math.max(0.05, Math.min(0.95, focusY)),
      mode: 'manual',
      easing: 'smooth',
      inDurationMs: 380,
      outDurationMs: 420,
      followCursor: false,
    };
    get().mutateProject((p) => ({ ...p, zoomRegions: [...p.zoomRegions, region] }));
    set({ selected: { kind: 'zoom', id } });
  },

  updateZoom: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        zoomRegions: p.zoomRegions.map((z) => (z.id === id ? { ...z, ...patch } : z)),
      }),
      recordHistory
    ),

  deleteZoom: (id) => {
    get().mutateProject((p) => ({ ...p, zoomRegions: p.zoomRegions.filter((z) => z.id !== id) }));
    if (get().selected?.id === id) set({ selected: null });
  },

  replaceZooms: (zooms) => get().mutateProject((p) => ({ ...p, zoomRegions: zooms })),

  addTrimAt: (timeMs, durationMs) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const defaultSpan = durationMs ?? Math.min(6000, Math.max(1500, Math.round(totalDur * 0.08)));
    const id = `trim-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 300), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 300, startMs + defaultSpan));
    get().mutateProject((p) => ({
      ...p,
      trimRegions: [...p.trimRegions, { id, startMs, endMs, reason: 'manual' }],
    }));
    set({ selected: { kind: 'trim', id } });
  },

  updateTrim: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        trimRegions: p.trimRegions.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }),
      recordHistory
    ),

  deleteTrim: (id) => {
    get().mutateProject((p) => ({ ...p, trimRegions: p.trimRegions.filter((t) => t.id !== id) }));
    if (get().selected?.id === id) set({ selected: null });
  },

  addTrimBatch: (trims) =>
    get().mutateProject((p) => ({
      ...p,
      trimRegions: [...p.trimRegions.filter((t) => t.reason !== 'silence'), ...trims],
    })),

  addSpeedAt: (timeMs, rate = 2) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const clampedRate = Math.max(0.25, Math.min(8, Math.round(rate * 100) / 100));
    const defaultSpan = Math.min(8000, Math.max(2500, Math.round(totalDur * 0.12)));
    const id = `speed-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 400), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 400, startMs + defaultSpan));
    get().mutateProject((p) => ({
      ...p,
      speedRegions: [...p.speedRegions, { id, startMs, endMs, rate: clampedRate }],
    }));
    set({ selected: { kind: 'speed', id } });
  },

  updateSpeed: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        speedRegions: p.speedRegions.map((s) => {
          if (s.id !== id) return s;
          const next = { ...s, ...patch };
          if (typeof next.rate === 'number') {
            next.rate = Math.max(0.25, Math.min(8, Math.round(next.rate * 100) / 100));
          }
          return next;
        }),
      }),
      recordHistory
    ),

  deleteSpeed: (id) => {
    get().mutateProject((p) => ({ ...p, speedRegions: p.speedRegions.filter((s) => s.id !== id) }));
    if (get().selected?.id === id) set({ selected: null });
  },

  addSpeedBatch: (speeds) =>
    get().mutateProject((p) => ({ ...p, speedRegions: [...p.speedRegions, ...speeds] })),

  addWebcamSceneAt: (timeMs, layout) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const id = `cam-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 500), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 500, startMs + 3000));
    const scene: WebcamSceneRegion = { id, startMs, endMs, layout };
    get().mutateProject((p) => ({ ...p, webcamScenes: [...p.webcamScenes, scene] }));
    set({ selected: { kind: 'webcamScene', id } });
  },

  updateWebcamScene: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        webcamScenes: p.webcamScenes.map((w) => (w.id === id ? { ...w, ...patch } : w)),
      }),
      recordHistory
    ),

  deleteWebcamScene: (id) => {
    get().mutateProject((p) => ({ ...p, webcamScenes: p.webcamScenes.filter((w) => w.id !== id) }));
    if (get().selected?.id === id) set({ selected: null });
  },

  addAnnotationAt: (timeMs, type) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const id = `ann-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 400), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 400, startMs + 2500));
    const ann: AnnotationRegion = {
      id,
      type,
      startMs,
      endMs,
      x: type === 'blur' ? 0.32 : 0.36,
      y: type === 'blur' ? 0.36 : 0.14,
      width: type === 'arrow' ? 0.12 : 0.28,
      height: type === 'text' ? 0.09 : 0.12,
      text: type === 'text' ? 'Key Highlight' : undefined,
      color: '#F5C518',
      backgroundColor: 'rgba(10, 12, 18, 0.88)',
      blurStrength: 16,
      fontSize: 26,
      arrowAngle: -35,
    };
    get().mutateProject((p) => ({ ...p, annotations: [...p.annotations, ann] }));
    set({ selected: { kind: 'annotation', id } });
  },

  updateAnnotation: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        annotations: p.annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      }),
      recordHistory
    ),

  deleteAnnotation: (id) => {
    get().mutateProject((p) => ({ ...p, annotations: p.annotations.filter((a) => a.id !== id) }));
    if (get().selected?.id === id) set({ selected: null });
  },

  splitClipAt: (timelineMs) => {
    let didSplit = false;
    get().mutateProject((p) => {
      const slots = getClipTimelineSlots(p);
      const slotIdx = slots.findIndex(
        (s) => timelineMs > s.timelineStartMs + 200 && timelineMs < s.timelineEndMs - 200
      );
      if (slotIdx === -1) return p;
      const slot = slots[slotIdx];
      const offsetInClip = Math.round(timelineMs - slot.timelineStartMs);
      const sourceSplit = slot.clip.sourceStartMs + offsetInClip;
      const left = { ...slot.clip, sourceEndMs: sourceSplit };
      const right = {
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        sourceStartMs: sourceSplit,
        sourceEndMs: slot.clip.sourceEndMs,
        muted: slot.clip.muted,
        label: `Clip ${p.clips.length + 1}`,
      };
      const next = [...p.clips];
      next.splice(slotIdx, 1, left, right);
      didSplit = true;
      return { ...p, clips: next };
    });
    if (didSplit) {
      get().showToast('Clip split at playhead', 'success');
    } else {
      get().showToast('Move playhead inside a clip (away from edges) to split', 'info');
    }
    return didSplit;
  },

  updateClip: (id, patch, recordHistory = true) => {
    get().mutateProject((p) => {
      const mediaDur = Math.max(500, p.media.durationMs);
      return {
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== id) return c;
          const rawStart = patch.sourceStartMs !== undefined ? Math.round(patch.sourceStartMs) : c.sourceStartMs;
          const rawEnd = patch.sourceEndMs !== undefined ? Math.round(patch.sourceEndMs) : c.sourceEndMs;
          const sourceStartMs = Math.max(0, Math.min(mediaDur - 200, rawStart));
          const sourceEndMs = Math.max(sourceStartMs + 200, Math.min(mediaDur, rawEnd));
          return { ...c, ...patch, sourceStartMs, sourceEndMs };
        }),
      };
    }, recordHistory);
    const proj = get().project;
    if (proj) {
      const maxDur = getSequenceDurationMs(proj);
      if (get().currentTimeMs > maxDur) set({ currentTimeMs: maxDur });
    }
  },

  trimClipStartToPlayhead: (timelineMs) => {
    let didTrim = false;
    get().mutateProject((p) => {
      const slots = getClipTimelineSlots(p);
      const slotIdx = slots.findIndex(
        (s) => timelineMs > s.timelineStartMs + 100 && timelineMs < s.timelineEndMs - 200
      );
      if (slotIdx === -1) return p;
      const slot = slots[slotIdx];
      const offsetInClip = Math.round(timelineMs - slot.timelineStartMs);
      const next = [...p.clips];
      next[slotIdx] = { ...slot.clip, sourceStartMs: slot.clip.sourceStartMs + offsetInClip };
      didTrim = true;
      return { ...p, clips: next };
    });
    if (didTrim) {
      const proj = get().project;
      if (proj) {
        const slots = getClipTimelineSlots(proj);
        const clamped = Math.min(getSequenceDurationMs(proj), Math.max(0, slots[0]?.timelineStartMs ?? 0));
        set({ currentTimeMs: Math.min(get().currentTimeMs, clamped === 0 ? 0 : get().currentTimeMs) });
      }
      get().showToast('Trimmed clip start to playhead', 'success');
    } else {
      get().showToast('Move playhead inside a clip to trim its start', 'info');
    }
    return didTrim;
  },

  trimClipEndToPlayhead: (timelineMs) => {
    let didTrim = false;
    get().mutateProject((p) => {
      const slots = getClipTimelineSlots(p);
      const slotIdx = slots.findIndex(
        (s) => timelineMs > s.timelineStartMs + 200 && timelineMs < s.timelineEndMs - 100
      );
      if (slotIdx === -1) return p;
      const slot = slots[slotIdx];
      const offsetInClip = Math.round(timelineMs - slot.timelineStartMs);
      const next = [...p.clips];
      next[slotIdx] = { ...slot.clip, sourceEndMs: slot.clip.sourceStartMs + offsetInClip };
      didTrim = true;
      return { ...p, clips: next };
    });
    if (didTrim) {
      const proj = get().project;
      if (proj) {
        const maxDur = getSequenceDurationMs(proj);
        if (get().currentTimeMs > maxDur) set({ currentTimeMs: maxDur });
      }
      get().showToast('Trimmed clip end to playhead', 'success');
    } else {
      get().showToast('Move playhead inside a clip to trim its end', 'info');
    }
    return didTrim;
  },

  applyTrimCut: (id) => {
    const proj = get().project;
    if (!proj) return false;
    const trim = proj.trimRegions.find((t) => t.id === id);
    if (!trim) return false;
    let applied = false;
    get().mutateProject((p) => {
      const slots = getClipTimelineSlots(p);
      const nextClips: RecodmeProject['clips'] = [];
      for (const slot of slots) {
        const s0 = slot.timelineStartMs;
        const s1 = slot.timelineEndMs;
        // No overlap with trim range -> keep clip intact
        if (trim.endMs <= s0 || trim.startMs >= s1) {
          nextClips.push(slot.clip);
          continue;
        }
        // Left surviving piece
        if (trim.startMs > s0 + 150) {
          nextClips.push({
            ...slot.clip,
            sourceEndMs: slot.clip.sourceStartMs + Math.round(trim.startMs - s0),
          });
        }
        // Right surviving piece
        if (trim.endMs < s1 - 150) {
          nextClips.push({
            id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            sourceStartMs: slot.clip.sourceStartMs + Math.round(trim.endMs - s0),
            sourceEndMs: slot.clip.sourceEndMs,
            muted: slot.clip.muted,
            label: `Clip ${nextClips.length + 1}`,
          });
        }
      }
      if (nextClips.length === 0) return p;
      applied = true;
      const cutDur = Math.max(0, trim.endMs - trim.startMs);
      const shiftRegion = <T extends { startMs: number; endMs: number }>(r: T): T | null => {
        if (r.endMs <= trim.startMs) return r;
        if (r.startMs >= trim.endMs) return { ...r, startMs: r.startMs - cutDur, endMs: r.endMs - cutDur };
        const ns = Math.min(r.startMs, trim.startMs);
        const ne = Math.max(ns, r.endMs - cutDur);
        return ne - ns >= 200 ? { ...r, startMs: ns, endMs: ne } : null;
      };
      return {
        ...p,
        clips: nextClips,
        trimRegions: p.trimRegions
          .filter((t) => t.id !== id)
          .map(shiftRegion)
          .filter((x): x is TrimRegion => x !== null),
        zoomRegions: p.zoomRegions.map(shiftRegion).filter((x): x is ZoomRegion => x !== null),
        speedRegions: p.speedRegions.map(shiftRegion).filter((x): x is SpeedRegion => x !== null),
        annotations: p.annotations.map(shiftRegion).filter((x): x is AnnotationRegion => x !== null),
        webcamScenes: p.webcamScenes.map(shiftRegion).filter((x): x is WebcamSceneRegion => x !== null),
      };
    });
    if (applied) {
      set({ selected: null });
      const updated = get().project;
      if (updated && get().currentTimeMs > getSequenceDurationMs(updated)) {
        set({ currentTimeMs: getSequenceDurationMs(updated) });
      }
      get().showToast('Cut applied & timeline rippled', 'success');
    } else {
      get().showToast('Cannot ripple-delete the entire video', 'info');
    }
    return applied;
  },

  deleteClip: (id) => {
    const before = get().project?.clips.length ?? 0;
    if (before <= 1) {
      get().showToast('Cannot remove the only clip — split first or add a Trim Cut', 'info');
      return false;
    }
    get().mutateProject((p) => {
      if (p.clips.length <= 1) return p;
      return { ...p, clips: p.clips.filter((c) => c.id !== id) };
    });
    const proj = get().project;
    if (proj) {
      const maxDur = getSequenceDurationMs(proj);
      if (get().currentTimeMs > maxDur) set({ currentTimeMs: maxDur });
    }
    if (get().selected?.id === id) set({ selected: null });
    return true;
  },

  moveClip: (id, dir) => {
    let moved = false;
    get().mutateProject((p) => {
      const idx = p.clips.findIndex((c) => c.id === id);
      const nextIdx = idx + dir;
      if (idx === -1 || nextIdx < 0 || nextIdx >= p.clips.length) return p;
      const arr = [...p.clips];
      const [item] = arr.splice(idx, 1);
      arr.splice(nextIdx, 0, item);
      moved = true;
      return { ...p, clips: arr };
    });
    return moved;
  },

  setCaptionCues: (cues) => get().mutateProject((p) => ({ ...p, captionCues: cues })),

  toggleCaptionDeleted: (id) =>
    get().mutateProject((p) => {
      const cue = p.captionCues.find((c) => c.id === id);
      if (!cue) return p;
      const nextDeleted = !cue.deleted;
      const nextCues = p.captionCues.map((c) => (c.id === id ? { ...c, deleted: nextDeleted } : c));
      let nextTrims = p.trimRegions.filter((t) => t.id !== `trim-cap-${id}`);
      if (nextDeleted) {
        nextTrims = [
          ...nextTrims,
          { id: `trim-cap-${id}`, startMs: cue.startMs, endMs: cue.endMs, reason: 'transcript' },
        ];
      }
      return { ...p, captionCues: nextCues, trimRegions: nextTrims };
    }),

  updateCaptionText: (id, text) =>
    get().mutateProject((p) => ({
      ...p,
      captionCues: p.captionCues.map((c) => {
        if (c.id !== id) return c;
        const tokens = text.trim().split(/\s+/).filter(Boolean);
        let nextWords = c.words || [];
        if (tokens.length === 0) {
          nextWords = [];
        } else if (nextWords.length === tokens.length) {
          // Preserve exact Groq word-level timestamps when user fixes spelling/wording 1-to-1!
          nextWords = nextWords.map((w, idx) => ({ ...w, word: tokens[idx] }));
        } else {
          // Redistribute timestamps smoothly across cue span when words are added or removed
          const span = Math.max(200, c.endMs - c.startMs);
          const step = span / tokens.length;
          nextWords = tokens.map((word, idx) => ({
            word,
            startMs: Math.round(c.startMs + idx * step),
            endMs: Math.round(c.startMs + (idx + 1) * step),
          }));
        }
        return { ...c, text, words: nextWords };
      }),
    })),

  resetStyleToDefaults: () =>
    get().mutateProject((p) => ({
      ...p,
      beautification: { ...DEFAULT_BEAUTIFICATION },
      cursor: { ...DEFAULT_CURSOR },
    })),

  clearAllZooms: () => {
    get().mutateProject((p) => ({ ...p, zoomRegions: [] }));
    if (get().selected?.kind === 'zoom') set({ selected: null });
  },

  clearAllTrims: () => {
    get().mutateProject((p) => ({ ...p, trimRegions: [] }));
    if (get().selected?.kind === 'trim') set({ selected: null });
  },

  deleteSelectedItem: () => {
    const items = get().selectedItems.length > 0 ? get().selectedItems : get().selected ? [get().selected!] : [];
    if (items.length === 0) return false;
    if (items.length === 1) {
      const sel = items[0];
      let ok = false;
      if (sel.kind === 'zoom') { get().deleteZoom(sel.id); ok = true; }
      else if (sel.kind === 'trim') { get().deleteTrim(sel.id); ok = true; }
      else if (sel.kind === 'speed') { get().deleteSpeed(sel.id); ok = true; }
      else if (sel.kind === 'webcamScene') { get().deleteWebcamScene(sel.id); ok = true; }
      else if (sel.kind === 'annotation') { get().deleteAnnotation(sel.id); ok = true; }
      else if (sel.kind === 'clip') { ok = get().deleteClip(sel.id); }
      if (ok) set({ selected: null, selectedItems: [] });
      return ok;
    }

    // Batch multi-delete in ONE undoable history snapshot (always keeping at least 1 clip!)
    const zoomIds = new Set(items.filter((i) => i.kind === 'zoom').map((i) => i.id));
    const trimIds = new Set(items.filter((i) => i.kind === 'trim').map((i) => i.id));
    const speedIds = new Set(items.filter((i) => i.kind === 'speed').map((i) => i.id));
    const annIds = new Set(items.filter((i) => i.kind === 'annotation').map((i) => i.id));
    const camIds = new Set(items.filter((i) => i.kind === 'webcamScene').map((i) => i.id));
    const clipIds = new Set(items.filter((i) => i.kind === 'clip').map((i) => i.id));

    let removedCount = 0;
    get().mutateProject((p) => {
      const remainingClips = p.clips.filter((c) => !clipIds.has(c.id));
      const nextClips = remainingClips.length > 0 ? remainingClips : [p.clips[0]];
      const nextZooms = p.zoomRegions.filter((z) => !zoomIds.has(z.id));
      const nextTrims = p.trimRegions.filter((t) => !trimIds.has(t.id));
      const nextSpeeds = p.speedRegions.filter((s) => !speedIds.has(s.id));
      const nextAnns = p.annotations.filter((a) => !annIds.has(a.id));
      const nextCams = p.webcamScenes.filter((w) => !camIds.has(w.id));
      removedCount =
        (p.clips.length - nextClips.length) +
        (p.zoomRegions.length - nextZooms.length) +
        (p.trimRegions.length - nextTrims.length) +
        (p.speedRegions.length - nextSpeeds.length) +
        (p.annotations.length - nextAnns.length) +
        (p.webcamScenes.length - nextCams.length);
      if (removedCount === 0) return p;
      return {
        ...p,
        clips: nextClips,
        zoomRegions: nextZooms,
        trimRegions: nextTrims,
        speedRegions: nextSpeeds,
        annotations: nextAnns,
        webcamScenes: nextCams,
      };
    });
    set({ selected: null, selectedItems: [] });
    if (removedCount > 0) {
      const proj = get().project;
      if (proj && get().currentTimeMs > getSequenceDurationMs(proj)) {
        set({ currentTimeMs: getSequenceDurationMs(proj) });
      }
      get().showToast(`Removed ${removedCount} selected item${removedCount > 1 ? 's' : ''}`, 'info');
      return true;
    }
    return false;
  },

  copySelected: () => {
    const { project, selected } = get();
    if (!project || !selected) return false;
    if (selected.kind === 'zoom') {
      const item = project.zoomRegions.find((z) => z.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'zoom', data: { ...item } } });
      return true;
    }
    if (selected.kind === 'trim') {
      const item = project.trimRegions.find((t) => t.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'trim', data: { ...item } } });
      return true;
    }
    if (selected.kind === 'speed') {
      const item = project.speedRegions.find((s) => s.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'speed', data: { ...item } } });
      return true;
    }
    if (selected.kind === 'annotation') {
      const item = project.annotations.find((a) => a.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'annotation', data: { ...item } } });
      return true;
    }
    if (selected.kind === 'webcamScene') {
      const item = project.webcamScenes.find((w) => w.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'webcamScene', data: { ...item } } });
      return true;
    }
    if (selected.kind === 'clip') {
      const item = project.clips.find((c) => c.id === selected.id);
      if (!item) return false;
      set({ clipboard: { kind: 'clip', data: { ...item } } });
      return true;
    }
    return false;
  },

  cutSelected: () => {
    const copied = get().copySelected();
    if (!copied) return false;
    get().deleteSelectedItem();
    return true;
  },

  pasteAtPlayhead: () => {
    const { project, clipboard, currentTimeMs } = get();
    if (!project || !clipboard) return false;
    const totalDur = getSequenceDurationMs(project);
    const idSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

    if (clipboard.kind === 'clip') {
      const id = `clip-${idSuffix}`;
      const cloned = { ...clipboard.data, id, label: `${clipboard.data.label || 'Clip'} (Copy)` };
      get().mutateProject((p) => ({ ...p, clips: [...p.clips, cloned] }));
      set({ selected: { kind: 'clip', id } });
      return true;
    }

    const span = Math.max(300, clipboard.data.endMs - clipboard.data.startMs);
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 300), Math.round(currentTimeMs)));
    const endMs = Math.min(totalDur, startMs + span);

    if (clipboard.kind === 'zoom') {
      const id = `zoom-${idSuffix}`;
      const next: ZoomRegion = { ...clipboard.data, id, startMs, endMs };
      get().mutateProject((p) => ({ ...p, zoomRegions: [...p.zoomRegions, next] }));
      set({ selected: { kind: 'zoom', id } });
      return true;
    }
    if (clipboard.kind === 'trim') {
      const id = `trim-${idSuffix}`;
      const next: TrimRegion = { ...clipboard.data, id, startMs, endMs };
      get().mutateProject((p) => ({ ...p, trimRegions: [...p.trimRegions, next] }));
      set({ selected: { kind: 'trim', id } });
      return true;
    }
    if (clipboard.kind === 'speed') {
      const id = `speed-${idSuffix}`;
      const next: SpeedRegion = { ...clipboard.data, id, startMs, endMs };
      get().mutateProject((p) => ({ ...p, speedRegions: [...p.speedRegions, next] }));
      set({ selected: { kind: 'speed', id } });
      return true;
    }
    if (clipboard.kind === 'annotation') {
      const id = `ann-${idSuffix}`;
      const next: AnnotationRegion = {
        ...clipboard.data,
        id,
        startMs,
        endMs,
        x: Math.min(0.85, clipboard.data.x + 0.03),
        y: Math.min(0.85, clipboard.data.y + 0.03),
      };
      get().mutateProject((p) => ({ ...p, annotations: [...p.annotations, next] }));
      set({ selected: { kind: 'annotation', id } });
      return true;
    }
    if (clipboard.kind === 'webcamScene') {
      const id = `cam-${idSuffix}`;
      const next: WebcamSceneRegion = { ...clipboard.data, id, startMs, endMs };
      get().mutateProject((p) => ({ ...p, webcamScenes: [...p.webcamScenes, next] }));
      set({ selected: { kind: 'webcamScene', id } });
      return true;
    }
    return false;
  },

  duplicateSelected: () => {
    if (!get().copySelected()) return false;
    return get().pasteAtPlayhead();
  },

  forceSaveNow: async () => {
    const proj = get().project;
    if (!proj) return;
    cancelAutoSave();
    set({ saveStatus: 'saving' });
    try {
      await window.recodme.saveProject(proj);
      if(get().project === proj) set({ saveStatus: 'saved' });
    } catch {
      if(get().project === proj) set({ saveStatus: 'unsaved' });
    }
  },
}));
