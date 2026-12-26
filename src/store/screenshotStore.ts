import { create } from 'zustand';
import type {
  RedactMode,
  ScreenshotAnnotation,
  ScreenshotBeautification,
  ScreenshotCrop,
  ScreenshotProject,
  ScreenshotTool,
} from '../../shared/types';

interface ScreenshotState {
  shot: ScreenshotProject | null;
  past: ScreenshotProject[];
  future: ScreenshotProject[];
  tool: ScreenshotTool;
  selectedId: string | null;
  clipboardAnn: ScreenshotAnnotation | null;
  saveStatus: 'saved' | 'saving' | 'unsaved';

  // Active tool defaults
  color: string;
  fillColor: string; // 'transparent' or color
  textBgColor: string;
  strokeWidth: number;
  highlighterWidth: number;
  fontSize: number;
  redactMode: RedactMode;
  redactStrength: number;
  redactFillColor: string;
  nextStepNumber: number;
  stepSize: number;
  zoomLevel: number; // 0 = Fit, or 0.25..4.0

  flushPending: () => boolean;
  setShot: (shot: ScreenshotProject | null, deleting?: boolean) => void;
  setTool: (tool: ScreenshotTool) => void;
  setSelectedId: (id: string | null) => void;
  setColor: (color: string) => void;
  setFillColor: (fill: string) => void;
  setTextBgColor: (bg: string) => void;
  setStrokeWidth: (w: number) => void;
  setHighlighterWidth: (w: number) => void;
  setFontSize: (s: number) => void;
  setRedactMode: (m: RedactMode) => void;
  setRedactStrength: (s: number) => void;
  setRedactFillColor: (c: string) => void;
  setNextStepNumber: (n: number) => void;
  setStepSize: (s: number) => void;
  setZoomLevel: (z: number) => void;

  pushHistorySnapshot: () => void;
  mutateShot: (updater: (draft: ScreenshotProject) => ScreenshotProject, recordHistory?: boolean) => void;
  undo: () => void;
  redo: () => void;

  renameShot: (name: string) => void;
  setCrop: (crop: ScreenshotCrop | null, recordHistory?: boolean) => void;
  updateBeautification: (patch: Partial<ScreenshotBeautification>) => void;

  addAnnotation: (ann: ScreenshotAnnotation) => void;
  updateAnnotation: (id: string, patch: Partial<ScreenshotAnnotation>, recordHistory?: boolean) => void;
  deleteAnnotation: (id: string) => void;
  clearAllAnnotations: () => void;
  copySelected: () => boolean;
  pasteAnnotation: () => boolean;
  duplicateSelected: () => boolean;
  forceSaveNow: () => Promise<void>;
}

let shotSaveTimer: ReturnType<typeof setTimeout> | null = null;

function cancelShotAutoSave() {
  if (shotSaveTimer) {
    clearTimeout(shotSaveTimer);
    shotSaveTimer = null;
  }
}

function scheduleShotAutoSave(
  shot: ScreenshotProject,
  setStatus: (s: 'saved' | 'saving' | 'unsaved') => void
) {
  setStatus('saving');
  cancelShotAutoSave();
  shotSaveTimer = setTimeout(async () => {
    shotSaveTimer = null;
    try {
      if (window.recodme?.saveScreenshot) {
        await window.recodme.saveScreenshot(shot);
      }
      setStatus('saved');
    } catch {
      setStatus('unsaved');
    }
  }, 450);
}

function computeNextStepNumber(shot: ScreenshotProject | null): number {
  if (!shot) return 1;
  const maxStep = shot.annotations.reduce((m, a) => (a.type === 'step' ? Math.max(m, a.number) : m), 0);
  return maxStep + 1;
}

export const useScreenshotStore = create<ScreenshotState>((set, get) => ({
  shot: null,
  past: [],
  future: [],
  tool: 'arrow',
  selectedId: null,
  clipboardAnn: null,
  saveStatus: 'saved',

  color: '#EF4444', // Crisp signal red default for arrows/shapes/pen
  fillColor: 'transparent',
  textBgColor: 'rgba(11, 11, 15, 0.88)',
  strokeWidth: 4,
  highlighterWidth: 22,
  fontSize: 24,
  redactMode: 'blur',
  redactStrength: 18,
  redactFillColor: '#0B0B0F',
  nextStepNumber: 1,
  stepSize: 16,
  zoomLevel: 0, // 0 = auto fit

  flushPending: () => {
    cancelShotAutoSave();
    const {shot, saveStatus} = get();
    if (!shot || saveStatus === 'saved' || typeof window === 'undefined') return true;
    const saved = window.recodme.flushEdit('shot',shot);
    set({saveStatus:saved ? 'saved' : 'unsaved'});
    return saved;
  },

  setShot: (shot, deleting = false) => {
    if (deleting) cancelShotAutoSave();
    else if (!get().flushPending()) return;
    set({
      shot,
      past: [],
      future: [],
      selectedId: null,
      saveStatus: 'saved',
      nextStepNumber: computeNextStepNumber(shot),
      zoomLevel: 0,
    });
  },

  setTool: (tool) => set({ tool, selectedId: tool === 'select' ? get().selectedId : null }),
  setSelectedId: (selectedId) => set({ selectedId }),
  setColor: (color) => set({ color }),
  setFillColor: (fillColor) => set({ fillColor }),
  setTextBgColor: (textBgColor) => set({ textBgColor }),
  setStrokeWidth: (strokeWidth) => set({ strokeWidth }),
  setHighlighterWidth: (highlighterWidth) => set({ highlighterWidth }),
  setFontSize: (fontSize) => set({ fontSize }),
  setRedactMode: (redactMode) => set({ redactMode }),
  setRedactStrength: (redactStrength) => set({ redactStrength }),
  setRedactFillColor: (redactFillColor) => set({ redactFillColor }),
  setNextStepNumber: (nextStepNumber) => set({ nextStepNumber: Math.max(1, Math.round(nextStepNumber)) }),
  setStepSize: (stepSize) => set({ stepSize: Math.max(10, Math.min(36, Math.round(stepSize))) }),
  setZoomLevel: (zoomLevel) => set({ zoomLevel }),

  pushHistorySnapshot: () => {
    const curr = get().shot;
    if (!curr) return;
    set((s) => ({ past: [...s.past.slice(-49), curr], future: [] }));
  },

  mutateShot: (updater, recordHistory = true) => {
    const curr = get().shot;
    if (!curr) return;
    const next = updater(curr);
    if (next === curr) return;
    set((s) => ({
      shot: next,
      past: recordHistory ? [...s.past.slice(-49), curr] : s.past,
      future: recordHistory ? [] : s.future,
    }));
    scheduleShotAutoSave(next, (saveStatus) => { if(get().shot === next) set({saveStatus}); });
  },

  undo: () => {
    const { past, shot, future } = get();
    if (!shot || past.length === 0) return;
    const prev = past[past.length - 1];
    set({
      shot: prev,
      past: past.slice(0, -1),
      future: [shot, ...future.slice(0, 49)],
      selectedId: null,
      nextStepNumber: computeNextStepNumber(prev),
    });
    scheduleShotAutoSave(prev, (saveStatus) => { if(get().shot === prev) set({saveStatus}); });
  },

  redo: () => {
    const { past, shot, future } = get();
    if (!shot || future.length === 0) return;
    const next = future[0];
    set({
      shot: next,
      past: [...past, shot],
      future: future.slice(1),
      selectedId: null,
      nextStepNumber: computeNextStepNumber(next),
    });
    scheduleShotAutoSave(next, (saveStatus) => { if(get().shot === next) set({saveStatus}); });
  },

  renameShot: (name) => get().mutateShot((s) => ({ ...s, name })),
  setCrop: (crop, recordHistory = true) => get().mutateShot((s) => ({ ...s, crop }), recordHistory),
  updateBeautification: (patch) =>
    get().mutateShot((s) => ({ ...s, beautification: { ...s.beautification, ...patch } })),

  addAnnotation: (ann) => {
    get().mutateShot((s) => ({ ...s, annotations: [...s.annotations, ann] }));
    if (ann.type === 'step') {
      set({ nextStepNumber: ann.number + 1 });
    }
    if (ann.type === 'text' || ann.type === 'redact' || ann.type === 'spotlight') {
      set({ selectedId: ann.id });
    }
  },

  updateAnnotation: (id, patch, recordHistory = true) =>
    get().mutateShot(
      (s) => ({
        ...s,
        annotations: s.annotations.map((a) => (a.id === id ? ({ ...a, ...patch } as ScreenshotAnnotation) : a)),
      }),
      recordHistory
    ),

  deleteAnnotation: (id) => {
    get().mutateShot((s) => ({ ...s, annotations: s.annotations.filter((a) => a.id !== id) }));
    const updated = get().shot;
    set((s) => ({
      selectedId: s.selectedId === id ? null : s.selectedId,
      nextStepNumber: computeNextStepNumber(updated),
    }));
  },

  clearAllAnnotations: () => {
    get().mutateShot((s) => (s.annotations.length === 0 ? s : { ...s, annotations: [] }));
    set({ selectedId: null, nextStepNumber: 1 });
  },

  copySelected: () => {
    const { shot, selectedId } = get();
    if (!shot || !selectedId) return false;
    const found = shot.annotations.find((a) => a.id === selectedId);
    if (!found) return false;
    set({ clipboardAnn: JSON.parse(JSON.stringify(found)) });
    return true;
  },

  pasteAnnotation: () => {
    const { shot, clipboardAnn } = get();
    if (!shot || !clipboardAnn) return false;
    const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const shift = 0.03;
    let clone: ScreenshotAnnotation;
    if (clipboardAnn.type === 'pen' || clipboardAnn.type === 'highlighter') {
      clone = {
        ...clipboardAnn,
        id,
        points: clipboardAnn.points.map((p) => ({ x: Math.min(0.99, p.x + shift), y: Math.min(0.99, p.y + shift) })),
      };
    } else if (clipboardAnn.type === 'arrow' || clipboardAnn.type === 'line') {
      clone = {
        ...clipboardAnn,
        id,
        x1: Math.min(0.98, clipboardAnn.x1 + shift),
        y1: Math.min(0.98, clipboardAnn.y1 + shift),
        x2: Math.min(0.98, clipboardAnn.x2 + shift),
        y2: Math.min(0.98, clipboardAnn.y2 + shift),
        cx: typeof clipboardAnn.cx === 'number' ? Math.min(0.98, clipboardAnn.cx + shift) : undefined,
        cy: typeof clipboardAnn.cy === 'number' ? Math.min(0.98, clipboardAnn.cy + shift) : undefined,
      };
    } else if (clipboardAnn.type === 'step') {
      const nextNum = get().nextStepNumber;
      clone = {
        ...clipboardAnn,
        id,
        number: nextNum,
        x: Math.min(0.96, clipboardAnn.x + shift),
        y: Math.min(0.96, clipboardAnn.y + shift),
      };
    } else if (clipboardAnn.type === 'text') {
      clone = {
        ...clipboardAnn,
        id,
        x: Math.min(0.92, clipboardAnn.x + shift),
        y: Math.min(0.92, clipboardAnn.y + shift),
      };
    } else if (
      clipboardAnn.type === 'rect' ||
      clipboardAnn.type === 'ellipse' ||
      clipboardAnn.type === 'redact' ||
      clipboardAnn.type === 'spotlight'
    ) {
      clone = {
        ...clipboardAnn,
        id,
        x: Math.min(1 - clipboardAnn.width, clipboardAnn.x + shift),
        y: Math.min(1 - clipboardAnn.height, clipboardAnn.y + shift),
      };
    } else {
      return false;
    }
    get().addAnnotation(clone);
    set({ selectedId: id });
    return true;
  },

  duplicateSelected: () => {
    if (!get().copySelected()) return false;
    return get().pasteAnnotation();
  },

  forceSaveNow: async () => {
    const shot = get().shot;
    if (!shot) return;
    cancelShotAutoSave();
    set({ saveStatus: 'saving' });
    try {
      await window.recodme.saveScreenshot(shot);
      if(get().shot === shot) set({ saveStatus: 'saved' });
    } catch {
      if(get().shot === shot) set({ saveStatus: 'unsaved' });
    }
  },
}));
