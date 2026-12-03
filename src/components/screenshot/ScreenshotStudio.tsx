import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  ClipboardCopy,
  Copy,
  Crop,
  Download,
  Eraser,
  Focus,
  Hash,
  Highlighter,
  Minus,
  MousePointer2,
  Pen,
  Redo2,
  RotateCcw,
  Save,
  ScanText,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { resolveStudioGradient, STUDIO_GRADIENTS, STUDIO_SOLID_SWATCHES } from '../../../shared/presets';
import type {
  AspectRatioPreset,
  DeviceFramePreset,
  RedactMode,
  ScreenshotAnnotation,
  ScreenshotCrop,
  ScreenshotTool,
} from '../../../shared/types';
import {
  computeScreenshotLayout,
  getAnnotationNormalizedBounds,
  hitTestScreenshotAnnotation,
  renderScreenshotFrame,
  type ScreenshotLayout,
} from '../../engine/ScreenshotCompositor';
import { useScreenshotStore } from '../../store/screenshotStore';
import { useEditorStore } from '../../store/editorStore';

const SWATCHES = [
  '#EF4444', // Red
  '#F59E0B', // Amber
  '#10B981', // Emerald
  '#38BDF8', // Sky
  '#8B6EFF', // Violet
  '#EC4899', // Pink
  '#FFFFFF', // White
  '#0B0B0F', // Obsidian
];

const TOOLS: { id: ScreenshotTool; label: string; key: string; icon: React.FC<{ className?: string }>; dividerAfter?: boolean }[] = [
  { id: 'select', label: 'Select / Move', key: 'V', icon: MousePointer2, dividerAfter: true },
  { id: 'pen', label: 'Freehand Pen', key: 'P', icon: Pen },
  { id: 'highlighter', label: 'Highlighter', key: 'H', icon: Highlighter, dividerAfter: true },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: ArrowUpRight },
  { id: 'line', label: 'Line', key: 'L', icon: Minus },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: Square },
  { id: 'ellipse', label: 'Circle / Ellipse', key: 'O', icon: Circle, dividerAfter: true },
  { id: 'text', label: 'Write Text', key: 'T', icon: Type },
  { id: 'step', label: 'Step Numbers (1, 2, 3)', key: 'N', icon: Hash, dividerAfter: true },
  { id: 'redact', label: 'Hide / Blur / Pixelate', key: 'B', icon: ShieldAlert },
  { id: 'spotlight', label: 'Spotlight Focus', key: 'S', icon: Focus, dividerAfter: true },
  { id: 'crop', label: 'Crop Image', key: 'C', icon: Crop },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: Eraser },
];

type BoxDragMode = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
type LineHandleMode = 'move' | 'p1' | 'p2' | 'cp';

export const ScreenshotStudio: React.FC = () => {
  const shot = useScreenshotStore((s) => s.shot);
  const tool = useScreenshotStore((s) => s.tool);
  const selectedId = useScreenshotStore((s) => s.selectedId);
  const pastLen = useScreenshotStore((s) => s.past.length);
  const futureLen = useScreenshotStore((s) => s.future.length);
  const color = useScreenshotStore((s) => s.color);
  const fillColor = useScreenshotStore((s) => s.fillColor);
  const textBgColor = useScreenshotStore((s) => s.textBgColor);
  const strokeWidth = useScreenshotStore((s) => s.strokeWidth);
  const highlighterWidth = useScreenshotStore((s) => s.highlighterWidth);
  const fontSize = useScreenshotStore((s) => s.fontSize);
  const redactMode = useScreenshotStore((s) => s.redactMode);
  const redactStrength = useScreenshotStore((s) => s.redactStrength);
  const redactFillColor = useScreenshotStore((s) => s.redactFillColor);
  const nextStepNumber = useScreenshotStore((s) => s.nextStepNumber);
  const stepSize = useScreenshotStore((s) => s.stepSize);
  const zoomLevel = useScreenshotStore((s) => s.zoomLevel);

  const setTool = useScreenshotStore((s) => s.setTool);
  const setSelectedId = useScreenshotStore((s) => s.setSelectedId);
  const setColor = useScreenshotStore((s) => s.setColor);
  const setFillColor = useScreenshotStore((s) => s.setFillColor);
  const setTextBgColor = useScreenshotStore((s) => s.setTextBgColor);
  const setStrokeWidth = useScreenshotStore((s) => s.setStrokeWidth);
  const setHighlighterWidth = useScreenshotStore((s) => s.setHighlighterWidth);
  const setFontSize = useScreenshotStore((s) => s.setFontSize);
  const setRedactMode = useScreenshotStore((s) => s.setRedactMode);
  const setRedactStrength = useScreenshotStore((s) => s.setRedactStrength);
  const setRedactFillColor = useScreenshotStore((s) => s.setRedactFillColor);
  const setNextStepNumber = useScreenshotStore((s) => s.setNextStepNumber);
  const setStepSize = useScreenshotStore((s) => s.setStepSize);
  const setZoomLevel = useScreenshotStore((s) => s.setZoomLevel);
  const pushHistorySnapshot = useScreenshotStore((s) => s.pushHistorySnapshot);
  const undo = useScreenshotStore((s) => s.undo);
  const redo = useScreenshotStore((s) => s.redo);
  const setCrop = useScreenshotStore((s) => s.setCrop);
  const updateBeautification = useScreenshotStore((s) => s.updateBeautification);
  const addAnnotation = useScreenshotStore((s) => s.addAnnotation);
  const updateAnnotation = useScreenshotStore((s) => s.updateAnnotation);
  const deleteAnnotation = useScreenshotStore((s) => s.deleteAnnotation);
  const clearAllAnnotations = useScreenshotStore((s) => s.clearAllAnnotations);
  const duplicateSelected = useScreenshotStore((s) => s.duplicateSelected);
  const copySelected = useScreenshotStore((s) => s.copySelected);
  const pasteAnnotation = useScreenshotStore((s) => s.pasteAnnotation);
  const showToast = useEditorStore((s) => s.showToast);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const rawImgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoadedKey, setImgLoadedKey] = useState(0);
  const [layout, setLayout] = useState<ScreenshotLayout | null>(null);
  const [canvasRect, setCanvasRect] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [previewAnn, setPreviewAnn] = useState<ScreenshotAnnotation | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [exportFmt, setExportFmt] = useState<'png' | 'jpg' | 'webp'>('png');
  const [draftCrop, setDraftCrop] = useState<ScreenshotCrop>({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 });
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrResult, setOcrResult] = useState<{ text: string; ms: number } | null>(null);

  const drawRef = useRef<{
    kind: 'draw' | 'erase' | 'box-edit' | 'line-edit' | 'point-move' | 'crop-edit';
    startNx: number;
    startNy: number;
    draft?: ScreenshotAnnotation;
    targetId?: string;
    boxMode?: BoxDragMode;
    lineMode?: LineHandleMode;
    origBox?: { x: number; y: number; width: number; height: number };
    origLine?: { x1: number; y1: number; x2: number; y2: number; cx?: number; cy?: number };
    origPoints?: { x: number; y: number }[];
    origPt?: { x: number; y: number };
    origCrop?: ScreenshotCrop;
  } | null>(null);

  // Load raw screenshot image & clear transient OCR/text/preview state whenever active shot changes
  useEffect(() => {
    setOcrResult(null);
    setEditingTextId(null);
    setPreviewAnn(null);
    if (!shot) {
      rawImgRef.current = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      rawImgRef.current = img;
      setImgLoadedKey((k) => k + 1);
    };
    img.src = window.recodme.getMediaUrl(shot.imageFile);
  }, [shot?.id, shot?.imageFile]);

  // Initialize draft crop when entering Crop tool
  useEffect(() => {
    if (tool === 'crop' && shot) {
      setDraftCrop(shot.crop || { x: 0.04, y: 0.04, width: 0.92, height: 0.92 });
    }
  }, [tool, shot?.id]);

  // Render canvas whenever shot, loaded image, or in-progress preview stroke updates
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = rawImgRef.current;
    if (!canvas || !img || !shot) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // When in Crop tool, temporarily show full uncropped image so user can adjust crop boundaries freely
    const renderShot = tool === 'crop' ? { ...shot, crop: null, beautification: { ...shot.beautification, enabled: false } } : shot;
    const nextLayout = renderScreenshotFrame(ctx, img, renderShot, previewAnn);
    setLayout(nextLayout);
  }, [shot, imgLoadedKey, previewAnn, tool]);

  // Sub-pixel ResizeObserver keeping interactive overlays locked 0.00px to the rendered <canvas>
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
  }, [shot?.id, shot?.beautification.enabled, shot?.beautification.aspectRatio, shot?.crop, zoomLevel, tool, imgLoadedKey]);

  const renderFinalDataUrl = useCallback(
    (format: 'png' | 'jpg' | 'webp' = 'png'): string | null => {
      const img = rawImgRef.current;
      if (!img || !shot) return null;
      const off = document.createElement('canvas');
      const ctx = off.getContext('2d');
      if (!ctx) return null;
      renderScreenshotFrame(ctx, img, shot, null);
      const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      return off.toDataURL(mime, 0.94);
    },
    [shot]
  );

  const handleCopyToClipboard = useCallback(async () => {
    const dataUrl = renderFinalDataUrl('png');
    if (!dataUrl) return;
    const ok = await window.recodme.copyScreenshotDataUrl(dataUrl);
    if (ok) {
      setCopiedFlash(true);
      setTimeout(() => setCopiedFlash(false), 1600);
      showToast('Copied screenshot image to Windows clipboard (Ctrl+V anywhere!)', 'success');
    } else {
      showToast('Failed to copy image to clipboard', 'error');
    }
  }, [renderFinalDataUrl, showToast]);

  const handleRunStudioOcr = useCallback(async () => {
    if (!shot || !rawImgRef.current || ocrBusy) return;
    setOcrBusy(true);
    try {
      // Run OCR on the cropped raw image (clean text without pen/blur/backdrop interfering!)
      const rawOnlyShot = { ...shot, annotations: [], beautification: { ...shot.beautification, enabled: false } };
      const off = document.createElement('canvas');
      const ctx = off.getContext('2d');
      if (!ctx) return;
      renderScreenshotFrame(ctx, rawImgRef.current, rawOnlyShot, null);
      const dataUrl = off.toDataURL('image/png');
      const res = await window.recodme.recognizeOcrDataUrl(dataUrl);
      if (res.ok && res.text.trim()) {
        setOcrResult({ text: res.text, ms: res.elapsedMs });
        showToast(`Extracted ${res.lines.length} lines in ${res.elapsedMs}ms — copied to clipboard!`, 'success');
      } else {
        setOcrResult({ text: '', ms: res.elapsedMs });
        showToast(res.error || 'No text detected in this screenshot', 'info');
      }
    } catch {
      showToast('Windows OCR failed', 'error');
    } finally {
      setOcrBusy(false);
    }
  }, [shot, ocrBusy, showToast]);

  const handleExport = useCallback(
    async (saveAs = false) => {
      if (!shot) return;
      const dataUrl = renderFinalDataUrl(exportFmt);
      if (!dataUrl) return;
      const res = await window.recodme.exportScreenshotDataUrl({
        dataUrl,
        baseName: shot.name,
        format: exportFmt,
        saveAs,
      });
      if (res?.outputPath) {
        showToast(`Saved ${exportFmt.toUpperCase()} to ${res.outputPath.split(/[\\/]/).pop()}`, 'success');
      }
    },
    [shot, exportFmt, renderFinalDataUrl, showToast]
  );

  // Keyboard shortcuts for fast paint workflow (respecting open modals!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('[data-studio-modal]')) return;
      if (!shot) return;

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopyToClipboard();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        useScreenshotStore.getState().forceSaveNow();
        showToast('Screenshot saved', 'success');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        if (copySelected()) {
          showToast('Copied annotation', 'info');
        } else {
          // If no annotation is selected, Ctrl+C conveniently copies the whole annotated screenshot image!
          handleCopyToClipboard();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (pasteAnnotation()) {
          e.preventDefault();
          showToast('Pasted annotation', 'success');
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (duplicateSelected()) {
          e.preventDefault();
          showToast('Duplicated annotation', 'info');
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          deleteAnnotation(selectedId);
        }
        return;
      }
      if (e.key === 'Escape') {
        setEditingTextId(null);
        setSelectedId(null);
        if (tool === 'crop') setTool('select');
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        const match = TOOLS.find((t) => t.key.toLowerCase() === lower);
        if (match) {
          e.preventDefault();
          setTool(match.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shot,
    selectedId,
    tool,
    handleCopyToClipboard,
    undo,
    redo,
    copySelected,
    pasteAnnotation,
    duplicateSelected,
    deleteAnnotation,
    setSelectedId,
    setTool,
    showToast,
  ]);

  if (!shot) return null;

  // Map CSS overlay rect of `layout.imageRect` inside `stageWrapperRef`
  const imgOverlayRect =
    layout && canvasRect.width > 0 && canvasRect.height > 0
      ? {
          left: canvasRect.left + (layout.imageRect.x / layout.canvasW) * canvasRect.width,
          top: canvasRect.top + (layout.imageRect.y / layout.canvasH) * canvasRect.height,
          width: (layout.imageRect.w / layout.canvasW) * canvasRect.width,
          height: (layout.imageRect.h / layout.canvasH) * canvasRect.height,
        }
      : { left: 0, top: 0, width: 0, height: 0 };

  function clientToImageNorm(clientX: number, clientY: number): { nx: number; ny: number } | null {
    const wrapper = stageWrapperRef.current;
    if (!wrapper || imgOverlayRect.width <= 0 || imgOverlayRect.height <= 0) return null;
    const wRect = wrapper.getBoundingClientRect();
    const nx = (clientX - (wRect.left + imgOverlayRect.left)) / imgOverlayRect.width;
    const ny = (clientY - (wRect.top + imgOverlayRect.top)) / imgOverlayRect.height;
    return {
      nx: Math.max(0, Math.min(1, nx)),
      ny: Math.max(0, Math.min(1, ny)),
    };
  }

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!shot || !layout || tool === 'crop') return;
    if (e.button !== 0) return;
    const pt = clientToImageNorm(e.clientX, e.clientY);
    if (!pt) return;
    setEditingTextId(null);

    if (tool === 'select') {
      // Hit-test topmost annotation first
      let hit: ScreenshotAnnotation | null = null;
      for (let i = shot.annotations.length - 1; i >= 0; i--) {
        if (hitTestScreenshotAnnotation(shot.annotations[i], pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
          hit = shot.annotations[i];
          break;
        }
      }
      if (!hit) {
        setSelectedId(null);
        return;
      }
      setSelectedId(hit.id);
      pushHistorySnapshot();
      if (hit.type === 'rect' || hit.type === 'ellipse' || hit.type === 'redact' || hit.type === 'spotlight') {
        drawRef.current = {
          kind: 'box-edit',
          startNx: pt.nx,
          startNy: pt.ny,
          targetId: hit.id,
          boxMode: 'move',
          origBox: { x: hit.x, y: hit.y, width: hit.width, height: hit.height },
        };
      } else if (hit.type === 'arrow' || hit.type === 'line') {
        drawRef.current = {
          kind: 'line-edit',
          startNx: pt.nx,
          startNy: pt.ny,
          targetId: hit.id,
          lineMode: 'move',
          origLine: { x1: hit.x1, y1: hit.y1, x2: hit.x2, y2: hit.y2, cx: hit.cx, cy: hit.cy },
        };
      } else if (hit.type === 'pen' || hit.type === 'highlighter') {
        drawRef.current = {
          kind: 'point-move',
          startNx: pt.nx,
          startNy: pt.ny,
          targetId: hit.id,
          origPoints: hit.points.map((p) => ({ ...p })),
        };
      } else if (hit.type === 'text' || hit.type === 'step') {
        drawRef.current = {
          kind: 'point-move',
          startNx: pt.nx,
          startNy: pt.ny,
          targetId: hit.id,
          origPt: { x: hit.x, y: hit.y },
        };
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'eraser') {
      drawRef.current = { kind: 'erase', startNx: pt.nx, startNy: pt.ny };
      for (let i = shot.annotations.length - 1; i >= 0; i--) {
        if (hitTestScreenshotAnnotation(shot.annotations[i], pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
          deleteAnnotation(shot.annotations[i].id);
          break;
        }
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'step') {
      // If user clicks an existing Step badge, grab & drag it instead of double-stamping on top!
      for (let i = shot.annotations.length - 1; i >= 0; i--) {
        const existing = shot.annotations[i];
        if (existing.type === 'step' && hitTestScreenshotAnnotation(existing, pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
          setSelectedId(existing.id);
          pushHistorySnapshot();
          drawRef.current = {
            kind: 'point-move',
            startNx: pt.nx,
            startNy: pt.ny,
            targetId: existing.id,
            origPt: { x: existing.x, y: existing.y },
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          return;
        }
      }
      const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      addAnnotation({
        id,
        type: 'step',
        x: pt.nx,
        y: pt.ny,
        number: nextStepNumber,
        color,
        textColor: color.toLowerCase() === '#ffffff' ? '#0B0B0F' : '#FFFFFF',
        size: stepSize,
      });
      setSelectedId(id);
      return;
    }

    if (tool === 'text') {
      // If user clicks an existing Text note, grab & drag it instead of spawning a duplicate!
      for (let i = shot.annotations.length - 1; i >= 0; i--) {
        const existing = shot.annotations[i];
        if (existing.type === 'text' && hitTestScreenshotAnnotation(existing, pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
          setSelectedId(existing.id);
          pushHistorySnapshot();
          drawRef.current = {
            kind: 'point-move',
            startNx: pt.nx,
            startNy: pt.ny,
            targetId: existing.id,
            origPt: { x: existing.x, y: existing.y },
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          return;
        }
      }
      const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const isNoBox = textBgColor === 'transparent';
      const isDarkPill = textBgColor.startsWith('rgba(11');
      const bg = isNoBox ? 'transparent' : isDarkPill ? textBgColor : color;
      const fg = isNoBox ? color : bg.toLowerCase() === '#ffffff' ? '#0B0B0F' : '#FFFFFF';
      addAnnotation({
        id,
        type: 'text',
        x: Math.min(0.85, pt.nx),
        y: Math.min(0.9, pt.ny),
        text: 'Type note…',
        color: fg,
        backgroundColor: bg,
        fontSize,
        bold: true,
      });
      setSelectedId(id);
      setEditingTextId(id);
      return;
    }

    const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    let draft: ScreenshotAnnotation;
    if (tool === 'pen' || tool === 'highlighter') {
      draft = {
        id,
        type: tool,
        points: [{ x: pt.nx, y: pt.ny }],
        color,
        strokeWidth: tool === 'highlighter' ? highlighterWidth : strokeWidth,
        opacity: tool === 'highlighter' ? 0.44 : 1,
      };
    } else if (tool === 'arrow' || tool === 'line') {
      draft = {
        id,
        type: tool,
        x1: pt.nx,
        y1: pt.ny,
        x2: pt.nx,
        y2: pt.ny,
        color,
        strokeWidth,
      };
    } else if (tool === 'redact') {
      draft = {
        id,
        type: 'redact',
        x: pt.nx,
        y: pt.ny,
        width: 0.005,
        height: 0.005,
        mode: redactMode,
        strength: redactStrength,
        fillColor: redactFillColor,
      };
    } else if (tool === 'spotlight') {
      draft = {
        id,
        type: 'spotlight',
        x: pt.nx,
        y: pt.ny,
        width: 0.005,
        height: 0.005,
        cornerRadius: 10,
      };
    } else {
      draft = {
        id,
        type: tool === 'ellipse' ? 'ellipse' : 'rect',
        x: pt.nx,
        y: pt.ny,
        width: 0.005,
        height: 0.005,
        color,
        fillColor,
        strokeWidth,
        cornerRadius: 8,
      };
    }

    drawRef.current = { kind: 'draw', startNx: pt.nx, startNy: pt.ny, draft };
    setPreviewAnn(draft);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drawRef.current;
    if (!d || !shot || !layout) return;
    const pt = clientToImageNorm(e.clientX, e.clientY);
    if (!pt) return;

    if (d.kind === 'erase') {
      for (let i = shot.annotations.length - 1; i >= 0; i--) {
        if (hitTestScreenshotAnnotation(shot.annotations[i], pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
          deleteAnnotation(shot.annotations[i].id);
          break;
        }
      }
      return;
    }

    if (d.kind === 'draw' && d.draft) {
      const a = d.draft;
      let next: ScreenshotAnnotation = a;
      if (a.type === 'pen' || a.type === 'highlighter') {
        const last = a.points[a.points.length - 1];
        if (!last || Math.hypot(pt.nx - last.x, pt.ny - last.y) > 0.003) {
          next = { ...a, points: [...a.points, { x: pt.nx, y: pt.ny }] };
        }
      } else if (a.type === 'arrow' || a.type === 'line') {
        let x2 = pt.nx;
        let y2 = pt.ny;
        if (e.shiftKey) {
          const dx = (x2 - a.x1) * layout.imageRect.w;
          const dy = (y2 - a.y1) * layout.imageRect.h;
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const dist = Math.hypot(dx, dy);
          x2 = Math.max(0, Math.min(1, a.x1 + (Math.cos(ang) * dist) / layout.imageRect.w));
          y2 = Math.max(0, Math.min(1, a.y1 + (Math.sin(ang) * dist) / layout.imageRect.h));
        }
        next = { ...a, x2, y2 };
      } else if (a.type === 'rect' || a.type === 'ellipse' || a.type === 'redact' || a.type === 'spotlight') {
        let x2 = pt.nx;
        let y2 = pt.ny;
        if (e.shiftKey && (a.type === 'rect' || a.type === 'ellipse')) {
          const dxPx = (x2 - d.startNx) * layout.imageRect.w;
          const dyPx = (y2 - d.startNy) * layout.imageRect.h;
          const side = Math.max(Math.abs(dxPx), Math.abs(dyPx));
          x2 = Math.max(0, Math.min(1, d.startNx + (Math.sign(dxPx || 1) * side) / layout.imageRect.w));
          y2 = Math.max(0, Math.min(1, d.startNy + (Math.sign(dyPx || 1) * side) / layout.imageRect.h));
        }
        const x = Math.min(d.startNx, x2);
        const y = Math.min(d.startNy, y2);
        const width = Math.max(0.005, Math.abs(x2 - d.startNx));
        const height = Math.max(0.005, Math.abs(y2 - d.startNy));
        next = { ...a, x, y, width, height };
      }
      d.draft = next;
      setPreviewAnn(next);
      return;
    }

    if (d.kind === 'box-edit' && d.targetId && d.origBox && d.boxMode) {
      const dx = pt.nx - d.startNx;
      const dy = pt.ny - d.startNy;
      const o = d.origBox;
      const minSz = 0.025;
      if (d.boxMode === 'move') {
        updateAnnotation(
          d.targetId,
          {
            x: Math.max(0, Math.min(1 - o.width, o.x + dx)),
            y: Math.max(0, Math.min(1 - o.height, o.y + dy)),
          } as Partial<ScreenshotAnnotation>,
          false
        );
        return;
      }
      let left = o.x;
      let top = o.y;
      let right = o.x + o.width;
      let bottom = o.y + o.height;
      if (d.boxMode.includes('w')) left = Math.max(0, Math.min(right - minSz, o.x + dx));
      if (d.boxMode.includes('e')) right = Math.min(1, Math.max(left + minSz, o.x + o.width + dx));
      if (d.boxMode.includes('n')) top = Math.max(0, Math.min(bottom - minSz, o.y + dy));
      if (d.boxMode.includes('s')) bottom = Math.min(1, Math.max(top + minSz, o.y + o.height + dy));
      updateAnnotation(
        d.targetId,
        { x: left, y: top, width: right - left, height: bottom - top } as Partial<ScreenshotAnnotation>,
        false
      );
      return;
    }

    if (d.kind === 'line-edit' && d.targetId && d.origLine && d.lineMode) {
      const dx = pt.nx - d.startNx;
      const dy = pt.ny - d.startNy;
      const o = d.origLine;
      if (d.lineMode === 'move') {
        updateAnnotation(
          d.targetId,
          {
            x1: Math.max(0, Math.min(1, o.x1 + dx)),
            y1: Math.max(0, Math.min(1, o.y1 + dy)),
            x2: Math.max(0, Math.min(1, o.x2 + dx)),
            y2: Math.max(0, Math.min(1, o.y2 + dy)),
            ...(typeof o.cx === 'number' && typeof o.cy === 'number'
              ? { cx: Math.max(0, Math.min(1, o.cx + dx)), cy: Math.max(0, Math.min(1, o.cy + dy)) }
              : {}),
          } as Partial<ScreenshotAnnotation>,
          false
        );
      } else if (d.lineMode === 'p1') {
        updateAnnotation(d.targetId, { x1: pt.nx, y1: pt.ny } as Partial<ScreenshotAnnotation>, false);
      } else if (d.lineMode === 'p2') {
        updateAnnotation(d.targetId, { x2: pt.nx, y2: pt.ny } as Partial<ScreenshotAnnotation>, false);
      } else if (d.lineMode === 'cp') {
        updateAnnotation(d.targetId, { cx: pt.nx, cy: pt.ny } as Partial<ScreenshotAnnotation>, false);
      }
      return;
    }

    if (d.kind === 'point-move' && d.targetId) {
      const dx = pt.nx - d.startNx;
      const dy = pt.ny - d.startNy;
      if (d.origPoints) {
        updateAnnotation(
          d.targetId,
          {
            points: d.origPoints.map((p) => ({
              x: Math.max(0, Math.min(1, p.x + dx)),
              y: Math.max(0, Math.min(1, p.y + dy)),
            })),
          } as Partial<ScreenshotAnnotation>,
          false
        );
      } else if (d.origPt) {
        updateAnnotation(
          d.targetId,
          {
            x: Math.max(0, Math.min(0.97, d.origPt.x + dx)),
            y: Math.max(0, Math.min(0.97, d.origPt.y + dy)),
          } as Partial<ScreenshotAnnotation>,
          false
        );
      }
      return;
    }

    if (d.kind === 'crop-edit' && d.origCrop && d.boxMode) {
      const dx = pt.nx - d.startNx;
      const dy = pt.ny - d.startNy;
      const o = d.origCrop;
      const minSz = 0.08;
      if (d.boxMode === 'move') {
        setDraftCrop({
          x: Math.max(0, Math.min(1 - o.width, o.x + dx)),
          y: Math.max(0, Math.min(1 - o.height, o.y + dy)),
          width: o.width,
          height: o.height,
        });
        return;
      }
      let left = o.x;
      let top = o.y;
      let right = o.x + o.width;
      let bottom = o.y + o.height;
      if (d.boxMode.includes('w')) left = Math.max(0, Math.min(right - minSz, o.x + dx));
      if (d.boxMode.includes('e')) right = Math.min(1, Math.max(left + minSz, o.x + o.width + dx));
      if (d.boxMode.includes('n')) top = Math.max(0, Math.min(bottom - minSz, o.y + dy));
      if (d.boxMode.includes('s')) bottom = Math.min(1, Math.max(top + minSz, o.y + o.height + dy));
      setDraftCrop({ x: left, y: top, width: right - left, height: bottom - top });
    }
  }

  function handleCanvasPointerUp() {
    const d = drawRef.current;
    drawRef.current = null;
    if (d?.kind === 'draw' && d.draft) {
      const a = d.draft;
      setPreviewAnn(null);
      const valid =
        a.type === 'pen' || a.type === 'highlighter'
          ? a.points.length >= 2
          : a.type === 'arrow' || a.type === 'line'
            ? Math.hypot(a.x2 - a.x1, a.y2 - a.y1) > 0.01
            : a.type === 'rect' || a.type === 'ellipse' || a.type === 'redact' || a.type === 'spotlight'
              ? a.width > 0.01 && a.height > 0.01
              : true;
      if (valid) addAnnotation(a);
    }
  }

  function startBoxHandleDrag(e: React.PointerEvent, ann: ScreenshotAnnotation, mode: BoxDragMode) {
    e.stopPropagation();
    const pt = clientToImageNorm(e.clientX, e.clientY);
    if (!pt) return;
    if (ann.type !== 'rect' && ann.type !== 'ellipse' && ann.type !== 'redact' && ann.type !== 'spotlight') return;
    pushHistorySnapshot();
    drawRef.current = {
      kind: 'box-edit',
      startNx: pt.nx,
      startNy: pt.ny,
      targetId: ann.id,
      boxMode: mode,
      origBox: { x: ann.x, y: ann.y, width: ann.width, height: ann.height },
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function startLineHandleDrag(e: React.PointerEvent, ann: ScreenshotAnnotation, mode: LineHandleMode) {
    e.stopPropagation();
    const pt = clientToImageNorm(e.clientX, e.clientY);
    if (!pt || (ann.type !== 'arrow' && ann.type !== 'line')) return;
    pushHistorySnapshot();
    drawRef.current = {
      kind: 'line-edit',
      startNx: pt.nx,
      startNy: pt.ny,
      targetId: ann.id,
      lineMode: mode,
      origLine: { x1: ann.x1, y1: ann.y1, x2: ann.x2, y2: ann.y2, cx: ann.cx, cy: ann.cy },
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function startCropHandleDrag(e: React.PointerEvent, mode: BoxDragMode) {
    e.stopPropagation();
    const pt = clientToImageNorm(e.clientX, e.clientY);
    if (!pt) return;
    drawRef.current = {
      kind: 'crop-edit',
      startNx: pt.nx,
      startNy: pt.ny,
      boxMode: mode,
      origCrop: { ...draftCrop },
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function applyCropAspectPreset(ratio: number | null) {
    if (!ratio) {
      setDraftCrop({ x: 0.04, y: 0.04, width: 0.92, height: 0.92 });
      return;
    }
    const imgRatio = shot!.width / Math.max(1, shot!.height);
    let w = 0.86;
    let h = (w * imgRatio) / ratio;
    if (h > 0.86) {
      h = 0.86;
      w = (h * ratio) / imgRatio;
    }
    setDraftCrop({ x: (1 - w) / 2, y: (1 - h) / 2, width: w, height: h });
  }

  const selectedAnn = selectedId ? shot.annotations.find((a) => a.id === selectedId) || null : null;
  const editingTextAnn = editingTextId
    ? shot.annotations.find((a): a is Extract<ScreenshotAnnotation, { type: 'text' }> => a.id === editingTextId && a.type === 'text') || null
    : null;

  const canvasCursorClass =
    tool === 'select'
      ? 'cursor-default'
      : tool === 'text'
        ? 'cursor-text'
        : tool === 'eraser'
          ? 'cursor-cell'
          : 'cursor-crosshair';

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-obsidian-950">
      {/* Top Paint & Redact Toolbelt (Generous hit targets, high-contrast icons, grouped dividers) */}
      <div className="h-14 px-3.5 border-b border-white/[0.08] bg-obsidian-900 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            const active = tool === t.id;
            return (
              <React.Fragment key={t.id}>
                <button
                  onClick={() => setTool(t.id)}
                  title={`${t.label} (${t.key})`}
                  className={`w-9 h-9 rounded-xl transition relative flex items-center justify-center ${
                    active
                      ? 'bg-ambercore-500 text-white shadow-amberGlow'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                </button>
                {t.dividerAfter && <div className="h-5 w-px bg-white/10 mx-1" />}
              </React.Fragment>
            );
          })}

          <div className="h-5 w-px bg-white/10 mx-1" />

          <button
            onClick={undo}
            disabled={pastLen === 0}
            title="Undo (Ctrl+Z)"
            className="w-9 h-9 rounded-xl text-slate-300 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center"
          >
            <Undo2 className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={redo}
            disabled={futureLen === 0}
            title="Redo (Ctrl+Y)"
            className="w-9 h-9 rounded-xl text-slate-300 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center"
          >
            <Redo2 className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={() => {
              clearAllAnnotations();
              showToast('Cleared all annotations', 'info');
            }}
            disabled={shot.annotations.length === 0}
            title="Clear All Annotations"
            className="w-9 h-9 rounded-xl text-slate-300 hover:text-red-400 hover:bg-red-500/10 disabled:opacity-30 flex items-center justify-center"
          >
            <Trash2 className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Zoom + Instant Copy / Save Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5 bg-obsidian-800 border border-white/[0.1] rounded-xl p-0.5">
            <button
              onClick={() => setZoomLevel(Math.max(0.25, (zoomLevel || 1) - 0.25))}
              title="Zoom Out"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              onClick={() => setZoomLevel(zoomLevel === 0 ? 1 : 0)}
              title="Toggle Fit / 100%"
              className="px-2.5 py-1 text-xs font-mono font-bold text-slate-200 hover:text-ambercore-400"
            >
              {zoomLevel === 0 ? 'Fit' : `${Math.round(zoomLevel * 100)}%`}
            </button>
            <button
              onClick={() => setZoomLevel(Math.min(3, (zoomLevel || 1) + 0.25))}
              title="Zoom In"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          <button
            disabled={ocrBusy}
            onClick={handleRunStudioOcr}
            title="Extract Text via Windows Native OCR (copies straight to clipboard)"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-400 font-bold text-xs transition disabled:opacity-50"
          >
            <ScanText className="w-4 h-4" />
            {ocrBusy ? 'OCR…' : 'Copy Text'}
          </button>

          <button
            onClick={handleCopyToClipboard}
            title="Copy Annotated Image to Clipboard (Ctrl+Shift+C)"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
          >
            {copiedFlash ? <Check className="w-4 h-4" /> : <ClipboardCopy className="w-4 h-4" />}
            {copiedFlash ? 'Copied!' : 'Copy Image'}
          </button>

          <button
            onClick={() => handleExport(false)}
            title="Save directly to Screenshots/Exports folder"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-bold text-slate-200 transition"
          >
            <Save className="w-4 h-4 text-ambercore-400" />
            Save {exportFmt.toUpperCase()}
          </button>
        </div>
      </div>

      {/* Workspace Body: Interactive Paint Stage + Right Properties/Beautify Sidebar */}
      <div className="flex-1 flex min-h-0">
        {/* Interactive Canvas Stage */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-obsidian-950 relative overflow-auto p-6">
          <div
            ref={stageWrapperRef}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            className={`relative flex-1 flex items-center justify-center min-h-0 min-w-0 ${canvasCursorClass}`}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown as unknown as React.PointerEventHandler<HTMLCanvasElement>}
              onDoubleClick={(e) => {
                if (!layout) return;
                const pt = clientToImageNorm(e.clientX, e.clientY);
                if (!pt) return;
                for (let i = shot.annotations.length - 1; i >= 0; i--) {
                  const a = shot.annotations[i];
                  if (a.type === 'text' && hitTestScreenshotAnnotation(a, pt.nx, pt.ny, layout.imageRect, layout.scaleUnit)) {
                    setSelectedId(a.id);
                    setEditingTextId(a.id);
                    break;
                  }
                }
              }}
              style={
                zoomLevel > 0 && layout
                  ? { width: Math.round(layout.canvasW * zoomLevel), height: Math.round(layout.canvasH * zoomLevel) }
                  : undefined
              }
              className={`${
                zoomLevel === 0 ? 'max-w-full max-h-full' : ''
              } block rounded-lg shadow-studio ring-1 ring-white/[0.1]`}
            />

            {/* Pixel-Locked Interactive Overlay Layer over layout.imageRect */}
            {imgOverlayRect.width > 0 && imgOverlayRect.height > 0 && layout && (
              <div
                style={{
                  left: imgOverlayRect.left,
                  top: imgOverlayRect.top,
                  width: imgOverlayRect.width,
                  height: imgOverlayRect.height,
                }}
                className="absolute pointer-events-none"
              >
                {/* Interactive Crop Overlay */}
                {tool === 'crop' && (
                  <>
                    {/* 4 dark outside masks */}
                    <div
                      style={{ left: 0, top: 0, right: 0, height: `${draftCrop.y * 100}%` }}
                      className="absolute bg-black/55"
                    />
                    <div
                      style={{ left: 0, top: `${(draftCrop.y + draftCrop.height) * 100}%`, right: 0, bottom: 0 }}
                      className="absolute bg-black/55"
                    />
                    <div
                      style={{ left: 0, top: `${draftCrop.y * 100}%`, width: `${draftCrop.x * 100}%`, height: `${draftCrop.height * 100}%` }}
                      className="absolute bg-black/55"
                    />
                    <div
                      style={{
                        left: `${(draftCrop.x + draftCrop.width) * 100}%`,
                        top: `${draftCrop.y * 100}%`,
                        right: 0,
                        height: `${draftCrop.height * 100}%`,
                      }}
                      className="absolute bg-black/55"
                    />
                    <div
                      onPointerDown={(e) => startCropHandleDrag(e, 'move')}
                      style={{
                        left: `${draftCrop.x * 100}%`,
                        top: `${draftCrop.y * 100}%`,
                        width: `${draftCrop.width * 100}%`,
                        height: `${draftCrop.height * 100}%`,
                      }}
                      className="absolute box-border border-2 border-ambercore-400 pointer-events-auto cursor-move"
                    >
                      {(
                        [
                          ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                          ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                          ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                          ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                        ] as [BoxDragMode, string][]
                      ).map(([m, cls]) => (
                        <div
                          key={m}
                          onPointerDown={(e) => startCropHandleDrag(e, m)}
                          className={`absolute w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 shadow ${cls}`}
                        />
                      ))}
                      <div className="absolute -bottom-10 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-xl studio-glass shadow-studio whitespace-nowrap">
                        <button
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => {
                            setCrop(draftCrop);
                            setTool('select');
                            showToast('Crop applied', 'success');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-ambercore-500 text-white text-[11px] font-extrabold"
                        >
                          Apply Crop
                        </button>
                        <button
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => {
                            setCrop(null);
                            setTool('select');
                            showToast('Crop reset to full image', 'info');
                          }}
                          className="px-2 py-1 rounded-lg bg-obsidian-800 text-slate-300 text-[11px] font-semibold"
                        >
                          Reset
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {/* Selection Handles for Box-Like Annotations (Rect, Ellipse, Redact, Spotlight) */}
                {tool !== 'crop' &&
                  selectedAnn &&
                  (selectedAnn.type === 'rect' ||
                    selectedAnn.type === 'ellipse' ||
                    selectedAnn.type === 'redact' ||
                    selectedAnn.type === 'spotlight') && (
                    <div
                      onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, 'move')}
                      style={{
                        left: `${selectedAnn.x * 100}%`,
                        top: `${selectedAnn.y * 100}%`,
                        width: `${selectedAnn.width * 100}%`,
                        height: `${selectedAnn.height * 100}%`,
                      }}
                      className="absolute box-border border-2 border-ambercore-400 ring-2 ring-ambercore-500/30 rounded-md pointer-events-auto cursor-move z-20"
                    >
                      {(
                        [
                          ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                          ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                          ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                          ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                        ] as [BoxDragMode, string][]
                      ).map(([m, cls]) => (
                        <div
                          key={m}
                          onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, m)}
                          className={`absolute w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 shadow ${cls}`}
                        />
                      ))}
                      <div
                        onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, 'n')}
                        className="absolute -top-1 left-1/2 -translate-x-1/2 w-6 h-2 rounded-full bg-ambercore-400 border border-obsidian-950 cursor-ns-resize"
                      />
                      <div
                        onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, 's')}
                        className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-6 h-2 rounded-full bg-ambercore-400 border border-obsidian-950 cursor-ns-resize"
                      />
                      <div
                        onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, 'w')}
                        className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-6 rounded-full bg-ambercore-400 border border-obsidian-950 cursor-ew-resize"
                      />
                      <div
                        onPointerDown={(e) => startBoxHandleDrag(e, selectedAnn, 'e')}
                        className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-6 rounded-full bg-ambercore-400 border border-obsidian-950 cursor-ew-resize"
                      />
                    </div>
                  )}

                {/* Endpoint + Midpoint Curve Handles for Arrows & Lines */}
                {tool !== 'crop' && selectedAnn && (selectedAnn.type === 'arrow' || selectedAnn.type === 'line') && (
                  <>
                    <div
                      onPointerDown={(e) => startLineHandleDrag(e, selectedAnn, 'p1')}
                      style={{ left: `${selectedAnn.x1 * 100}%`, top: `${selectedAnn.y1 * 100}%` }}
                      title="Drag start point"
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 pointer-events-auto cursor-move shadow z-20"
                    />
                    <div
                      onPointerDown={(e) => startLineHandleDrag(e, selectedAnn, 'p2')}
                      style={{ left: `${selectedAnn.x2 * 100}%`, top: `${selectedAnn.y2 * 100}%` }}
                      title="Drag tip"
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-ambercore-400 border-2 border-obsidian-950 pointer-events-auto cursor-move shadow z-20"
                    />
                    <div
                      onPointerDown={(e) => startLineHandleDrag(e, selectedAnn, 'cp')}
                      style={{
                        left: `${(typeof selectedAnn.cx === 'number' ? selectedAnn.cx : (selectedAnn.x1 + selectedAnn.x2) / 2) * 100}%`,
                        top: `${(typeof selectedAnn.cy === 'number' ? selectedAnn.cy : (selectedAnn.y1 + selectedAnn.y2) / 2) * 100}%`,
                      }}
                      title="Drag to curve arrow/line"
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-ambercore-500 pointer-events-auto cursor-grab shadow z-20"
                    />
                  </>
                )}

                {/* Selection Frame for Pen, Highlighter, Step, Text */}
                {tool !== 'crop' &&
                  selectedAnn &&
                  (selectedAnn.type === 'pen' ||
                    selectedAnn.type === 'highlighter' ||
                    selectedAnn.type === 'step' ||
                    selectedAnn.type === 'text') &&
                  editingTextId !== selectedAnn.id &&
                  (() => {
                    const b = getAnnotationNormalizedBounds(selectedAnn, layout.imageRect, layout.scaleUnit);
                    return (
                      <div
                        style={{
                          left: `${b.x * 100}%`,
                          top: `${b.y * 100}%`,
                          width: `${b.width * 100}%`,
                          height: `${b.height * 100}%`,
                        }}
                        className="absolute border border-dashed border-ambercore-400 rounded pointer-events-none z-10"
                      />
                    );
                  })()}

                {/* Inline Live Text Editor right over the screenshot */}
                {editingTextAnn && (
                  <textarea
                    autoFocus
                    rows={Math.max(1, editingTextAnn.text.split('\n').length)}
                    value={editingTextAnn.text}
                    onChange={(e) => updateAnnotation(editingTextAnn.id, { text: e.target.value })}
                    onBlur={() => setEditingTextId(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                        e.preventDefault();
                        setEditingTextId(null);
                      }
                    }}
                    style={{
                      left: `${editingTextAnn.x * 100}%`,
                      top: `${editingTextAnn.y * 100}%`,
                      minWidth: 160,
                    }}
                    className="absolute pointer-events-auto z-30 px-2.5 py-1.5 rounded-lg bg-obsidian-950/95 border-2 border-ambercore-400 text-white text-sm font-bold shadow-studio outline-none resize"
                  />
                )}
              </div>
            )}
          </div>

          {/* Floating OCR Extracted Text Inspector Card */}
          {ocrResult && (
            <div className="absolute bottom-5 right-5 z-40 w-[360px] rounded-2xl studio-glass shadow-studio border border-emerald-500/45 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-white/[0.08] flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                  <ScanText className="w-3.5 h-3.5" />
                  Extracted Text ({ocrResult.ms}ms)
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      window.recodme.writeClipboardText(ocrResult.text);
                      showToast('Copied extracted text to clipboard', 'success');
                    }}
                    className="px-2 py-0.5 rounded bg-emerald-500 text-white text-[10px] font-extrabold"
                  >
                    Copy
                  </button>
                  <button
                    onClick={() => setOcrResult(null)}
                    className="p-1 rounded text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                rows={6}
                value={ocrResult.text || '(No text detected)'}
                onChange={(e) => setOcrResult({ ...ocrResult, text: e.target.value })}
                className="w-full p-3 bg-obsidian-950/80 text-xs font-mono text-slate-100 outline-none resize-y select-text"
              />
            </div>
          )}
        </div>

        {/* Right Paint Properties & Studio Beautify Sidebar */}
        <aside className="w-[306px] shrink-0 border-l border-white/[0.08] bg-obsidian-900 overflow-y-auto p-4 space-y-5">
          {/* Active Tool / Selected Object Properties */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {selectedAnn ? `Selected: ${selectedAnn.type}` : TOOLS.find((t) => t.id === tool)?.label}
              </h3>
              {selectedAnn && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => duplicateSelected()}
                    title="Duplicate (Ctrl+D)"
                    className="p-1 rounded bg-obsidian-800 text-slate-300 hover:text-ambercore-400"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => deleteAnnotation(selectedAnn.id)}
                    title="Delete (Del)"
                    className="p-1 rounded bg-red-500/15 text-red-400 hover:bg-red-500/25"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Hide / Redact Mode Controls */}
            {(tool === 'redact' || selectedAnn?.type === 'redact') && (
              <div className="space-y-3 p-3 rounded-xl studio-card">
                <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
                  {(['blur', 'pixelate', 'blackout'] as RedactMode[]).map((m) => {
                    const cur = selectedAnn?.type === 'redact' ? selectedAnn.mode : redactMode;
                    return (
                      <button
                        key={m}
                        onClick={() => {
                          setRedactMode(m);
                          if (selectedAnn?.type === 'redact') updateAnnotation(selectedAnn.id, { mode: m });
                        }}
                        className={`py-1.5 rounded-md text-[11px] font-bold capitalize transition ${
                          cur === m ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
                {(selectedAnn?.type === 'redact' ? selectedAnn.mode : redactMode) !== 'blackout' && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Strength</span>
                      <span className="font-mono text-ambercore-400 font-semibold">
                        {selectedAnn?.type === 'redact' ? selectedAnn.strength : redactStrength}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={36}
                      value={selectedAnn?.type === 'redact' ? selectedAnn.strength : redactStrength}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setRedactStrength(v);
                        if (selectedAnn?.type === 'redact') updateAnnotation(selectedAnn.id, { strength: v });
                      }}
                      className="studio-slider"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Crop Aspect Presets */}
            {tool === 'crop' && (
              <div className="space-y-2.5 p-3 rounded-xl studio-card">
                <div className="text-[11px] text-slate-400 font-medium">Crop Aspect Ratio</div>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      ['Free', null],
                      ['16:9', 16 / 9],
                      ['4:3', 4 / 3],
                      ['1:1', 1],
                      ['9:16', 9 / 16],
                    ] as [string, number | null][]
                  ).map(([lbl, r]) => (
                    <button
                      key={lbl}
                      onClick={() => applyCropAspectPreset(r)}
                      className="py-1.5 rounded-lg bg-obsidian-950 border border-white/10 hover:border-ambercore-500 text-[10px] font-bold text-slate-300"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    onClick={() => {
                      setCrop(draftCrop);
                      setTool('select');
                      showToast('Crop applied', 'success');
                    }}
                    className="flex-1 py-1.5 rounded-lg bg-ambercore-500 text-white text-xs font-extrabold"
                  >
                    Apply Crop
                  </button>
                  <button
                    onClick={() => {
                      setCrop(null);
                      setTool('select');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-obsidian-800 border border-white/10 text-slate-300 text-xs font-semibold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>
              </div>
            )}

            {/* Color Swatches (Hidden for Crop/Eraser/Spotlight and for Blur/Pixelate redaction) */}
            {tool !== 'crop' &&
              tool !== 'eraser' &&
              tool !== 'spotlight' &&
              !(
                (tool === 'redact' || selectedAnn?.type === 'redact') &&
                (selectedAnn?.type === 'redact' ? selectedAnn.mode : redactMode) !== 'blackout'
              ) && (() => {
                const isBlackout =
                  (tool === 'redact' || selectedAnn?.type === 'redact') &&
                  (selectedAnn?.type === 'redact' ? selectedAnn.mode : redactMode) === 'blackout';

                const applyPickedColor = (nextCol: string) => {
                  if (isBlackout) {
                    setRedactFillColor(nextCol);
                    if (selectedAnn?.type === 'redact') {
                      updateAnnotation(selectedAnn.id, { fillColor: nextCol });
                    }
                    return;
                  }
                  const prevCol = color;
                  setColor(nextCol);
                  if (fillColor === prevCol) setFillColor(nextCol);
                  else if (fillColor !== 'transparent') setFillColor(`${nextCol}33`);

                  if (!selectedAnn) return;
                  if (selectedAnn.type === 'step') {
                    updateAnnotation(selectedAnn.id, {
                      color: nextCol,
                      textColor: nextCol.toLowerCase() === '#ffffff' ? '#0B0B0F' : '#FFFFFF',
                    });
                  } else if (selectedAnn.type === 'text') {
                    const bg = selectedAnn.backgroundColor || 'transparent';
                    const isAccentPill = bg !== 'transparent' && !bg.startsWith('rgba(11');
                    if (isAccentPill) {
                      updateAnnotation(selectedAnn.id, {
                        backgroundColor: nextCol,
                        color: nextCol.toLowerCase() === '#ffffff' ? '#0B0B0F' : '#FFFFFF',
                      });
                    } else {
                      updateAnnotation(selectedAnn.id, { color: nextCol });
                    }
                  } else if (selectedAnn.type === 'rect' || selectedAnn.type === 'ellipse') {
                    const patch: Partial<Extract<ScreenshotAnnotation, { type: 'rect' | 'ellipse' }>> = { color: nextCol };
                    if (selectedAnn.fillColor && selectedAnn.fillColor !== 'transparent') {
                      patch.fillColor = selectedAnn.fillColor === selectedAnn.color ? nextCol : `${nextCol}33`;
                    }
                    updateAnnotation(selectedAnn.id, patch);
                  } else if ('color' in selectedAnn) {
                    updateAnnotation(selectedAnn.id, { color: nextCol } as Partial<ScreenshotAnnotation>);
                  }
                };

                const activeColor = isBlackout
                  ? selectedAnn?.type === 'redact'
                    ? selectedAnn.fillColor || redactFillColor
                    : redactFillColor
                  : selectedAnn && 'color' in selectedAnn
                    ? selectedAnn.type === 'text' &&
                      selectedAnn.backgroundColor &&
                      selectedAnn.backgroundColor !== 'transparent' &&
                      !selectedAnn.backgroundColor.startsWith('rgba(11')
                      ? selectedAnn.backgroundColor
                      : selectedAnn.color
                    : color;

                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400 font-medium">
                        {isBlackout ? 'Cover Color' : 'Ink Color'}
                      </span>
                      <input
                        type="color"
                        value={activeColor.startsWith('#') ? activeColor : '#EF4444'}
                        onChange={(e) => applyPickedColor(e.target.value)}
                        className="w-6 h-5 rounded bg-transparent border border-white/15 cursor-pointer"
                      />
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {SWATCHES.map((sw) => (
                        <button
                          key={sw}
                          onClick={() => applyPickedColor(sw)}
                          style={{ backgroundColor: sw }}
                          className={`h-6 rounded-md border transition ${
                            activeColor.toLowerCase() === sw.toLowerCase()
                              ? 'border-ambercore-400 ring-2 ring-ambercore-500/40 scale-110'
                              : 'border-white/20'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}

            {/* Stroke / Highlighter Width (Exact 1:1 px — no hidden multiplier!) */}
            {(['pen', 'highlighter', 'arrow', 'line', 'rect', 'ellipse'].includes(tool) ||
              (selectedAnn && 'strokeWidth' in selectedAnn)) && (() => {
              const isHl = selectedAnn ? selectedAnn.type === 'highlighter' : tool === 'highlighter';
              const curW =
                selectedAnn && 'strokeWidth' in selectedAnn
                  ? selectedAnn.strokeWidth
                  : isHl
                    ? highlighterWidth
                    : strokeWidth;
              return (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{isHl ? 'Marker Width' : 'Stroke Thickness'}</span>
                    <span className="font-mono text-ambercore-400 font-semibold">{curW}px</span>
                  </div>
                  <input
                    type="range"
                    min={isHl ? 8 : 2}
                    max={isHl ? 48 : 24}
                    value={curW}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (isHl) setHighlighterWidth(v);
                      else setStrokeWidth(v);
                      if (selectedAnn && 'strokeWidth' in selectedAnn) {
                        updateAnnotation(selectedAnn.id, { strokeWidth: v } as Partial<ScreenshotAnnotation>);
                      }
                    }}
                    className="studio-slider"
                  />
                </div>
              );
            })()}

            {/* Shape Fill Style */}
            {(tool === 'rect' || tool === 'ellipse' || selectedAnn?.type === 'rect' || selectedAnn?.type === 'ellipse') && (
              <div className="space-y-1.5">
                <span className="text-[11px] text-slate-400 font-medium">Shape Fill</span>
                <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
                  {[
                    ['Outline', 'transparent'],
                    ['Tint', `${color}33`],
                    ['Solid', color],
                  ].map(([lbl, val]) => {
                    const curFill =
                      selectedAnn?.type === 'rect' || selectedAnn?.type === 'ellipse'
                        ? selectedAnn.fillColor || 'transparent'
                        : fillColor;
                    const active = (lbl === 'Outline' && curFill === 'transparent') || (lbl === 'Solid' && curFill === color) || (lbl === 'Tint' && curFill !== 'transparent' && curFill !== color);
                    return (
                      <button
                        key={lbl}
                        onClick={() => {
                          setFillColor(val);
                          if (selectedAnn?.type === 'rect' || selectedAnn?.type === 'ellipse') {
                            updateAnnotation(selectedAnn.id, { fillColor: val });
                          }
                        }}
                        className={`py-1 rounded text-[11px] font-semibold ${
                          active ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Text Options */}
            {(tool === 'text' || selectedAnn?.type === 'text') && (
              <div className="space-y-2.5 p-3 rounded-xl studio-card">
                {selectedAnn?.type === 'text' && (
                  <textarea
                    rows={2}
                    value={selectedAnn.text}
                    onChange={(e) => updateAnnotation(selectedAnn.id, { text: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-white outline-none focus:border-ambercore-500"
                  />
                )}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Font Size</span>
                    <span className="font-mono text-ambercore-400 font-semibold">
                      {selectedAnn?.type === 'text' ? selectedAnn.fontSize : fontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={64}
                    value={selectedAnn?.type === 'text' ? selectedAnn.fontSize : fontSize}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setFontSize(v);
                      if (selectedAnn?.type === 'text') updateAnnotation(selectedAnn.id, { fontSize: v });
                    }}
                    className="studio-slider"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
                  {(
                    [
                      ['Dark Pill', 'rgba(11, 11, 15, 0.90)'],
                      ['Accent', color],
                      ['No Box', 'transparent'],
                    ] as [string, string][]
                  ).map(([lbl, bg]) => {
                    const curBg = selectedAnn?.type === 'text' ? selectedAnn.backgroundColor || 'transparent' : textBgColor;
                    const active =
                      (lbl === 'No Box' && curBg === 'transparent') ||
                      (lbl === 'Dark Pill' && curBg.startsWith('rgba(11')) ||
                      (lbl === 'Accent' && curBg !== 'transparent' && !curBg.startsWith('rgba(11'));
                    return (
                      <button
                        key={lbl}
                        onClick={() => {
                          setTextBgColor(bg);
                          if (selectedAnn?.type === 'text') {
                            const nextFg =
                              lbl === 'No Box'
                                ? color
                                : bg.toLowerCase() === '#ffffff'
                                  ? '#0B0B0F'
                                  : '#FFFFFF';
                            updateAnnotation(selectedAnn.id, { backgroundColor: bg, color: nextFg });
                          }
                        }}
                        className={`py-1 rounded text-[10px] font-bold ${
                          active ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step Counter & Size Control */}
            {(tool === 'step' || selectedAnn?.type === 'step') && (
              <div className="p-3 rounded-xl studio-card space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-medium">Next Step Badge:</span>
                  <div className="flex items-center gap-1.5">
                    <span className="w-6 h-6 rounded-full bg-ambercore-500 text-white font-extrabold flex items-center justify-center text-xs">
                      {nextStepNumber}
                    </span>
                    <button
                      onClick={() => setNextStepNumber(1)}
                      className="px-2 py-1 rounded bg-obsidian-800 border border-white/10 text-[10px] font-semibold text-slate-300 hover:border-ambercore-500/50"
                    >
                      Reset to 1
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Badge Size</span>
                    <span className="font-mono text-ambercore-400 font-semibold">
                      {selectedAnn?.type === 'step' ? selectedAnn.size : stepSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={36}
                    value={selectedAnn?.type === 'step' ? selectedAnn.size : stepSize}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setStepSize(v);
                      if (selectedAnn?.type === 'step') updateAnnotation(selectedAnn.id, { size: v });
                    }}
                    className="studio-slider"
                  />
                </div>
              </div>
            )}
          </section>

          {/* Optional Studio Beautification (1-Click Showcase Wrapper) */}
          <section className="space-y-3 pt-4 border-t border-white/[0.08]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Beautify Frame
                </h3>
              </div>
              <button
                onClick={() => updateBeautification({ enabled: !shot.beautification.enabled })}
                className={`studio-toggle ${shot.beautification.enabled ? 'is-on' : ''}`}
              >
                <span className="studio-toggle-thumb" />
              </button>
            </div>

            {shot.beautification.enabled ? (
              <div className="space-y-3">
                {/* Backdrop Mode: Mesh / Gradient / Solid */}
                <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
                  {(
                    [
                      ['aurora', 'Mesh'],
                      ['gradient', 'Gradient'],
                      ['solid', 'Solid'],
                    ] as const
                  ).map(([bgType, lbl]) => (
                    <button
                      key={bgType}
                      onClick={() => updateBeautification({ backgroundType: bgType })}
                      className={`py-1 rounded text-[10px] font-bold transition ${
                        shot.beautification.backgroundType === bgType
                          ? 'bg-ambercore-500 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {shot.beautification.backgroundType === 'solid' ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-4 gap-1.5">
                      {STUDIO_SOLID_SWATCHES.map((sw) => {
                        const active = shot.beautification.solidColor?.toLowerCase() === sw.color.toLowerCase();
                        return (
                          <button
                            key={sw.color}
                            title={sw.name}
                            onClick={() => updateBeautification({ backgroundType: 'solid', solidColor: sw.color })}
                            style={{ backgroundColor: sw.color }}
                            className={`h-7 rounded-md border transition ${
                              active
                                ? 'border-ambercore-400 ring-2 ring-ambercore-500/45 scale-105'
                                : 'border-white/20 hover:scale-105'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-obsidian-950 border border-white/10">
                      <span className="text-[10px] font-semibold text-slate-400">Custom Color</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-slate-300 uppercase">
                          {shot.beautification.solidColor || '#F4F5F8'}
                        </span>
                        <input
                          type="color"
                          value={shot.beautification.solidColor || '#F4F5F8'}
                          onChange={(e) =>
                            updateBeautification({ backgroundType: 'solid', solidColor: e.target.value })
                          }
                          className="w-6 h-5 rounded bg-transparent border-0 cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400 font-medium">Palette</span>
                      <span className="font-semibold text-ambercore-400">
                        {resolveStudioGradient(shot.beautification.gradientId).name}
                      </span>
                    </div>
                    {(
                      [
                        ['vibrant', 'Vibrant Mesh'],
                        ['pastel', 'Editorial Light'],
                        ['dark', 'Deep Studio'],
                      ] as const
                    ).map(([grp, label]) => (
                      <div key={grp} className="space-y-1">
                        <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {STUDIO_GRADIENTS.filter((g) => g.group === grp).map((g) => {
                            const active = resolveStudioGradient(shot.beautification.gradientId).id === g.id;
                            return (
                              <button
                                key={g.id}
                                title={g.name}
                                onClick={() => updateBeautification({ gradientId: g.id })}
                                style={{ background: g.css }}
                                className={`h-7 rounded-md border transition ${
                                  active
                                    ? 'border-ambercore-500 ring-2 ring-ambercore-500/75 scale-105'
                                    : 'border-black/15 dark:border-white/15 hover:scale-105'
                                }`}
                              />
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-5 gap-1">
                  {(['native', '16:9', '4:3', '1:1', '9:16'] as AspectRatioPreset[]).map((ar) => (
                    <button
                      key={ar}
                      onClick={() => updateBeautification({ aspectRatio: ar })}
                      className={`py-1 rounded text-[10px] font-bold ${
                        shot.beautification.aspectRatio === ar
                          ? 'bg-ambercore-500 text-white'
                          : 'bg-obsidian-950 text-slate-400'
                      }`}
                    >
                      {ar === 'native' ? 'Auto' : ar}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      ['none', 'No Frame'],
                      ['macos-dark', 'macOS Bar'],
                      ['browser-minimal', 'Browser'],
                      ['obsidian-bezel', 'Violet Rim'],
                    ] as [DeviceFramePreset, string][]
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      onClick={() => updateBeautification({ deviceFrame: id })}
                      className={`py-1.5 rounded-lg text-[11px] font-semibold border ${
                        shot.beautification.deviceFrame === id
                          ? 'bg-ambercore-500/15 border-ambercore-500 text-ambercore-300'
                          : 'bg-obsidian-950 border-white/10 text-slate-400'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {(shot.beautification.deviceFrame === 'macos-dark' ||
                  shot.beautification.deviceFrame === 'browser-minimal') && (
                  <input
                    type="text"
                    value={shot.beautification.deviceFrameTitle}
                    onChange={(e) => updateBeautification({ deviceFrameTitle: e.target.value })}
                    placeholder="Window title or URL…"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-slate-200 focus:border-ambercore-500 outline-none"
                  />
                )}

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Padding</span>
                    <span className="font-mono text-ambercore-400">{shot.beautification.padding}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={140}
                    value={shot.beautification.padding}
                    onChange={(e) => updateBeautification({ padding: Number(e.target.value) })}
                    className="studio-slider"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Corner Radius</span>
                    <span className="font-mono text-ambercore-400">{shot.beautification.borderRadius}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={36}
                    value={shot.beautification.borderRadius}
                    onChange={(e) => updateBeautification({ borderRadius: Number(e.target.value) })}
                    className="studio-slider"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Drop Shadow</span>
                    <span className="font-mono text-ambercore-400">
                      {Math.round(shot.beautification.shadowIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(shot.beautification.shadowIntensity * 100)}
                    onChange={(e) => updateBeautification({ shadowIntensity: Number(e.target.value) / 100 })}
                    className="studio-slider"
                  />
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Raw pixel mode is active. Toggle on to wrap your screenshot in a gradient backdrop, drop shadow, or macOS window bar.
              </p>
            )}
          </section>

          {/* Export Format & Save As */}
          <section className="space-y-2.5 pt-4 border-t border-white/[0.08]">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Export Format</h3>
            <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
              {(['png', 'jpg', 'webp'] as const).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => setExportFmt(fmt)}
                  className={`py-1.5 rounded-md text-[11px] font-bold uppercase ${
                    exportFmt === fmt ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
            <button
              onClick={() => handleExport(true)}
              className="w-full py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-bold text-slate-200 flex items-center justify-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5 text-ambercore-400" />
              Save As ({exportFmt.toUpperCase()})…
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
};
