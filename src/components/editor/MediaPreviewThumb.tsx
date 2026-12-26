import { renderScreenshotFrame } from '../../engine/ScreenshotCompositor';
import { useScreenshotStore } from '../../store/screenshotStore';
import React, { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Eye, Film, Image as ImageIcon, Pencil, Play, X } from 'lucide-react';
import type { ProjectSummary, ScreenshotSummary } from '../../../shared/types';

export type PreviewableItem =
  | { kind: 'video'; data: ProjectSummary }
  | { kind: 'screenshot'; data: ScreenshotSummary };

function useShotPreview(path?: string, thumb = false) {
  const active = useScreenshotStore(s => s.shot?.folderPath === path || s.shot?.imageFile === path ? s.shot : null);
  const [result, setResult] = useState<{path:string; active:typeof active; url:string}>();
  useEffect(()=>{
    if (!path) return;
    let stale = false;
    const render = async () => {
      const shot = active || await window.recodme.previewScreenshot(path);
      if (!shot || stale) return;
      const img = new Image();
      img.src = window.recodme.getMediaUrl(shot.imageFile);
      await img.decode();
      if (stale) return;
      const canvas = document.createElement('canvas');
      renderScreenshotFrame(canvas.getContext('2d')!, img, shot, null);
      let out = canvas;
      if (thumb && canvas.width > 420) {
        out = document.createElement('canvas');
        out.width = 420;
        out.height = Math.max(1,Math.round(canvas.height * 420 / canvas.width));
        out.getContext('2d')!.drawImage(canvas,0,0,out.width,out.height);
      }
      setResult({path,active,url:out.toDataURL('image/png')});
    };
    render().catch(()=>setResult(undefined));
    return ()=>{stale = true;};
  },[path, active, thumb]);
  return result && result.path === path && result.active === active ? result.url : '';
}

function fmtDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const MediaPreviewThumb: React.FC<{
  kind: 'video' | 'screenshot';
  filePath?: string;
  durationMs?: number;
  width: number;
  height: number;
  releaseMedia?: boolean;
  compact?: boolean;
  onQuickPreview?: (e: React.MouseEvent) => void;
}> = ({ kind, filePath, durationMs = 0, width, height, releaseMedia = false, compact = false, onQuickPreview }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isHoverPlaying, setIsHoverPlaying] = useState(false);
  const [imgError, setImgError] = useState(false);

  const shotPreview = useShotPreview(kind === 'screenshot' && !releaseMedia ? filePath : undefined,true);
  const mediaUrl = kind === 'screenshot' ? shotPreview : filePath && !releaseMedia ? window.recodme.getMediaUrl(filePath) : '';

  // Release file handle immediately when an item is being deleted on Windows
  useEffect(() => {
    const v = videoRef.current;
    if (releaseMedia && v) {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore
      }
    }
  }, [releaseMedia]);

  function handleMouseEnter() {
    if (kind !== 'video' || !videoRef.current || releaseMedia) return;
    const v = videoRef.current;
    v.play()
      .then(() => setIsHoverPlaying(true))
      .catch(() => {});
  }

  function handleMouseLeave() {
    if (kind !== 'video' || !videoRef.current) return;
    const v = videoRef.current;
    v.pause();
    try {
      v.currentTime = Math.min(0.15, (v.duration || 1) * 0.05);
    } catch {
      // ignore seek before metadata
    }
    setIsHoverPlaying(false);
  }

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`group/thumb relative w-full ${
        compact ? 'h-28' : 'aspect-video'
      } rounded-lg overflow-hidden bg-obsidian-950 border border-white/[0.07] select-none`}
    >
      {kind === 'screenshot' ? (
        mediaUrl && !imgError ? (
          <img
            src={mediaUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover transition duration-300 group-hover/thumb:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-600">
            <ImageIcon className="w-7 h-7" />
          </div>
        )
      ) : mediaUrl ? (
        <>
          <video
            ref={videoRef}
            src={`${mediaUrl}#t=0.15`}
            muted
            loop
            playsInline
            preload="metadata"
            className="w-full h-full object-cover"
          />
          {!isHoverPlaying && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/15 pointer-events-none transition group-hover/thumb:bg-black/5">
              <div className="w-8 h-8 rounded-full bg-black/65 border border-white/25 backdrop-blur-sm flex items-center justify-center text-white shadow-lg">
                <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="w-full h-full flex items-center justify-center text-slate-600">
          <Film className="w-7 h-7" />
        </div>
      )}

      {/* Top-Left Type Badge */}
      <div
        className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider backdrop-blur-md border pointer-events-none ${
          kind === 'screenshot'
            ? 'bg-emerald-500/80 border-emerald-300/40 text-white'
            : 'bg-black/70 border-white/20 text-white'
        }`}
      >
        {kind === 'screenshot' ? 'PNG' : isHoverPlaying ? '● Playing' : 'Video'}
      </div>

      {/* Top-Right Quick Peek Lightbox Trigger */}
      {onQuickPreview && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickPreview(e);
          }}
          title="Quick Preview"
          className="absolute top-1.5 right-1.5 p-1.5 rounded-md bg-black/70 hover:bg-ambercore-500 border border-white/20 text-white opacity-0 group-hover/thumb:opacity-100 transition backdrop-blur-md"
        >
          <Eye className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Bottom-Right Duration / Dimensions Pill */}
      <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/75 border border-white/15 font-mono text-[10px] font-bold text-white backdrop-blur-md pointer-events-none">
        {kind === 'video' ? fmtDuration(durationMs) : `${width}×${height}`}
      </div>
    </div>
  );
};

export const MediaPreviewModal: React.FC<{
  item: PreviewableItem | null;
  onClose: () => void;
  onOpenInStudio: (item: PreviewableItem) => void;
  onCopyImage?: (imageFile: string) => void;
}> = ({ item, onClose, onOpenInStudio, onCopyImage }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const v = videoRef.current;
      if (v) {
        try {
          v.pause();
          v.removeAttribute('src');
          v.load();
        } catch {
          // ignore
        }
      }
    };
  }, [item]);

  const [audioError,setAudioError] = useState(false);
  const shotPreview = useShotPreview(item?.kind === 'screenshot' ? item.data.folderPath : undefined);
  const mic = useRef<HTMLAudioElement | null>(null);
  useEffect(()=>{setAudioError(false);},[item]);
  if (!item) return null;

  const isShot = item.kind === 'screenshot';
  const filePath = isShot ? item.data.imageFile : item.data.screenFile;
  const mediaUrl = isShot ? shotPreview : filePath ? window.recodme.getMediaUrl(filePath) : '';

  return (
    <div
      data-studio-modal
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] rounded-2xl studio-glass shadow-studio overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            {isShot ? (
              <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Film className="w-4 h-4 text-ambercore-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white truncate">{item.data.name}</div>
              <div className="text-[11px] font-mono text-slate-400">
                {isShot
                  ? `Screenshot • ${item.data.width}×${item.data.height} • ${fmtSize(item.data.sizeBytes)}`
                  : `Original take ${audioError ? '• Mic unavailable' : item.data.micFile ? (item.data.audio?.micMuted ? '• Mic muted' : '• Mic included') : '• No mic'} • ${fmtDuration(item.data.durationMs)} • ${item.data.width}×${item.data.height} • ${fmtSize(item.data.sizeBytes)}`}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Close Preview (Esc)"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Full Media Preview Stage */}
        <div className="flex-1 min-h-0 bg-obsidian-950/90 flex items-center justify-center p-4 overflow-hidden">
          {isShot ? (
            mediaUrl ? (
              <img
                src={mediaUrl}
                alt={item.data.name}
                className="max-w-full max-h-[68vh] object-contain rounded-lg shadow-2xl border border-white/10"
              />
            ) : (
              <div className="text-xs text-slate-500">Screenshot file not found</div>
            )
          ) : mediaUrl ? (
            <>
            {item.data.micFile && !item.data.audio?.micMuted && <audio ref={mic} src={window.recodme.getMediaUrl(item.data.micFile)}
              onError={()=>setAudioError(true)} preload="auto"/>}
            <video
              key={filePath}
              muted={item.data.audio?.systemMuted}
              onLoadedMetadata={e=>{e.currentTarget.volume=Math.min(1,item.data.audio?.systemVolume ?? 1);}}
              onPlaying={e=>{
                if (!mic.current) return;
                mic.current.currentTime=e.currentTarget.currentTime;
                mic.current.volume=Math.min(1,item.data.audio?.micVolume ?? 1);
                mic.current.play().catch(()=>setAudioError(true));
              }}
              onPause={()=>mic.current?.pause()} onWaiting={()=>mic.current?.pause()}
              onSeeking={()=>mic.current?.pause()}
              onSeeked={e=>{if(mic.current) mic.current.currentTime=e.currentTarget.currentTime;}}
              onRateChange={e=>{if(mic.current) mic.current.playbackRate=e.currentTarget.playbackRate;}}
              onVolumeChange={e=>{if(mic.current && !item.data.audio?.systemMuted) mic.current.muted=e.currentTarget.muted;}}
              ref={videoRef}
              src={mediaUrl}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-[68vh] rounded-lg shadow-2xl border border-white/10 bg-black"
            />
            </>
          ) : (
            <div className="text-xs text-slate-500">Video file not found</div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-obsidian-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.recodme.revealInExplorer(item.data.folderPath)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-semibold text-slate-300 hover:text-white transition"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Show in Folder
            </button>
            {isShot && onCopyImage && mediaUrl && (
              <button
                onClick={() => onCopyImage(mediaUrl)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-semibold text-slate-300 hover:text-white transition"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-400" /> Copy PNG
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-semibold text-slate-300 transition"
            >
              Close
            </button>
            <button
              onClick={() => {
                const target = item;
                onClose();
                onOpenInStudio(target);
              }}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
            >
              <Pencil className="w-3.5 h-3.5" />
              {isShot ? 'Open in Paint Studio' : 'Open in Video Editor'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
