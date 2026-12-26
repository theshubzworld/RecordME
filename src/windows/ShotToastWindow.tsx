import React, { useEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy, FolderOpen, Paintbrush, ScanText, Trash2, X } from 'lucide-react';

interface ToastPayload {
  mode?: 'screenshot' | 'ocr';
  folderPath?: string;
  name: string;
  width: number;
  height: number;
  thumbDataUrl: string;
  ocrCopied?: boolean;
  ocrText?: string;
  ocrMs?: number;
}

export const ShotToastWindow: React.FC = () => {
  const [data, setData] = useState<ToastPayload | null>(null);
  const [hovered, setHovered] = useState(false);
  const [ocrCopied, setOcrCopied] = useState(false);
  const [copiedAgain, setCopiedAgain] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrViewText, setOcrViewText] = useState<string | null>(null);
  const [ocrViewMs, setOcrViewMs] = useState<number>(0);
  const [remainingPct, setRemainingPct] = useState(100);
  const elapsedRef = useRef(0);
  const hoveredRef = useRef(false);
  hoveredRef.current = hovered;

  useEffect(() => {
    const unsub = window.recodme.onShotToastData((payload) => {
      elapsedRef.current = 0;
      setRemainingPct(100);
      setOcrBusy(false);
      setData(payload);
      setOcrCopied(Boolean(payload.ocrCopied));
      if (payload.mode === 'ocr') {
        setOcrViewText(payload.ocrText ?? '');
        setOcrViewMs(payload.ocrMs ?? 0);
      } else {
        setOcrViewText(null);
        setOcrViewMs(0);
      }
    });
    return () => unsub();
  }, []);

  const dismissMs = ocrViewText !== null ? 8000 : 5500;

  useEffect(() => {
    if (!data) return;
    const step = 50;
    const timer = setInterval(() => {
      if (hoveredRef.current) return;
      elapsedRef.current += step;
      const pct = Math.max(0, 100 - (elapsedRef.current / dismissMs) * 100);
      setRemainingPct(pct);
      if (elapsedRef.current >= dismissMs) {
        clearInterval(timer);
        window.recodme.shotToastClose();
      }
    }, step);
    return () => clearInterval(timer);
  }, [data, dismissMs]);

  if (!data) return null;

  async function handleRunOcrOnShot() {
    if (!data?.folderPath || ocrBusy) return;
    setOcrBusy(true);
    elapsedRef.current = 0;
    try {
      const res = await window.recodme.recognizeOcrShotFolder(data.folderPath);
      setOcrCopied(Boolean(res.ok && res.text.trim()));
      setOcrViewText(res.ok ? res.text || '(No text found)' : res.error || 'OCR failed');
      setOcrViewMs(res.elapsedMs || 0);
    } finally {
      setOcrBusy(false);
    }
  }

  const isOcrView = ocrViewText !== null;
  const lineCount = isOcrView ? ocrViewText.split('\n').filter((l) => l.trim()).length : 0;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="w-full h-full p-2 select-none flex items-end justify-end"
    >
      <div
        className={`w-full h-full rounded-2xl studio-glass shadow-studio overflow-hidden flex flex-col border ${
          isOcrView ? 'border-emerald-500/45' : 'border-ambercore-500/35'
        }`}
      >
        {isOcrView ? (
          /* OCR Text Extraction View */
          <>
            <div className="px-3 py-2 bg-obsidian-900/95 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                <span>
                  {ocrCopied && lineCount > 0 ? `Copied ${lineCount} line${lineCount > 1 ? 's' : ''}` : 'Nothing copied'}
                </span>
                {ocrViewMs > 0 && (
                  <span className="font-mono text-[10px] text-slate-400">({ocrViewMs}ms)</span>
                )}
              </div>
              <button
                onClick={() => window.recodme.shotToastClose()}
                title="Dismiss"
                className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 p-2.5 bg-obsidian-950/90">
              <textarea
                readOnly
                value={ocrViewText || '(No text detected in selected region)'}
                className="w-full h-full resize-none bg-transparent text-[11px] font-mono text-slate-100 leading-relaxed outline-none select-text"
              />
            </div>

            <div className="px-2.5 py-2 bg-obsidian-900/95 border-t border-white/[0.08] flex items-center gap-1.5">
              <button
                onClick={() => {
                  window.recodme.writeClipboardText(ocrViewText || '');
                  setCopiedAgain(true);
                  setTimeout(() => setCopiedAgain(false), 1200);
                }}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-xs transition"
              >
                {copiedAgain ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                {copiedAgain ? 'Copied Text!' : 'Copy Text'}
              </button>
              {data.folderPath && (
                <button
                  onClick={() => window.recodme.shotToastEdit(data.folderPath!)}
                  className="px-2.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-1"
                >
                  <Paintbrush className="w-3.5 h-3.5 text-ambercore-400" /> Paint
                </button>
              )}
            </div>
          </>
        ) : (
          /* Screenshot Thumbnail View with 1-Click Edit / Paint & 1-Click OCR */
          <>
            <div
              onClick={() => data.folderPath && window.recodme.shotToastEdit(data.folderPath)}
              title="Click to open in Paint & Redact Studio"
              className="relative flex-1 min-h-0 bg-obsidian-950/90 flex items-center justify-center overflow-hidden cursor-pointer group"
            >
              <img
                src={data.thumbDataUrl}
                alt={data.name}
                className="max-w-full max-h-full object-contain transition group-hover:scale-[1.02]"
              />

              <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded-full bg-obsidian-950/90 border border-emerald-500/45 text-[10px] font-bold text-emerald-400 shadow">
                <Check className="w-3 h-3" />
                Copied to Clipboard
              </div>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  window.recodme.shotToastClose();
                }}
                title="Dismiss"
                className="absolute top-2 right-2 p-1 rounded-full bg-obsidian-950/85 border border-white/10 text-slate-300 hover:text-white hover:bg-obsidian-800 transition"
              >
                <X className="w-3 h-3" />
              </button>

              <div className="absolute bottom-1.5 right-2 px-1.5 py-0.5 rounded bg-obsidian-950/85 font-mono text-[9px] font-bold text-slate-300">
                {data.width}×{data.height}
              </div>
            </div>

            <div className="px-2.5 py-2 bg-obsidian-900/95 border-t border-white/[0.08] flex items-center justify-between gap-1.5">
              <button
                onClick={() => data.folderPath && window.recodme.shotToastEdit(data.folderPath)}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
              >
                <Paintbrush className="w-3.5 h-3.5" />
                Edit / Paint
              </button>

              <button
                disabled={ocrBusy}
                onClick={handleRunOcrOnShot}
                title="Extract Text via Windows Native OCR (~70ms)"
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-400 font-bold text-xs transition disabled:opacity-60"
              >
                <ScanText className="w-3.5 h-3.5" />
                {ocrBusy ? '…' : 'OCR'}
              </button>

              <button
                onClick={() => {
                  if (data.folderPath) window.recodme.shotToastCopy(data.folderPath);
                  setCopiedAgain(true);
                  setTimeout(() => setCopiedAgain(false), 1200);
                }}
                title="Copy Image Again"
                className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300 hover:text-ambercore-300 transition"
              >
                {copiedAgain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
              </button>

              <button
                onClick={() => data.folderPath && window.recodme.shotToastReveal(data.folderPath)}
                title="Reveal in Folder"
                className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300 hover:text-white transition"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => data.folderPath && window.recodme.shotToastDelete(data.folderPath)}
                title="Delete Screenshot"
                className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-red-500/20 border border-white/10 text-slate-400 hover:text-red-400 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}

        {/* Countdown progress line (pauses on hover) */}
        <div className="h-[2.5px] w-full bg-obsidian-800 overflow-hidden">
          <div
            style={{ width: `${remainingPct}%` }}
            className={`h-full transition-[width] duration-75 ease-linear ${
              isOcrView ? 'bg-emerald-500' : 'bg-ambercore-500'
            }`}
          />
        </div>
      </div>
    </div>
  );
};
