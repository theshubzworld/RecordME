import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, Pause, Play, RotateCcw, X } from 'lucide-react';

export const TeleprompterWindow: React.FC = () => {
  const [script, setScript] = useState(
    'Welcome to this quick demo! Today I will walk you through how Recordme captures your screen, adds smart auto-zoom on every click, smooths your cursor, and removes silences automatically.'
  );
  const [scrolling, setScrolling] = useState(false);
  const [speed, setSpeed] = useState(28); // px/sec
  const [fontSize, setFontSize] = useState(20);
  const textRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(()=>{
    const pauseHidden = () => { if (document.hidden) setScrolling(false); };
    document.addEventListener('visibilitychange',pauseHidden);
    return ()=>document.removeEventListener('visibilitychange',pauseHidden);
  }, []);

  useEffect(() => {
    if (!scrolling) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      if (textRef.current) {
        textRef.current.scrollTop += speed * dt;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [scrolling, speed]);

  return (
    <div className="w-full h-full flex flex-col rounded-2xl studio-glass shadow-studio overflow-hidden">
      <div className="app-drag flex items-center justify-between px-3 py-2 border-b border-white/10 bg-obsidian-950/70">
        <div className="flex items-center gap-2">
          <EyeOff className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs font-bold text-slate-200">Teleprompter</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">
            Hidden in Video
          </span>
        </div>
        <div className="app-no-drag flex items-center gap-1.5">
          <button
            onClick={() => setScrolling((v) => !v)}
            className="p-1.5 rounded-lg bg-ambercore-500 text-white hover:bg-ambercore-400"
          >
            {scrolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => {
              setScrolling(false);
              if (textRef.current) textRef.current.scrollTop = 0;
            }}
            className="p-1.5 rounded-lg bg-obsidian-800 text-slate-300 hover:text-white"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => window.recodme.toggleTeleprompter()}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <textarea
        ref={textRef}
        value={script}
        onChange={(e) => setScript(e.target.value)}
        style={{ fontSize }}
        className="flex-1 w-full bg-transparent text-slate-100 p-4 resize-none outline-none leading-relaxed font-medium"
        placeholder="Paste your talking points here…"
      />

      <div className="flex items-center gap-4 px-3 py-2 border-t border-white/10 bg-obsidian-950/60 text-[11px] text-slate-400">
        <div className="flex items-center gap-2 flex-1">
          <span>Speed</span>
          <input
            type="range"
            min={10}
            max={90}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="studio-slider"
          />
        </div>
        <div className="flex items-center gap-2 flex-1">
          <span>Size</span>
          <input
            type="range"
            min={14}
            max={34}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="studio-slider"
          />
        </div>
      </div>
    </div>
  );
};
