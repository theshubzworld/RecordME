import React, { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Keyboard,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  Pencil,
  Plug,
  PlusCircle,
  ScanText,
  Search,
  Settings,
  Sun,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { BrandMark, BrandWordmark } from '../components/BrandMark';
import { PreviewStage } from '../components/editor/PreviewStage';
import { InspectorSidebar } from '../components/editor/InspectorSidebar';
import { TimelineDock } from '../components/editor/TimelineDock';
import { ExportModal } from '../components/editor/ExportModal';
import { McpModal } from '../components/editor/McpModal';
import { ShortcutsModal } from '../components/editor/ShortcutsModal';
import { SettingsModal } from '../components/editor/SettingsModal';
import {
  MediaPreviewModal,
  MediaPreviewThumb,
  type PreviewableItem,
} from '../components/editor/MediaPreviewThumb';
import { ScreenshotStudio } from '../components/screenshot/ScreenshotStudio';
import { useEditorStore } from '../store/editorStore';
import { useScreenshotStore } from '../store/screenshotStore';
import { registerMcpRendererHandler } from '../engine/mcpHandler';
import { useThemeStore, type ThemeMode } from '../store/themeStore';
import { analyzeAudioForSilences } from '../engine/AudioAI';
import { UpdateDialog } from '../components/editor/UpdateDialog';
import type { ProjectSummary, ScreenshotSummary, UpdateState } from '../../shared/types';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

type LibraryFilter = 'all' | 'videos' | 'screenshots';
type UnifiedItem =
  | { kind: 'video'; data: ProjectSummary }
  | { kind: 'screenshot'; data: ScreenshotSummary };

export const EditorWindow: React.FC = () => {
  const project = useEditorStore((s) => s.project);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const toast = useEditorStore((s) => s.toast);
  const setProject = (next: import('../../shared/types').RecodmeProject | null, deleting = false) => {
    if (next && !useScreenshotStore.getState().flushPending()) return;
    useEditorStore.getState().setProject(next, deleting);
  };
  const renameProject = useEditorStore((s) => s.renameProject);
  const forceSaveNow = useEditorStore((s) => s.forceSaveNow);
  const setWaveformPeaks = useEditorStore((s) => s.setWaveformPeaks);
  const showToast = useEditorStore((s) => s.showToast);

  const shot = useScreenshotStore((s) => s.shot);
  const shotSaveStatus = useScreenshotStore((s) => s.saveStatus);
  const setShot = (next: import('../../shared/types').ScreenshotProject | null, deleting = false) => {
    if (next && !useEditorStore.getState().flushPending()) return;
    useScreenshotStore.getState().setShot(next, deleting);
  };
  const renameShot = useScreenshotStore((s) => s.renameShot);
  const forceSaveShotNow = useScreenshotStore((s) => s.forceSaveNow);

  const themeMode = useThemeStore((s) => s.mode);
  const setThemeMode = useThemeStore((s) => s.setMode);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [screenshots, setScreenshots] = useState<ScreenshotSummary[]>([]);
  const [libraryTab, setLibraryTab] = useState<LibraryFilter>('all');
  const [unfinished,setUnfinished] = useState<string[]>([]);
  const [bindings,setBindings] = useState<Record<string,string>>({});
  const [showProjects, setShowProjects] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const [mcpRunning, setMcpRunning] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [quickPreviewItem, setQuickPreviewItem] = useState<PreviewableItem | null>(null);
  const [homeGalleryTab, setHomeGalleryTab] = useState<LibraryFilter>('all');
  const [update, setUpdate] = useState<UpdateState>({ stage: 'idle' });
  const [updateError, setUpdateError] = useState('');
  function runUpdate(action: 'download' | 'install' | 'cancel' | 'check') {
    setUpdateError('');
    if (action === 'install') {
      if (showExport) {
        setUpdateError('Finish your export and close the export window before installing.');
        return;
      }
      if (!useEditorStore.getState().flushPending() || !useScreenshotStore.getState().flushPending()) {
        setUpdateError('Changes could not be saved. Retry saving before installing.');
        return;
      }
    }
    void window.recodme.updateAction(action).catch(() => setUpdateError('Studio could not reach the updater. Please retry.'));
  }
  function checkUpdates() {
    setShowUpdateModal(true);
    runUpdate('check');
  }
  const [showUpdateModal, setShowUpdateModal] = useState(false);

  useEffect(() => {
    bootstrap();
    const beforeUnload = (event:BeforeUnloadEvent) => {
      if (!useEditorStore.getState().flushPending() || !useScreenshotStore.getState().flushPending()) {
        event.preventDefault();
        event.returnValue = false;
      }
    };
    window.addEventListener('beforeunload',beforeUnload);
    const offRecord = window.recodme.onRecordingAction(action=>{
      if (action !== 'prepare') return;
      useEditorStore.getState().setIsPlaying(false);
      document.querySelectorAll<HTMLMediaElement>('video,audio').forEach(el => el.pause());
      setQuickPreviewItem(null);
    });
    const unsubProj = window.recodme.onProjectOpened(async (folderPath) => {
      const loaded = await window.recodme.loadProject(folderPath);
      if (loaded) {
        setShot(null);
        setProject(loaded);
        setShowProjects(false);
      }
      refreshLibrary();
    });
    const unsubShot = window.recodme.onScreenshotOpened(async (folderPath) => {
      const loaded = await window.recodme.loadScreenshot(folderPath);
      if (loaded) {
        setProject(null);
        setShot(loaded);
        setShowProjects(false);
        showToast('Screenshot captured — ready to paint, redact & copy!', 'success');
      }
      refreshLibrary();
    });
    const unsubLib = window.recodme.onScreenshotLibraryUpdated(() => {
      refreshLibrary();
    });
    const unsubSettings = window.recodme.onOpenSettingsRequested(() => {
      setShowSettings(true);
    });
    const unsubUpdate = window.recodme.onUpdates?.(setUpdate, checkUpdates);
    const unsubMcp = registerMcpRendererHandler();
    window.recodme.getMcpStatus?.().then((st) => setMcpRunning(Boolean(st?.running))).catch(() => {});
    return () => {
      offRecord();
      window.removeEventListener('beforeunload',beforeUnload);
      unsubProj();
      unsubShot();
      unsubLib();
      unsubSettings();
      unsubUpdate?.();
      unsubMcp();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!project) return;
    let stale = false;
    const audioSrc = project.media.micFile && !project.audio.micMuted ? project.media.micFile : project.media.screenFile;
    analyzeAudioForSilences(window.recodme.getMediaUrl(audioSrc))
      .then((res) => { if (!stale) setWaveformPeaks(res.waveformPeaks); })
      .catch(() => { if (!stale) setWaveformPeaks([]); });
    return () => { stale = true; };
  }, [project?.id, project?.media.micFile, project?.media.screenFile, project?.audio.micMuted, setWaveformPeaks]);

  // Global Studio Keyboard Shortcuts (Video Editor + Welcome Screen Clipboard Paste)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      // Never leak studio shortcuts behind open modals (Settings, Export, Shortcuts)
      if (document.querySelector('[data-studio-modal]')) return;
      const st = useEditorStore.getState();
      const sh = useScreenshotStore.getState();

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      // On Welcome Home screen, Ctrl+V pastes an image from Windows clipboard directly into Paint Studio!
      if (!st.project && !sh.shot && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteClipboardImage();
        return;
      }

      // Screenshot Studio handles its own keyboard shortcuts when active
      if (sh.shot || !st.project) return;

      const noMod = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (e.code === 'Space' && noMod) {
        e.preventDefault();
        st.setIsPlaying(!st.isPlaying);
      } else if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.setCurrentTimeMs(st.currentTimeMs - (e.shiftKey ? 2000 : 250));
      } else if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.setCurrentTimeMs(st.currentTimeMs + (e.shiftKey ? 2000 : 250));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (st.selected) {
          e.preventDefault();
          st.copySelected();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
        if (st.selected) {
          e.preventDefault();
          st.cutSelected();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (st.clipboard) {
          e.preventDefault();
          st.pasteAtPlayhead();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (st.selected) {
          e.preventDefault();
          st.duplicateSelected();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        st.forceSaveNow();
        st.showToast('Project saved', 'success');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && noMod) {
        if (st.selected || st.selectedItems.length > 0) {
          e.preventDefault();
          st.deleteSelectedItem();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        st.selectAllTimelineItems();
      } else if (e.key === 'Escape') {
        if (st.toolMode === 'blade') st.setToolMode('select');
        else if (st.selected || st.selectedItems.length > 0) st.clearSelection();
      } else if (e.key.toLowerCase() === 'v' && noMod) {
        st.setToolMode('select');
      } else if (e.key.toLowerCase() === 'b' && noMod) {
        st.setToolMode('blade');
      } else if (e.key.toLowerCase() === 'i' && noMod) {
        st.setInPoint(st.currentTimeMs);
        st.showToast(`Export In set at ${(st.currentTimeMs / 1000).toFixed(1)}s`, 'info');
      } else if (e.key.toLowerCase() === 'o' && noMod) {
        st.setOutPoint(st.currentTimeMs);
        st.showToast(`Export Out set at ${(st.currentTimeMs / 1000).toFixed(1)}s`, 'info');
      } else if (e.altKey && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        st.clearInOut();
        st.showToast('Cleared Export In/Out range', 'info');
      } else if (e.key.toLowerCase() === 'c' && noMod) {
        st.splitClipAt(st.currentTimeMs);
      } else if (e.key === '[' && noMod) {
        e.preventDefault();
        st.trimClipStartToPlayhead(st.currentTimeMs);
      } else if (e.key === ']' && noMod) {
        e.preventDefault();
        st.trimClipEndToPlayhead(st.currentTimeMs);
      } else if (e.key.toLowerCase() === 'z' && noMod) {
        st.addZoomAt(st.currentTimeMs, 0.5, 0.5, 1.9);
      } else if (e.key.toLowerCase() === 't' && noMod) {
        st.addTrimAt(st.currentTimeMs);
      } else if (e.key.toLowerCase() === 's' && noMod) {
        st.addSpeedAt(st.currentTimeMs, 2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshLibrary() {
    window.recodme.unfinishedTakes().then(setUnfinished).catch(()=>{});
    window.recodme.getAppSettings().then(({settings,hotkeyStatus})=>{
      setBindings(Object.fromEntries(Object.entries(settings.hotkeys).map(([k,v])=>
        [k,hotkeyStatus[k as keyof typeof hotkeyStatus] ? v.replace('CommandOrControl','Ctrl') : 'Unbound'])));
    }).catch(()=>{});
    const [vidList, shotList] = await Promise.all([
      window.recodme.listProjects().catch(() => []),
      window.recodme.listScreenshots().catch(() => []),
    ]);
    setProjects(vidList);
    setScreenshots(shotList);
    return { vidList, shotList };
  }

  async function bootstrap() {
    const [activeProjPath, activeShotPath] = await Promise.all([
      window.recodme.getActiveProjectPath().catch(() => null),
      window.recodme.getActiveScreenshotPath().catch(() => null),
      refreshLibrary(),
    ]);
    if (activeShotPath && !activeProjPath) {
      const loadedShot = await window.recodme.loadScreenshot(activeShotPath);
      if (loadedShot) {
        setShot(loadedShot);
        return;
      }
    }
    const target = activeProjPath;
    if (target) {
      const loaded = await window.recodme.loadProject(target);
      if (loaded) {
        setProject(loaded);
        return;
      }
    }
  }

  async function handleImportVideo() {
    try {
      const imported = await window.recodme.importVideoAsProject();
      if (imported) {
        setShot(null);
        setProject(imported);
        setShowProjects(false);
        await refreshLibrary();
        showToast(`Imported "${imported.name}"`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to import video', 'error');
    }
  }

  async function handleImportImage() {
    try {
      const imported = await window.recodme.importImageAsScreenshot();
      if (imported) {
        setProject(null);
        setShot(imported);
        setShowProjects(false);
        await refreshLibrary();
        showToast(`Opened "${imported.name}" in Paint Studio`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to open image', 'error');
    }
  }

  async function handlePasteClipboardImage() {
    try {
      const created = await window.recodme.createScreenshotFromClipboard();
      if (!created) {
        showToast('No image found on clipboard', 'info');
        return;
      }
      setProject(null);
      setShot(created);
      setShowProjects(false);
      await refreshLibrary();
      showToast('Pasted clipboard image into Paint Studio', 'success');
    } catch {
      showToast('Could not read clipboard image', 'error');
    }
  }

  async function handleOpenItem(item: UnifiedItem) {
    if (item.kind === 'video') {
      const loaded = await window.recodme.loadProject(item.data.folderPath);
      if (loaded) {
        setShot(null);
        setProject(loaded);
        setShowProjects(false);
        setConfirmDeletePath(null);
        setEditingPath(null);
      } else {
        showToast('Video project could not be opened', 'error');
      }
    } else {
      const loaded = await window.recodme.loadScreenshot(item.data.folderPath);
      if (loaded) {
        setProject(null);
        setShot(loaded);
        setShowProjects(false);
        setConfirmDeletePath(null);
        setEditingPath(null);
      } else {
        showToast('Screenshot could not be opened', 'error');
      }
    }
  }

  async function handleCommitRename(item: UnifiedItem) {
    const nextName = editingName.trim();
    setEditingPath(null);
    if (!nextName) return;
    try {
      if (item.kind === 'video') {
        const updated = await window.recodme.renameProject(item.data.folderPath, nextName);
        if (updated) {
          if (project?.folderPath === item.data.folderPath) renameProject(updated.name);
          await refreshLibrary();
          showToast(`Renamed to "${updated.name}"`, 'success');
        }
      } else {
        const updated = await window.recodme.renameScreenshot(item.data.folderPath, nextName);
        if (updated) {
          if (shot?.folderPath === item.data.folderPath) {
            // Sync renamed flat PNG path & imageFile so auto-save & canvas stay bound to the new file!
            useScreenshotStore.setState((s) =>
              s.shot ? { shot: { ...s.shot, name: updated.name, folderPath: updated.folderPath, imageFile: updated.imageFile } } : s
            );
          }
          await refreshLibrary();
          showToast(`Renamed to "${updated.name}"`, 'success');
        }
      }
    } catch {
      showToast('Failed to rename item', 'error');
    }
  }

  async function handleDuplicateItem(item: UnifiedItem) {
    try {
      if (item.kind === 'video') {
        const cloned = await window.recodme.duplicateProject(item.data.folderPath);
        if (cloned) {
          setShot(null);
          setProject(cloned);
          await refreshLibrary();
          showToast(`Duplicated as "${cloned.name}"`, 'success');
        }
      } else {
        const cloned = await window.recodme.duplicateScreenshot(item.data.folderPath);
        if (cloned) {
          setProject(null);
          setShot(cloned);
          await refreshLibrary();
          showToast(`Duplicated as "${cloned.name}"`, 'success');
        }
      }
    } catch {
      showToast('Failed to duplicate item', 'error');
    }
  }

  async function handleDeleteItem(item: UnifiedItem) {
    if (deletingPath) return;
    const folderPath = item.data.folderPath;
    const itemName = item.data.name;
    setDeletingPath(folderPath);
    const wasActiveVideo = item.kind === 'video' && project?.folderPath === folderPath;
    const wasActiveShot = item.kind === 'screenshot' && shot?.folderPath === folderPath;

    try {
      // CRITICAL on Windows: release active <video>/<audio>/<img> handles & cancel auto-save BEFORE deleting!
      if (wasActiveVideo) {
        setProject(null,true);
        await new Promise((r) => setTimeout(r, 90));
      } else if (wasActiveShot) {
        setShot(null,true);
        await new Promise((r) => setTimeout(r, 70));
      }

      const ok =
        item.kind === 'video'
          ? await window.recodme.deleteProject(folderPath)
          : await window.recodme.deleteScreenshot(folderPath);
      setConfirmDeletePath(null);

      if (!ok) {
        showToast(`Could not delete "${itemName}" — file may be open in another app`, 'error');
        if (wasActiveVideo) {
          const restored = await window.recodme.loadProject(folderPath);
          if (restored) setProject(restored);
        } else if (wasActiveShot) {
          const restored = await window.recodme.loadScreenshot(folderPath);
          if (restored) setShot(restored);
        }
        return;
      }

      const { vidList, shotList } = await refreshLibrary();
      if (wasActiveVideo) {
        if (vidList.length > 0) {
          const next = await window.recodme.loadProject(vidList[0].folderPath);
          setProject(next);
        } else {
          setProject(null);
        }
      } else if (wasActiveShot) {
        if (shotList.length > 0) {
          const next = await window.recodme.loadScreenshot(shotList[0].folderPath);
          setShot(next);
        } else {
          setShot(null);
        }
      }
      showToast(`Deleted "${itemName}"`, 'success');
    } catch (err) {
      setConfirmDeletePath(null);
      showToast(err instanceof Error ? `Delete failed: ${err.message}` : `Failed to delete "${itemName}"`, 'error');
    } finally {
      setDeletingPath(null);
    }
  }

  const allItems: UnifiedItem[] = [
    ...(libraryTab === 'screenshots' ? [] : projects.map((data): UnifiedItem => ({ kind: 'video', data }))),
    ...(libraryTab === 'videos' ? [] : screenshots.map((data): UnifiedItem => ({ kind: 'screenshot', data }))),
  ].sort((a, b) => Date.parse(b.data.updatedAt) - Date.parse(a.data.updatedAt));

  const filteredItems = allItems.filter((item) =>
    !projectQuery.trim() ? true : item.data.name.toLowerCase().includes(projectQuery.toLowerCase())
  );

  const homeGalleryItems: UnifiedItem[] = [
    ...(homeGalleryTab === 'screenshots'
      ? []
      : projects.map((data): UnifiedItem => ({ kind: 'video', data }))),
    ...(homeGalleryTab === 'videos'
      ? []
      : screenshots.map((data): UnifiedItem => ({ kind: 'screenshot', data }))),
  ]
    .sort((a, b) => Date.parse(b.data.updatedAt) - Date.parse(a.data.updatedAt))
    .slice(0, 12);

  const totalLibraryCount = projects.length + screenshots.length;
  const activeName = project ? project.name : shot ? shot.name : '';
  const activeSaveStatus = project ? saveStatus : shotSaveStatus;

  return (
    <div className="w-full h-full flex flex-col bg-obsidian-950 text-slate-100 select-none overflow-hidden">
      {/* Custom Frameless Studio Titlebar */}
      <header className="app-drag h-12 px-4 border-b border-white/[0.08] bg-obsidian-900 flex items-center justify-between shrink-0">
        <div className="app-no-drag flex items-center gap-3">
          <button
            onClick={() => {
              setProject(null);
              setShot(null);
              refreshLibrary();
            }}
            title="Home / Start New"
            className="hover:opacity-90 transition"
          >
            <BrandWordmark compact />
          </button>
          <div className="h-4 w-px bg-white/10" />
          <button
            onClick={() => {
              refreshLibrary();
              setShowProjects((v) => !v);
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition ${
              showProjects
                ? 'bg-ambercore-500/15 border-ambercore-500/60 text-ambercore-300'
                : 'bg-obsidian-800 hover:bg-obsidian-700 border-white/10 text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 text-ambercore-400" />
            Library
            {totalLibraryCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-obsidian-950 text-[10px] font-mono text-slate-400">
                {totalLibraryCount}
              </span>
            )}
          </button>

          {(project || shot) && (
            <div className="flex items-center gap-2">
              <span
                className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider ${
                  shot
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-ambercore-500/15 text-ambercore-300 border border-ambercore-500/30'
                }`}
              >
                {shot ? 'Shot' : 'Video'}
              </span>
              <div className="relative group flex items-center">
                <input
                  type="text"
                  value={activeName}
                  onChange={(e) => {
                    if (project) renameProject(e.target.value);
                    else if (shot) renameShot(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  onBlur={async () => {
                    if (project) {
                      await forceSaveNow();
                    } else if (shot) {
                      await forceSaveShotNow();
                      const renamed = await window.recodme.renameScreenshot(shot.folderPath, shot.name);
                      if (renamed && renamed.folderPath !== shot.folderPath) {
                        useScreenshotStore.setState((s) =>
                          s.shot
                            ? {
                                shot: {
                                  ...s.shot,
                                  name: renamed.name,
                                  folderPath: renamed.folderPath,
                                  imageFile: renamed.imageFile,
                                },
                              }
                            : s
                        );
                      }
                    }
                    await refreshLibrary();
                  }}
                  title="Click to rename"
                  className="bg-transparent text-xs font-bold text-slate-100 px-2 py-1 pr-6 rounded hover:bg-white/5 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-ambercore-500/60 w-52 truncate"
                />
                <Pencil className="w-3 h-3 text-slate-500 opacity-0 group-hover:opacity-100 pointer-events-none absolute right-2 transition" />
              </div>
              {activeSaveStatus === 'unsaved' ? <button className="text-xs text-red-400" onClick={()=>project?forceSaveNow():forceSaveShotNow()}>Unsaved · Retry</button> :
              <span className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                <Check className="w-3 h-3 text-emerald-400" />
                {activeSaveStatus === 'saving' ? 'Saving…' : 'Auto-saved'}
              </span>}
            </div>
          )}
        </div>

        <div className="app-no-drag flex items-center gap-2">
          {/* Owlio 2.0 Segmented Theme Switcher (Auto / Light / Dark) */}
          <div
            title="Switch Interface Theme"
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-obsidian-700/80 border border-white/[0.08]"
          >
            {(
              [
                ['auto', Monitor, 'Auto (System)'],
                ['light', Sun, 'Light Mode'],
                ['dark', Moon, 'Dark Mode'],
              ] as [ThemeMode, React.FC<{ className?: string }>, string][]
            ).map(([m, Icon, tip]) => (
              <button
                key={m}
                onClick={() => setThemeMode(m)}
                title={tip}
                className={`p-1.5 rounded-md transition ${
                  themeMode === m
                    ? 'bg-obsidian-800 text-ambercore-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          <button
            onClick={checkUpdates}
            title="Check for Updates"
            aria-label="Check for Updates"
            className={`flex items-center gap-1.5 p-1.5 rounded-lg border transition ${update.result?.hasUpdate
              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-400'
              : 'bg-obsidian-800 hover:bg-obsidian-700 border-white/10 text-slate-400 hover:text-ambercore-300'}`}
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            {update.result?.hasUpdate && <span className="text-[11px] font-bold">
              {update.stage === 'ready' ? 'Install' : update.stage === 'downloading'
                ? Math.floor(100 * (update.received || 0) / (update.result.installerSize || 1)) + '%'
                : 'v' + update.result.latestVersion}
            </span>}
          </button>

          <button
            onClick={() => setShowSettings(true)}
            title="Global Hotkeys & Background Tray Settings"
            className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-400 hover:text-ambercore-300 transition"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setShowMcp(true)}
            title="MCP Server & AI Agent Bridge (24 tools)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-bold text-slate-300 hover:text-emerald-400 transition"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${mcpRunning ? 'bg-emerald-400' : 'bg-slate-500'}`}
            />
            <Plug className="w-3.5 h-3.5 text-emerald-400" /> MCP
          </button>

          <button
            onClick={() => setShowShortcuts(true)}
            title="How to Use & Keyboard Shortcuts (?)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-bold text-slate-300 hover:text-ambercore-300 transition"
          >
            <Keyboard className="w-3.5 h-3.5 text-ambercore-400" /> Guide
          </button>

          <button
            onClick={() => window.recodme.captureAreaScreenshot()}
            title="Capture Area Screenshot (Ctrl+Shift+2) — Full Screen is Ctrl+Shift+3"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-bold text-slate-200 hover:text-ambercore-300 transition"
          >
            <Camera className="w-3.5 h-3.5 text-ambercore-400" /> Screenshot
          </button>

          <button
            onClick={() => window.recodme.showHud()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-signal-red/15 hover:bg-signal-red/25 border border-signal-red/40 text-xs font-bold text-red-300 transition"
          >
            <span className="w-2 h-2 rounded-full bg-signal-red" /> New Recording
          </button>

          {project && (
            <button
              onClick={() => setShowExport(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
            >
              <Download className="w-3.5 h-3.5" /> Export
            </button>
          )}

          {/* Windows Window Controls */}
          <div className="flex items-center ml-1 pl-2 border-l border-white/10 gap-0.5">
            <button
              onClick={() => window.recodme.editorWindowAction('minimize')}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.recodme.editorWindowAction('maximize')}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.recodme.editorWindowAction('close')}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-red-500/80"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Unified Videos & Screenshots Library Drawer */}
        {showProjects && (
          <>
            <div
              onClick={() => {
                setShowProjects(false);
                setConfirmDeletePath(null);
                setEditingPath(null);
              }}
              className="absolute inset-0 z-20 bg-black/45 backdrop-blur-[1px]"
            />
            <div className="absolute inset-y-0 left-0 w-[356px] z-30 studio-glass border-r border-white/10 shadow-studio flex flex-col">
              {/* Drawer Header */}
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-ambercore-400">
                  Studio Library ({totalLibraryCount})
                </span>
                <div className="flex items-center gap-1">
                  {(project || shot) && (
                    <button
                      onClick={() => {
                        setProject(null);
                        setShot(null);
                        setShowProjects(false);
                      }}
                      title="Close active item (Welcome Home)"
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 text-[11px] font-semibold text-slate-300"
                    >
                      <Home className="w-3 h-3" /> Home
                    </button>
                  )}
                  <button
                    onClick={() => setShowProjects(false)}
                    className="p-1 text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Quick Capture / Import Actions */}
              <div className="p-3 border-b border-white/[0.07] space-y-2.5 bg-obsidian-950/50">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => {
                      setShowProjects(false);
                      window.recodme.showHud();
                    }}
                    className="flex items-center justify-center gap-1.5 py-2 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
                  >
                    <span className="w-2 h-2 rounded-full bg-signal-red" /> Record Video
                  </button>
                  <button
                    onClick={() => {
                      setShowProjects(false);
                      window.recodme.captureAreaScreenshot();
                    }}
                    className="flex items-center justify-center gap-1.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-xs transition"
                  >
                    <Camera className="w-3.5 h-3.5 text-ambercore-400" /> Area Shot
                  </button>
                  <button
                    onClick={handleImportVideo}
                    className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-obsidian-950 hover:bg-obsidian-800 border border-white/10 text-slate-300 font-semibold text-[11px] transition"
                  >
                    <Upload className="w-3 h-3 text-slate-400" /> Import Video
                  </button>
                  <button
                    onClick={handleImportImage}
                    className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-obsidian-950 hover:bg-obsidian-800 border border-white/10 text-slate-300 font-semibold text-[11px] transition"
                  >
                    <ImageIcon className="w-3 h-3 text-emerald-400" /> Open Image
                  </button>
                </div>

                {/* Filter Tabs: All | Videos | Screenshots */}
                <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg border border-white/[0.06]">
                  {(
                    [
                      ['all', `All (${totalLibraryCount})`],
                      ['videos', `Videos (${projects.length})`],
                      ['screenshots', `Shots (${screenshots.length})`],
                    ] as [LibraryFilter, string][]
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      onClick={() => setLibraryTab(id)}
                      className={`py-1 rounded-md text-[10px] font-bold transition ${
                        libraryTab === id
                          ? 'bg-ambercore-500 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={projectQuery}
                    onChange={(e) => setProjectQuery(e.target.value)}
                    placeholder="Search videos & screenshots…"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-ambercore-500/70"
                  />
                </div>
              </div>

              {/* Unified List with Rename, Duplicate, Reveal, Delete */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {filteredItems.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-500">
                    No saved videos or screenshots yet. Capture a screen, take an area screenshot, or open an image!
                  </div>
                ) : (
                  filteredItems.map((item) => {
                    const fp = item.data.folderPath;
                    const isActive =
                      (item.kind === 'video' && project?.folderPath === fp) ||
                      (item.kind === 'screenshot' && shot?.folderPath === fp);
                    const isEditing = editingPath === fp;
                    const isConfirmDel = confirmDeletePath === fp;

                    return (
                      <div
                        key={fp}
                        className={`rounded-xl border p-3 transition ${
                          isActive
                            ? 'bg-ambercore-500/12 border-ambercore-500/60'
                            : 'bg-obsidian-950/75 border-white/10 hover:border-white/25'
                        }`}
                      >
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              autoFocus
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitRename(item);
                                if (e.key === 'Escape') setEditingPath(null);
                              }}
                              className="flex-1 px-2 py-1 rounded bg-obsidian-900 border border-ambercore-500 text-xs font-bold text-white outline-none"
                            />
                            <button
                              onClick={() => handleCommitRename(item)}
                              className="p-1.5 rounded bg-ambercore-500 text-white"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingPath(null)}
                              className="p-1.5 rounded bg-obsidian-800 text-slate-300"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button onClick={() => handleOpenItem(item)} className="w-full text-left space-y-2">
                            <MediaPreviewThumb
                              kind={item.kind}
                              filePath={item.kind === 'screenshot' ? item.data.folderPath : item.data.screenFile}
                              durationMs={item.kind === 'video' ? item.data.durationMs : undefined}
                              width={item.data.width}
                              height={item.data.height}
                              releaseMedia={deletingPath === fp}
                              compact
                              onQuickPreview={() => setQuickPreviewItem(item)}
                            />
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {item.kind === 'screenshot' ? (
                                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  ) : (
                                    <Film className="w-3.5 h-3.5 text-ambercore-400 shrink-0" />
                                  )}
                                  <span className="text-xs font-bold text-slate-100 truncate">{item.data.name}</span>
                                </div>
                                {isActive && (
                                  <span className="shrink-0 text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-ambercore-500 text-white">
                                    Open
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1 font-mono">
                                <span>
                                  {item.kind === 'video'
                                    ? `${(item.data.durationMs / 1000).toFixed(1)}s • ${item.data.width}×${item.data.height}`
                                    : `Screenshot • ${item.data.width}×${item.data.height}`}
                                </span>
                                <span>{formatBytes(item.data.sizeBytes)}</span>
                              </div>
                            </div>
                          </button>
                        )}

                        <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex items-center justify-between">
                          <span className="text-[10px] text-slate-500">
                            {new Date(item.data.updatedAt).toLocaleDateString()}
                          </span>

                          {isConfirmDel ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                disabled={deletingPath === fp}
                                onClick={() => handleDeleteItem(item)}
                                className="px-2.5 py-0.5 rounded bg-red-500 hover:bg-red-400 disabled:opacity-60 text-white text-[10px] font-extrabold transition"
                              >
                                {deletingPath === fp ? 'Deleting…' : 'Delete'}
                              </button>
                              <button
                                disabled={deletingPath === fp}
                                onClick={() => setConfirmDeletePath(null)}
                                className="px-2 py-0.5 rounded bg-obsidian-800 border border-white/10 text-slate-300 text-[10px] font-semibold disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => setQuickPreviewItem(item)}
                                title="Quick Preview"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-ambercore-300 hover:bg-white/5 transition"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => {
                                  setEditingPath(fp);
                                  setEditingName(item.data.name);
                                }}
                                title="Rename"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-ambercore-300 hover:bg-white/5 transition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleDuplicateItem(item)}
                                title="Duplicate"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-ambercore-300 hover:bg-white/5 transition"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => window.recodme.revealInExplorer(fp)}
                                title="Reveal in Windows Explorer"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setConfirmDeletePath(fp)}
                                title="Delete"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/15 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Drawer Footer */}
              <div className="px-3 py-2.5 border-t border-white/10 bg-obsidian-950/60 grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => window.recodme.openProjectsRootFolder()}
                  className="py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center justify-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-ambercore-400" />
                  Videos Folder
                </button>
                <button
                  onClick={() => window.recodme.openScreenshotsRootFolder()}
                  className="py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center justify-center gap-1.5 transition"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                  Shots Folder
                </button>
              </div>
            </div>
          </>
        )}

        {/* Active Workspace: Video Editor OR Screenshot Paint Studio OR Welcome Home */}
        {shot ? (
          <ScreenshotStudio />
        ) : project ? (
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {!!project.media.captureWarnings?.length &&
              <button className="px-3 py-1 bg-amber-500/10 text-amber-400 text-xs" onClick={()=>window.recodme.revealInExplorer(project.folderPath)}>
                {project.media.captureWarnings.join(' • ')} · Show files
              </button>}
            <div className="flex-1 flex min-h-0">
              <PreviewStage />
              <InspectorSidebar />
            </div>
            <TimelineDock />
          </div>
        ) : (
          /* Welcome Home Studio + Recent Captures Visual Preview Gallery */
          <div className="flex-1 overflow-y-auto px-8 py-7">
            <div className="max-w-5xl mx-auto flex flex-col items-center text-center">
              <div className="w-20 h-20 rounded-3xl studio-glass border-ambercore-500/35 shadow-studio flex items-center justify-center mb-4">
                <BrandMark size={54} />
              </div>
              {unfinished.map(dir => <button key={dir} className="text-amber-400 text-xs mb-2" onClick={()=>window.recodme.revealInExplorer(dir)}>
                Interrupted recording · Reveal recovery files · {dir.split(/[\\/]/).pop()}
              </button>)}
              <h1 className="text-2xl font-extrabold tracking-tight text-white">
                Welcome to <span className="text-ambercore-400">Recordme</span> Studio
              </h1>
              <p className="mt-1.5 text-sm text-slate-400 max-w-lg">
                Record crisp videos with smart zoom & cursor effects, or snap screenshots (<span className="font-mono text-ambercore-400">PrtSc</span> / <span className="font-mono text-ambercore-400">Ctrl+Shift+2</span>) and annotate with paint, blur, arrows, and text.
              </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={() => window.recodme.showHud()}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-sm shadow-amberGlow transition"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-signal-red" /> Set up recording
              </button>
              <button
                onClick={() => window.recodme.captureAreaScreenshot()}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <Camera className="w-4 h-4 text-ambercore-400" /> Area Screenshot
              </button>
              <button
                onClick={() => window.recodme.captureAreaOcr()}
                title="Extract Text from Screen (Ctrl+Shift+T)"
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <ScanText className="w-4 h-4 text-emerald-400" /> Extract Text (OCR)
              </button>
              <button
                onClick={handleImportImage}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <ImageIcon className="w-4 h-4 text-emerald-400" /> Open Image
              </button>
              <button
                onClick={handlePasteClipboardImage}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <ClipboardPaste className="w-4 h-4 text-ambercore-400" /> Paste Image
              </button>
              <button
                onClick={handleImportVideo}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <PlusCircle className="w-4 h-4 text-slate-400" /> Import Video
              </button>
              <button
                onClick={() => {
                  refreshLibrary();
                  setShowProjects(true);
                }}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 font-bold text-sm transition"
              >
                <Video className="w-4 h-4 text-ambercore-400" /> Library ({totalLibraryCount})
              </button>
            </div>
            <div className="mt-7 w-full max-w-3xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-left">
              <button
                onClick={() => window.recodme.captureAreaScreenshot()}
                className="p-3 rounded-xl bg-obsidian-900/80 hover:bg-obsidian-800 border border-white/[0.08] hover:border-ambercore-500/40 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-white">Instant Snip</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-ambercore-500/35 font-mono text-[10px] font-bold text-ambercore-300">
                    PrtSc
                  </kbd>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Drag & release anywhere → auto-copies PNG with corner Edit/OCR toast.
                </p>
              </button>

              <button
                onClick={() => window.recodme.captureAreaOcr()}
                className="p-3 rounded-xl bg-obsidian-900/80 hover:bg-obsidian-800 border border-white/[0.08] hover:border-emerald-500/40 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-white">Screen OCR</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-emerald-500/35 font-mono text-[10px] font-bold text-emerald-400">
                    {bindings.areaOcr}
                  </kbd>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Drag over any on-screen text → copies clean text offline (~65 ms).
                </p>
              </button>

              <button
                onClick={() => window.recodme.startAreaRecordResizer()}
                className="p-3 rounded-xl bg-obsidian-900/80 hover:bg-obsidian-800 border border-white/[0.08] hover:border-sky-500/40 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-white">Area Record</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-sky-500/35 font-mono text-[10px] font-bold text-sky-300">
                    {bindings.areaRecord}
                  </kbd>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Opens capture resizer — adjust frame, press Enter & record immediately.
                </p>
              </button>

              <button
                onClick={() => window.recodme.toggleInstantRecording()}
                className="p-3 rounded-xl bg-obsidian-900/80 hover:bg-obsidian-800 border border-white/[0.08] hover:border-rose-500/40 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-white">Instant Record</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-rose-500/35 font-mono text-[10px] font-bold text-rose-300">
                    {bindings.instantRecord}
                  </kbd>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Start or stop screen capture with a compact timer and live audio meters.
                </p>
              </button>
            </div>

            <div className="mt-3 flex items-center justify-center gap-4 text-[11px] text-slate-400">
              <button
                onClick={() => setShowShortcuts(true)}
                className="hover:text-ambercore-300 font-semibold underline underline-offset-4 decoration-white/15 transition"
              >
                How to Use & All Shortcuts (?)
              </button>
              <span className="text-slate-600">•</span>
              <button
                onClick={() => setShowSettings(true)}
                className="hover:text-ambercore-300 font-semibold underline underline-offset-4 decoration-white/15 transition"
              >
                Customize Hotkeys & Tray
              </button>
            </div>

            {/* Recent Captures Visual Preview Gallery (Screenshots + Hover-Play Videos) */}
            {totalLibraryCount > 0 && (
              <section className="mt-8 w-full text-left border-t border-white/[0.08] pt-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-sm font-extrabold text-white">Recent Captures</h2>
                    <span className="text-[11px] text-slate-500 font-medium">
                      Hover videos to preview · Click to edit · Click eye for Quick Peek
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex items-center gap-0.5 bg-obsidian-900 p-1 rounded-lg border border-white/[0.08]">
                      {(
                        [
                          ['all', `All (${totalLibraryCount})`],
                          ['videos', `Videos (${projects.length})`],
                          ['screenshots', `Shots (${screenshots.length})`],
                        ] as [LibraryFilter, string][]
                      ).map(([id, lbl]) => (
                        <button
                          key={id}
                          onClick={() => setHomeGalleryTab(id)}
                          className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition ${
                            homeGalleryTab === id
                              ? 'bg-ambercore-500 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => {
                        refreshLibrary();
                        setShowProjects(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-obsidian-900 hover:bg-obsidian-800 border border-white/10 text-[11px] font-bold text-ambercore-300 transition"
                    >
                      All in Library →
                    </button>
                  </div>
                </div>

                {homeGalleryItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 rounded-xl bg-obsidian-900/50 border border-white/[0.06]">
                    No items in this filter yet.
                  </div>
                ) : (
                  <div
                    data-home-preview-gallery
                    className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5"
                  >
                    {homeGalleryItems.map((item) => {
                      const fp = item.data.folderPath;
                      return (
                        <div
                          key={fp}
                          onClick={() => handleOpenItem(item)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleOpenItem(item);
                            }
                          }}
                          className="group rounded-xl bg-obsidian-900/80 hover:bg-obsidian-800/90 border border-white/[0.08] hover:border-ambercore-500/50 p-2.5 transition cursor-pointer flex flex-col gap-2 shadow-sm"
                        >
                          <MediaPreviewThumb
                            kind={item.kind}
                            filePath={item.kind === 'screenshot' ? item.data.folderPath : item.data.screenFile}
                            durationMs={item.kind === 'video' ? item.data.durationMs : undefined}
                            width={item.data.width}
                            height={item.data.height}
                            releaseMedia={deletingPath === fp}
                            onQuickPreview={() => setQuickPreviewItem(item)}
                          />
                          <div className="min-w-0 px-0.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-bold text-slate-100 truncate">{item.data.name}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  window.recodme.revealInExplorer(fp);
                                }}
                                title="Reveal in Windows Explorer"
                                className="p-1 rounded-md text-slate-500 hover:text-white hover:bg-white/10 opacity-0 group-hover:opacity-100 transition shrink-0"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono mt-0.5">
                              <span>{new Date(item.data.updatedAt).toLocaleDateString()}</span>
                              <span>{formatBytes(item.data.sizeBytes)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
            </div>
          </div>
        )}
      </div>

      {/* Crisp Studio Action Acknowledgment Toast */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
          <div
            className={`px-3.5 py-2 rounded-xl shadow-studio border text-xs font-bold flex items-center gap-2 ${
              toast.tone === 'error'
                ? 'bg-red-500 text-white border-red-400'
                : toast.tone === 'success'
                  ? 'studio-glass border-emerald-500/50 text-slate-100'
                  : 'studio-glass border-ambercore-500/45 text-slate-100'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                toast.tone === 'error'
                  ? 'bg-white'
                  : toast.tone === 'success'
                    ? 'bg-emerald-400'
                    : 'bg-ambercore-400'
              }`}
            />
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <ExportModal open={showExport} onClose={() => setShowExport(false)} />
      <McpModal
        open={showMcp}
        onClose={() => {
          setShowMcp(false);
          window.recodme.getMcpStatus?.().then((st) => setMcpRunning(Boolean(st?.running))).catch(() => {});
        }}
      />
      <ShortcutsModal
        open={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        onOpenSettings={() => setShowSettings(true)}
      />
      <SettingsModal open={showSettings} onCheckUpdates={checkUpdates} onClose={() => {setShowSettings(false);refreshLibrary();}} />
      <MediaPreviewModal
        item={quickPreviewItem}
        onClose={() => setQuickPreviewItem(null)}
        onOpenInStudio={handleOpenItem}
        onCopyImage={async dataUrl => {
          const ok = await window.recodme.copyScreenshotDataUrl(dataUrl).catch(()=>false);
          showToast(ok ? 'Edited screenshot copied' : 'Copy failed', ok ? 'success':'error');
        }}
      />

      {showUpdateModal && <UpdateDialog state={update} error={updateError} onAction={runUpdate}
        onClose={() => setShowUpdateModal(false)} />}
    </div>
  );
};
