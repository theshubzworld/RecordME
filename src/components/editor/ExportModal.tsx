import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCopy, Download, Film, FolderOpen, Sparkles, X } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { runStudioExport } from '../../engine/Exporter';
import type { AspectRatioPreset, ExportProgress } from '../../../shared/types';

export const ExportModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const project = useEditorStore((s) => s.project);
  const [format, setFormat] = useState<'mp4' | 'gif'>('mp4');
  const [selectedAspects, setSelectedAspects] = useState<AspectRatioPreset[]>(['16:9']);
  const [resolution, setResolution] = useState<'720p' | '1080p' | '1440p' | '4k'>('1080p');
  const [fps, setFps] = useState<30 | 60>(30);
  const [quality, setQuality] = useState<'standard' | 'high' | 'studio'>('high');
  const [copyToClipboard, setCopyToClipboard] = useState(true);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [copiedToast, setCopiedToast] = useState(false);
  const [outputDir, setOutputDir] = useState<string>('');
  const cancelRef = useRef<{cancelled:boolean; cancel?:()=>void}>({ cancelled:false });
  function cancelExport() {
    cancelRef.current.cancelled = true;
    cancelRef.current.cancel?.();
    setProgress(null);
  }

  useEffect(() => {
    if (!open) return;
    window.recodme.getExportsDir().then(setOutputDir).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, exporting, onClose]);

  if (!open || !project) return null;

  function toggleAspect(ar: AspectRatioPreset) {
    setSelectedAspects((prev) => {
      if (prev.includes(ar)) {
        return prev.length === 1 ? prev : prev.filter((x) => x !== ar);
      }
      return [...prev, ar];
    });
  }

  async function handleStartExport() {
    if (!project || exporting) return;
    if (format === 'mp4' && project.media.captureWarnings?.length &&
        !confirm('Recording warnings: ' + project.media.captureWarnings.join(' • ') + ' Export available tracks?')) return;
    if (format === 'mp4' && (!project.media.micFile || project.audio.micMuted || !project.audio.micVolume) &&
        (project.media.hasSystemAudio === false || project.audio.systemMuted || !project.audio.systemVolume) &&
        (!project.audio.musicPath || !project.audio.musicVolume) &&
        !confirm('All audio tracks are off or missing. Export a silent MP4?')) return;
    cancelRef.current = { cancelled: false };
    setExporting(true);
    setProgress({ stage: 'rendering', percent: 2, currentLabel: 'Preparing studio renderer…' });
    try {
      await runStudioExport(
        project,
        {
          projectId: project.id,
          format,
          aspectRatios: selectedAspects,
          resolution,
          fps,
          quality,
          copyToClipboard,
        },
        (p) => setProgress(p),
        cancelRef.current
      );
    } catch (err) {
      if (cancelRef.current.cancelled) return;
      setProgress({
        stage: 'error',
        percent: 0,
        currentLabel: 'Export failed',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
  }

  async function handleCopyPath(p: string) {
    await window.recodme.copyFileToClipboard(p);
    setCopiedToast(true);
    setTimeout(() => setCopiedToast(false), 1800);
  }

  return (
    <div data-studio-modal className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl studio-glass shadow-studio overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-ambercore-500/15 border border-ambercore-500/40 flex items-center justify-center">
              <Download className="w-4 h-4 text-ambercore-400" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-white">Export & Quick Share</h2>
              <p className="text-[11px] text-slate-400">Multi-aspect studio rendering via FFmpeg</p>
            </div>
          </div>
          <button
            onClick={() => {
              if (exporting) cancelExport();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Format */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              disabled={exporting}
              onClick={() => setFormat('mp4')}
              className={`p-3 rounded-xl border text-left transition ${
                format === 'mp4'
                  ? 'bg-ambercore-500/15 border-ambercore-500 text-white'
                  : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <Film className="w-4 h-4 text-ambercore-400" /> MP4 Video (H.264)
              </div>
              <div className="text-[10px] text-slate-400 mt-1">Crisp video + noise-reduced AAC audio</div>
            </button>

            <button
              disabled={exporting}
              onClick={() => setFormat('gif')}
              className={`p-3 rounded-xl border text-left transition ${
                format === 'gif'
                  ? 'bg-ambercore-500/15 border-ambercore-500 text-white'
                  : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <Sparkles className="w-4 h-4 text-ambercore-400" /> Animated GIF
              </div>
              <div className="text-[10px] text-slate-400 mt-1">2-pass palette optimized for Slack & docs</div>
            </button>
          </div>

          {/* Multi-Aspect Batch Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300">Aspect Ratios (Batch Export)</span>
              <span className="text-[10px] text-ambercore-400 font-semibold">
                {selectedAspects.length} selected
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {(['16:9', '9:16', '1:1', 'native'] as AspectRatioPreset[]).map((ar) => {
                const active = selectedAspects.includes(ar);
                return (
                  <button
                    key={ar}
                    disabled={exporting}
                    onClick={() => toggleAspect(ar)}
                    className={`py-2 rounded-xl text-xs font-bold border transition ${
                      active
                        ? 'bg-ambercore-500 text-white border-ambercore-400'
                        : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {ar === 'native' ? 'Native' : ar}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Resolution / FPS / Quality */}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400">Resolution</label>
              <select
                disabled={exporting}
                value={resolution}
                onChange={(e) => setResolution(e.target.value as typeof resolution)}
                className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value="720p">720p HD</option>
                <option value="1080p">1080p Full HD</option>
                <option value="1440p">1440p QHD</option>
                <option value="4k">4K Ultra HD</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400">Frame Rate</label>
              <select
                disabled={exporting}
                value={fps}
                onChange={(e) => setFps(Number(e.target.value) as 30 | 60)}
                className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value={30}>30 FPS (Fast)</option>
                <option value={60}>60 FPS (Silky)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400">Quality</label>
              <select
                disabled={exporting}
                value={quality}
                onChange={(e) => setQuality(e.target.value as typeof quality)}
                className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value="standard">Standard</option>
                <option value="high">High</option>
                <option value="studio">Studio Master</option>
              </select>
            </div>
          </div>

          {/* Output Folder Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-400">Output Folder</span>
              <button
                disabled={exporting}
                onClick={async () => {
                  const picked = await window.recodme.pickFolder('Select Video Exports Folder', outputDir);
                  if (!picked) return;
                  const clean = picked.replace(/[\\/]+$/, '');
                  const parts = clean.split(/[\\/]/).filter(Boolean);
                  const last = (parts[parts.length - 1] || '').toLowerCase();
                  const resolved =
                    last === 'exports'
                      ? clean
                      : last === 'recodme' || last === 'recordme'
                        ? `${clean}\\Exports`
                        : `${clean}\\Recordme\\Exports`;
                  const res = await window.recodme.getAppSettings();
                  await window.recodme.updateAppSettings({
                    storage: { ...(res.settings.storage || {}), exportsDir: resolved },
                  });
                  setOutputDir(resolved);
                }}
                className="text-ambercore-400 hover:text-ambercore-300 font-bold disabled:opacity-50"
              >
                Change Folder…
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10">
              <span className="font-mono text-[11px] text-slate-300 truncate">{outputDir || 'Default Exports'}</span>
              <button
                type="button"
                onClick={() => outputDir && window.recodme.openFolderPath(outputDir)}
                title="Open output folder"
                className="text-slate-400 hover:text-white shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={copyToClipboard}
              onChange={(e) => setCopyToClipboard(e.target.checked)}
              className="accent-ambercore-500 w-4 h-4 rounded"
            />
            Automatically copy exported file to Windows Clipboard
          </label>

          {/* Progress or Completion Card */}
          {progress && (
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-white/10 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-2">
                  {progress.stage === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                  {progress.currentLabel}
                </span>
                <span className="font-mono font-bold text-ambercore-400">{progress.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-obsidian-800 overflow-hidden">
                <div
                  style={{ width: `${progress.percent}%` }}
                  className={`h-full transition-all duration-150 ${
                    progress.stage === 'error'
                      ? 'bg-red-500'
                      : progress.stage === 'done'
                        ? 'bg-emerald-500'
                        : 'bg-ambercore-500'
                  }`}
                />
              </div>
              {progress.error && <div className="text-xs text-red-400">{progress.error}</div>}
              {progress.outputPaths && progress.outputPaths.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {progress.outputPaths.map((out) => (
                    <div key={out} className="flex items-center justify-between gap-2 text-[11px] bg-obsidian-900 px-2.5 py-1.5 rounded-lg">
                      <span className="truncate text-slate-300 font-mono">{out.split(/[\\/]/).pop()}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleCopyPath(out)}
                          className="px-2 py-1 rounded bg-ambercore-500/15 text-ambercore-300 hover:bg-ambercore-500/25 flex items-center gap-1 font-semibold"
                        >
                          <ClipboardCopy className="w-3 h-3" /> {copiedToast ? 'Copied!' : 'Copy'}
                        </button>
                        <button
                          onClick={() => window.recodme.revealInExplorer(out)}
                          className="px-2 py-1 rounded bg-obsidian-800 text-slate-200 hover:text-white flex items-center gap-1 font-semibold"
                        >
                          <FolderOpen className="w-3 h-3" /> Folder
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-obsidian-950/60 flex items-center justify-end gap-2">
          {exporting ? (
            <button
              onClick={() => {
                cancelExport();
              }}
              className="px-4 py-2 rounded-xl bg-red-500/20 border border-red-500/50 text-red-300 text-xs font-bold"
            >
              Cancel Export
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                Close
              </button>
              <button
                onClick={handleStartExport}
                className="px-5 py-2 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition flex items-center gap-2"
              >
                <Download className="w-4 h-4" />
                Export {selectedAspects.length > 1 ? `${selectedAspects.length} Formats` : format.toUpperCase()}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
