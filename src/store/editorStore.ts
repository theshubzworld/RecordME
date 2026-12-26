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

type SelectedItem =
  | { kind: 'zoom'; id: string }
  | { kind: 'trim'; id: string }
  | { kind: 'speed'; id: string }
  | { kind: 'annotation'; id: string }
  | { kind: 'webcamScene'; id: string }
  | { kind: 'clip'; id: string }
  | null;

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
  setSelected: (sel) => set({ selected: sel }),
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

  addTrimAt: (timeMs, durationMs = 1500) => {
    const proj = get().project;
    if (!proj) return;
    const totalDur = getSequenceDurationMs(proj);
    const id = `trim-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 300), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 300, startMs + durationMs));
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
    const id = `speed-${Date.now()}`;
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 400), Math.round(timeMs)));
    const endMs = Math.min(totalDur, Math.max(startMs + 400, startMs + 2500));
    get().mutateProject((p) => ({
      ...p,
      speedRegions: [...p.speedRegions, { id, startMs, endMs, rate }],
    }));
    set({ selected: { kind: 'speed', id } });
  },

  updateSpeed: (id, patch, recordHistory = true) =>
    get().mutateProject(
      (p) => ({
        ...p,
        speedRegions: p.speedRegions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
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
    const sel = get().selected;
    if (!sel) return false;
    if (sel.kind === 'zoom') {
      get().deleteZoom(sel.id);
      return true;
    }
    if (sel.kind === 'trim') {
      get().deleteTrim(sel.id);
      return true;
    }
    if (sel.kind === 'speed') {
      get().deleteSpeed(sel.id);
      return true;
    }
    if (sel.kind === 'webcamScene') {
      get().deleteWebcamScene(sel.id);
      return true;
    }
    if (sel.kind === 'annotation') {
      get().deleteAnnotation(sel.id);
      return true;
    }
    if (sel.kind === 'clip') {
      return get().deleteClip(sel.id);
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
