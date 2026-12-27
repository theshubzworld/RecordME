import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCopy,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { runStudioExport } from '../../engine/Exporter';
import { computeOutputDimensions } from '../../engine/Compositor';
import { planEdits } from '../../../shared/audioPlan';
import type {
  AspectRatioPreset,
  ExportProgress,
  ExportResolutionPreset,
  ExportSizeProbeResult,
} from '../../../shared/types';

type SharePresetId =
  | 'source'
  | 'whatsapp_16'
  | 'whatsapp_64'
  | 'discord_10'
  | 'web_720'
  | 'youtube_1080'
  | 'reels_916'
  | 'master_4k';

interface SharePresetCard {
  id: SharePresetId;
  label: string;
  badge: string;
  desc: string;
  targetMb?: number;
  resolution: ExportResolutionPreset;
  aspect?: AspectRatioPreset;
  fps: 30 | 60;
  quality: 'standard' | 'high' | 'studio';
  bitrateMbps?: number;
  audioKbps: 96 | 128 | 192 | 256;
}

const SHARE_PRESETS: SharePresetCard[] = [
  {
    id: 'source',
    label: 'Match Source',
    badge: 'NATIVE',
    desc: 'Original res · High',
    resolution: 'native',
    fps: 30,
    quality: 'high',
    audioKbps: 192,
  },
  {
    id: 'whatsapp_16',
    label: 'WhatsApp',
    badge: '≤ 16 MB',
    desc: 'Auto-fit chat limit',
    targetMb: 16,
    resolution: '720p',
    fps: 30,
    quality: 'standard',
    audioKbps: 128,
  },
  {
    id: 'whatsapp_64',
    label: 'WhatsApp HD',
    badge: '≤ 64 MB',
    desc: '1080p HD auto-fit',
    targetMb: 64,
    resolution: '1080p',
    fps: 30,
    quality: 'high',
    audioKbps: 128,
  },
  {
    id: 'discord_10',
    label: 'Discord Free',
    badge: '≤ 10 MB',
    desc: 'Auto-fit 10 MB cap',
    targetMb: 10,
    resolution: '720p',
    fps: 30,
    quality: 'standard',
    audioKbps: 96,
  },
  {
    id: 'web_720',
    label: 'Slack / Web',
    badge: '720p30',
    desc: 'Crisp · 4 Mbps',
    resolution: '720p',
    fps: 30,
    quality: 'standard',
    bitrateMbps: 4,
    audioKbps: 128,
  },
  {
    id: 'youtube_1080',
    label: 'YouTube HD',
    badge: '1080p60',
    desc: '60fps · 16 Mbps',
    resolution: '1080p',
    aspect: '16:9',
    fps: 60,
    quality: 'high',
    bitrateMbps: 16,
    audioKbps: 192,
  },
  {
    id: 'reels_916',
    label: 'Reels / Shorts',
    badge: '9:16',
    desc: 'Vertical 1080p60',
    resolution: '1080p',
    aspect: '9:16',
    fps: 60,
    quality: 'high',
    bitrateMbps: 14,
    audioKbps: 192,
  },
  {
    id: 'master_4k',
    label: '4K Studio',
    badge: '2160p60',
    desc: 'Ultra HD Master',
    resolution: '4k',
    fps: 60,
    quality: 'studio',
    audioKbps: 256,
  },
];

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const ExportModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const project = useEditorStore((s) => s.project);
  const [format, setFormat] = useState<'mp4' | 'gif'>('mp4');
  const [activePreset, setActivePreset] = useState<SharePresetId | 'custom'>('source');
  const [selectedAspects, setSelectedAspects] = useState<AspectRatioPreset[]>(['16:9']);
  const [resolution, setResolution] = useState<ExportResolutionPreset>('1080p');
  const [fps, setFps] = useState<30 | 60>(30);
  const [quality, setQuality] = useState<'standard' | 'high' | 'studio'>('high');
  const [targetBitrateMbps, setTargetBitrateMbps] = useState<number | undefined>(undefined);
  const [audioBitrateKbps, setAudioBitrateKbps] = useState<96 | 128 | 192 | 256>(192);
  const [targetSizeMb, setTargetSizeMb] = useState<number | null>(null);
  const [customTargetInput, setCustomTargetInput] = useState('16');
  const [useInOutRange, setUseInOutRange] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [copyToClipboard, setCopyToClipboard] = useState(true);

  const [sizeProbe, setSizeProbe] = useState<ExportSizeProbeResult | null>(null);
  const [probingSize, setProbingSize] = useState(false);
  const probeSeqRef = useRef(0);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [copiedToast, setCopiedToast] = useState(false);
  const [outputDir, setOutputDir] = useState<string>('');
  const cancelRef = useRef<{ cancelled: boolean; cancel?: () => void }>({ cancelled: false });

  function cancelExport() {
    cancelRef.current.cancelled = true;
    cancelRef.current.cancel?.();
    setProgress(null);
  }

  const hasInOutRange = Boolean(
    project &&
      typeof project.inPointMs === 'number' &&
      typeof project.outPointMs === 'number' &&
      project.outPointMs > project.inPointMs + 100
  );

  const outputDurationSec = useMemo(() => {
    if (!project) return 1;
    try {
      const spans = planEdits(project, { useInOutRange: hasInOutRange && useInOutRange });
      return Math.max(0.25, spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0));
    } catch {
      return Math.max(0.25, project.media.durationMs / 1000);
    }
  }, [project, hasInOutRange, useInOutRange]);

  const primaryAspect = selectedAspects[0] || project?.beautification.aspectRatio || '16:9';
  const primaryDims = useMemo(() => {
    if (!project) return { width: 1920, height: 1080 };
    return computeOutputDimensions(primaryAspect, resolution, project.media.width, project.media.height);
  }, [project, primaryAspect, resolution]);

  useEffect(() => {
    if (!open) return;
    if (project?.beautification.aspectRatio) {
      setSelectedAspects([project.beautification.aspectRatio]);
    }
    setUseInOutRange(hasInOutRange);
    window.recodme.getExportsDir().then(setOutputDir).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, exporting, onClose, project?.beautification.aspectRatio, hasInOutRange]);

  // Real Debounced Encoded Output Size Probe (NO fake heuristic estimates!)
  useEffect(() => {
    if (!open || !project || exporting || typeof window.recodme?.probeExportSize !== 'function') return;
    const seq = ++probeSeqRef.current;
    setProbingSize(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.recodme.probeExportSize({
          project,
          width: primaryDims.width,
          height: primaryDims.height,
          fps,
          quality,
          format,
          targetBitrateMbps: format === 'mp4' ? targetBitrateMbps : undefined,
          audioBitrateKbps,
          useInOutRange: hasInOutRange && useInOutRange,
        });
        if (probeSeqRef.current === seq) {
          setSizeProbe(res);
          setProbingSize(false);
        }
      } catch {
        if (probeSeqRef.current === seq) {
          setProbingSize(false);
        }
      }
    }, 360);
    return () => window.clearTimeout(timer);
  }, [
    open,
    project,
    exporting,
    primaryDims.width,
    primaryDims.height,
    fps,
    quality,
    format,
    targetBitrateMbps,
    audioBitrateKbps,
    hasInOutRange,
    useInOutRange,
  ]);

  if (!open || !project) return null;

  function applyTargetSizeAutoFit(mb: number, keepRes = false) {
    const cleanMb = Math.max(2, Math.min(2048, Number(mb) || 16));
    const durSec = Math.max(0.5, outputDurationSec);
    const totalBitsPerSec = (cleanMb * 1024 * 1024 * 8) / durSec;
    const effAudio: 96 | 128 | 192 | 256 = cleanMb <= 12 ? 96 : cleanMb <= 30 ? 128 : 192;
    // Reserve AAC audio + 10% MP4 mux/VBR headroom
    const videoBps = Math.max(300_000, (totalBitsPerSec - effAudio * 1000) * 0.9);
    const vbrMbps = Math.max(0.35, Math.min(80, Math.round((videoBps / 1_000_000) * 10) / 10));

    setTargetSizeMb(cleanMb);
    setCustomTargetInput(String(cleanMb));
    setAudioBitrateKbps(effAudio);
    setTargetBitrateMbps(vbrMbps);
    setQuality(vbrMbps < 5 ? 'standard' : 'high');

    // Keep text sharp on long clips by gracefully stepping down to 720p30 when bitrate gets tight
    if (!keepRes) {
      if (vbrMbps < 2.2) {
        setResolution('720p');
        setFps(30);
      } else if (vbrMbps < 5.0 && (resolution === '4k' || resolution === '1440p')) {
        setResolution('1080p');
        setFps(30);
      }
    }
  }

  function tightenTargetFit() {
    if (!targetSizeMb || !sizeProbe?.ok || sizeProbe.measuredTotalBytes <= 0) return;
    const targetBytes = targetSizeMb * 1024 * 1024;
    const ratio = (targetBytes / sizeProbe.measuredTotalBytes) * 0.9;
    const currentMbps = targetBitrateMbps ?? Math.max(1, sizeProbe.measuredBitrateKbps / 1000);
    const nextMbps = Math.max(0.3, Math.min(80, Math.round(currentMbps * ratio * 10) / 10));
    setTargetBitrateMbps(nextMbps);
  }

  function applySharePreset(p: SharePresetCard) {
    setFormat('mp4');
    setActivePreset(p.id);
    setResolution(p.resolution);
    setFps(p.fps);
    setQuality(p.quality);
    setAudioBitrateKbps(p.audioKbps);
    if (p.aspect) setSelectedAspects([p.aspect]);
    if (p.targetMb) {
      applyTargetSizeAutoFit(p.targetMb, true);
    } else {
      setTargetSizeMb(null);
      setTargetBitrateMbps(p.bitrateMbps);
    }
  }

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
    if (
      format === 'mp4' &&
      project.media.captureWarnings?.length &&
      !confirm('Recording warnings: ' + project.media.captureWarnings.join(' • ') + ' Export available tracks?')
    )
      return;
    if (
      format === 'mp4' &&
      (!project.media.micFile || project.audio.micMuted || !project.audio.micVolume) &&
      (project.media.hasSystemAudio === false || project.audio.systemMuted || !project.audio.systemVolume) &&
      (!project.audio.musicPath || !project.audio.musicVolume) &&
      !confirm('All audio tracks are off or missing. Export a silent MP4?')
    )
      return;
    cancelRef.current = { cancelled: false };
    setExporting(true);
    setProgress({ stage: 'rendering', percent: 2, currentLabel: 'Preparing GPU studio renderer…' });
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
          targetBitrateMbps: format === 'mp4' ? targetBitrateMbps : undefined,
          audioBitrateKbps,
          useInOutRange: hasInOutRange && useInOutRange,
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

  const measuredBytes = sizeProbe?.ok ? sizeProbe.measuredTotalBytes : 0;
  const overTarget = Boolean(targetSizeMb && measuredBytes > targetSizeMb * 1024 * 1024);

  return (
    <div data-studio-modal className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl studio-glass shadow-studio overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-ambercore-500/15 border border-ambercore-500/40 flex items-center justify-center">
              <Download className="w-4 h-4 text-ambercore-400" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-white">Export Studio & Share Optimizer</h2>
              <p className="text-[11px] text-slate-400">
                Zero-copy D3D11 GPU renderer · {formatClock(outputDurationSec)} output · real measured file size
              </p>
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

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Format + Real Measured Size Strip */}
          <div className="grid grid-cols-12 gap-2.5 items-stretch">
            <button
              disabled={exporting}
              onClick={() => setFormat('mp4')}
              className={`col-span-4 p-2.5 rounded-xl border text-left transition ${
                format === 'mp4'
                  ? 'bg-ambercore-500/15 border-ambercore-500 text-white'
                  : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Film className="w-3.5 h-3.5 text-ambercore-400" /> MP4 (H.264 GPU)
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Fast D3D11 + AAC audio</div>
            </button>

            <button
              disabled={exporting}
              onClick={() => {
                setFormat('gif');
                setTargetSizeMb(null);
                setTargetBitrateMbps(undefined);
              }}
              className={`col-span-3 p-2.5 rounded-xl border text-left transition ${
                format === 'gif'
                  ? 'bg-ambercore-500/15 border-ambercore-500 text-white'
                  : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Sparkles className="w-3.5 h-3.5 text-ambercore-400" /> GIF
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">2-pass palette</div>
            </button>

            {/* Real Measured Output Size Card */}
            <div className="col-span-5 px-3 py-2 rounded-xl bg-obsidian-950 border border-white/10 flex flex-col justify-center">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <HardDrive className="w-3 h-3 text-ambercore-400" />
                  {sizeProbe?.isExactFullEncode ? 'Exact Size' : 'Measured Size'}
                </span>
                {probingSize ? (
                  <span className="flex items-center gap-1 text-[11px] font-mono text-ambercore-400">
                    <Loader2 className="w-3 h-3 animate-spin" /> Measuring…
                  </span>
                ) : sizeProbe?.ok ? (
                  <span className={`text-sm font-mono font-extrabold ${overTarget ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {formatBytes(measuredBytes)}
                    {selectedAspects.length > 1 && (
                      <span className="text-[10px] font-normal text-slate-400"> / clip</span>
                    )}
                  </span>
                ) : (
                  <span className="text-[11px] font-mono text-slate-500">—</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-1 mt-0.5 text-[10px] text-slate-400">
                <span className="font-mono truncate">
                  {primaryDims.width}×{primaryDims.height} · {fps}fps
                  {sizeProbe?.ok && sizeProbe.measuredBitrateKbps > 0
                    ? ` · ${(sizeProbe.measuredBitrateKbps / 1000).toFixed(1)} Mbps`
                    : ''}
                </span>
                {targetSizeMb && sizeProbe?.ok && !probingSize && (
                  overTarget ? (
                    <button
                      onClick={tightenTargetFit}
                      className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-300 font-bold shrink-0"
                    >
                      Tighten ≤{targetSizeMb}MB
                    </button>
                  ) : (
                    <span className="text-emerald-400 font-bold shrink-0">Fits ≤{targetSizeMb}MB ✓</span>
                  )
                )}
              </div>
            </div>
          </div>

          {/* One-Click Share & Social Delivery Presets (ShutDaCut-Style) */}
          {format === 'mp4' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Quick Share & Delivery Presets
                </span>
                {hasInOutRange && (
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-ambercore-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useInOutRange}
                      onChange={(e) => setUseInOutRange(e.target.checked)}
                      className="accent-ambercore-500 w-3.5 h-3.5 rounded"
                    />
                    In → Out Range only ({formatClock((project.inPointMs || 0) / 1000)}–
                    {formatClock((project.outPointMs || 0) / 1000)})
                  </label>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {SHARE_PRESETS.map((p) => {
                  const active = activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      disabled={exporting}
                      onClick={() => applySharePreset(p)}
                      className={`p-2 rounded-xl border text-left transition ${
                        active
                          ? 'bg-ambercore-500/15 border-ambercore-500 text-white'
                          : 'bg-obsidian-950 border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold truncate">{p.label}</span>
                        <span
                          className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                            p.targetMb
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {p.badge}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{p.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Target File Size Auto-Fit Bar (WhatsApp / Discord / Email / Custom MB) */}
          {format === 'mp4' && (
            <div className="p-3 rounded-xl bg-obsidian-950 border border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5 text-emerald-400" /> Optimize File Size (Target Cap)
                </span>
                <div className="flex items-center gap-1">
                  <button
                    disabled={exporting}
                    onClick={() => {
                      setTargetSizeMb(null);
                      setTargetBitrateMbps(undefined);
                      setActivePreset('custom');
                    }}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                      targetSizeMb === null
                        ? 'bg-ambercore-500 text-white border-ambercore-400'
                        : 'bg-obsidian-900 border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    Auto
                  </button>
                  {[10, 16, 25, 50, 100].map((mb) => (
                    <button
                      key={mb}
                      disabled={exporting}
                      onClick={() => {
                        setActivePreset('custom');
                        applyTargetSizeAutoFit(mb);
                      }}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border transition ${
                        targetSizeMb === mb
                          ? 'bg-emerald-500 text-white border-emerald-400'
                          : 'bg-obsidian-900 border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {mb}MB
                    </button>
                  ))}
                  <div className="flex items-center gap-1 ml-1">
                    <input
                      type="number"
                      min={2}
                      max={2048}
                      value={customTargetInput}
                      onChange={(e) => setCustomTargetInput(e.target.value)}
                      className="w-14 px-1.5 py-0.5 rounded-md bg-obsidian-900 border border-white/15 text-[10px] font-mono text-white outline-none focus:border-emerald-500"
                    />
                    <button
                      disabled={exporting}
                      onClick={() => {
                        setActivePreset('custom');
                        applyTargetSizeAutoFit(Number(customTargetInput));
                      }}
                      className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-[10px] font-bold text-emerald-300"
                    >
                      Fit MB
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Resolution / FPS / Quality + Aspect Ratios */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">Resolution</label>
              <select
                disabled={exporting}
                value={resolution}
                onChange={(e) => {
                  setActivePreset('custom');
                  setResolution(e.target.value as ExportResolutionPreset);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value="native">
                  Native ({project.media.width}×{project.media.height})
                </option>
                <option value="720p">720p HD</option>
                <option value="1080p">1080p Full HD</option>
                <option value="1440p">1440p QHD</option>
                <option value="4k">4K Ultra HD</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">Frame Rate</label>
              <select
                disabled={exporting}
                value={fps}
                onChange={(e) => {
                  setActivePreset('custom');
                  setFps(Number(e.target.value) as 30 | 60);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value={30}>30 FPS (Smaller)</option>
                <option value={60}>60 FPS (Silky)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">Quality</label>
              <select
                disabled={exporting}
                value={quality}
                onChange={(e) => {
                  setActivePreset('custom');
                  setTargetSizeMb(null);
                  setTargetBitrateMbps(undefined);
                  setQuality(e.target.value as typeof quality);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-semibold text-white outline-none focus:border-ambercore-500"
              >
                <option value="standard">Standard</option>
                <option value="high">High</option>
                <option value="studio">Studio Master</option>
              </select>
            </div>
          </div>

          {/* Aspect Ratios + Advanced Bitrate Toggle */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-400 mr-1">Aspect:</span>
              {(['16:9', '9:16', '1:1', 'native'] as AspectRatioPreset[]).map((ar) => {
                const active = selectedAspects.includes(ar);
                return (
                  <button
                    key={ar}
                    disabled={exporting}
                    onClick={() => toggleAspect(ar)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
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
            {format === 'mp4' && (
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-ambercore-400"
              >
                <SlidersHorizontal className="w-3 h-3" />
                {showAdvanced ? 'Hide Bitrate' : 'Bitrate & Audio'}
              </button>
            )}
          </div>

          {format === 'mp4' && showAdvanced && (
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-obsidian-950 border border-white/10">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400 font-semibold">Video Bitrate</span>
                  <span className="font-mono text-ambercore-400 font-bold">
                    {targetBitrateMbps ? `${targetBitrateMbps.toFixed(1)} Mbps` : 'Auto'}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={targetBitrateMbps ?? 12}
                  onChange={(e) => {
                    setActivePreset('custom');
                    setTargetSizeMb(null);
                    setTargetBitrateMbps(Number(e.target.value));
                  }}
                  className="studio-slider"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">AAC Audio Bitrate</label>
                <div className="grid grid-cols-4 gap-1">
                  {([96, 128, 192, 256] as const).map((kbps) => (
                    <button
                      key={kbps}
                      onClick={() => setAudioBitrateKbps(kbps)}
                      className={`py-1 rounded-md text-[10px] font-mono font-bold border ${
                        audioBitrateKbps === kbps
                          ? 'bg-ambercore-500 text-white border-ambercore-400'
                          : 'bg-obsidian-900 border-white/10 text-slate-400'
                      }`}
                    >
                      {kbps}k
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Output Folder + Clipboard */}
          <div className="flex items-center justify-between gap-3 flex-wrap pt-0.5">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 flex-1 min-w-0">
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
                className="text-[11px] text-ambercore-400 hover:text-ambercore-300 font-bold shrink-0"
              >
                Change…
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={copyToClipboard}
                onChange={(e) => setCopyToClipboard(e.target.checked)}
                className="accent-ambercore-500 w-3.5 h-3.5 rounded"
              />
              Copy file to Clipboard
            </label>
          </div>

          {/* Progress or Completion Card */}
          {progress && (
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-white/10 space-y-2.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-semibold text-slate-200 flex items-center gap-2 truncate">
                  {progress.stage === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                  {progress.currentLabel}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {progress.encoder && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300">
                      {progress.encoder}
                    </span>
                  )}
                  {progress.speedFactor && progress.speedFactor > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-mono font-bold text-sky-300">
                      {progress.speedFactor.toFixed(1)}×
                    </span>
                  )}
                  <span className="font-mono font-bold text-ambercore-400">{progress.percent}%</span>
                </div>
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
                  {progress.outputPaths.map((out, idx) => {
                    const bytes = progress.outputSizes?.[idx];
                    return (
                      <div key={out} className="flex items-center justify-between gap-2 text-[11px] bg-obsidian-900 px-2.5 py-1.5 rounded-lg">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="truncate text-slate-300 font-mono">{out.split(/[\\/]/).pop()}</span>
                          {bytes && bytes > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-mono text-[10px] font-bold shrink-0">
                              {formatBytes(bytes)}
                            </span>
                          )}
                        </div>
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
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-obsidian-950/60 flex items-center justify-end gap-2 shrink-0">
          {exporting ? (
            <button
              onClick={cancelExport}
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
                {sizeProbe?.ok && !probingSize && ` (${formatBytes(measuredBytes)})`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
