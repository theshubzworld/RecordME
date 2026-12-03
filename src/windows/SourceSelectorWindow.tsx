import React, { useEffect, useState } from 'react';
import { AppWindow, Check, Monitor, RefreshCw, Search, X } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import type { CaptureSource } from '../../shared/types';

export const SourceSelectorWindow: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const initialTab = params.get('tab') === 'window' ? 'window' : 'screen';

  const [tab, setTab] = useState<'screen' | 'window'>(initialTab);
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');

  async function loadSources() {
    setLoading(true);
    try {
      const list = await window.recodme.getSources();
      setSources(list);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSources();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') window.recodme.submitSourceSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const screens = sources.filter((s) => s.type === 'screen');
  const windows = sources.filter((s) => s.type === 'window');
  const filtered = (tab === 'screen' ? screens : windows).filter((s) =>
    !query.trim() ? true : s.name.toLowerCase().includes(query.toLowerCase())
  );

  function choose(src: CaptureSource) {
    setSelectedId(src.id);
    window.recodme.submitSourceSelection(src);
  }

  return (
    <div className="w-full h-full flex flex-col rounded-2xl studio-glass shadow-studio overflow-hidden select-none">
      {/* Header */}
      <div className="app-drag flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08] bg-obsidian-950/75">
        <div className="flex items-center gap-2.5">
          <BrandMark size={24} />
          <div>
            <h2 className="text-sm font-extrabold text-white leading-tight">Select Capture Source</h2>
            <p className="text-[11px] text-slate-400">Choose a display or open application window</p>
          </div>
        </div>

        <div className="app-no-drag flex items-center gap-2">
          <button
            onClick={loadSources}
            title="Refresh Sources"
            className="p-2 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300 hover:text-ambercore-400 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => window.recodme.submitSourceSelection(null)}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="px-5 py-3 flex items-center justify-between gap-3 border-b border-white/[0.06] bg-obsidian-900/60">
        <div className="flex items-center gap-1 bg-obsidian-950 p-1 rounded-xl border border-white/5">
          <button
            onClick={() => setTab('screen')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              tab === 'screen'
                ? 'bg-ambercore-500 text-white shadow-amberGlow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Screens ({screens.length})
          </button>
          <button
            onClick={() => setTab('window')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              tab === 'window'
                ? 'bg-ambercore-500 text-white shadow-amberGlow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <AppWindow className="w-3.5 h-3.5" />
            Windows ({windows.length})
          </button>
        </div>

        <div className="relative flex-1 max-w-[230px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter windows…"
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-obsidian-950 border border-white/10 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-ambercore-500/70"
          />
        </div>
      </div>

      {/* Large Visual Preview Grid */}
      <div className="flex-1 overflow-y-auto p-5">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            Capturing live window previews…
          </div>
        ) : filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-500 gap-2">
            <span>No {tab === 'screen' ? 'displays' : 'visible windows'} found.</span>
            <span className="text-[11px] text-slate-600">
              Minimized windows cannot be captured by Windows.
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            {filtered.map((src) => {
              const isSel = selectedId === src.id;
              return (
                <button
                  key={src.id}
                  onClick={() => choose(src)}
                  className={`group text-left rounded-2xl overflow-hidden border transition bg-obsidian-950/90 hover:scale-[1.01] ${
                    isSel
                      ? 'border-ambercore-400 ring-2 ring-ambercore-500/40'
                      : 'border-white/10 hover:border-ambercore-500/60'
                  }`}
                >
                  <div className="relative aspect-video bg-obsidian-900 overflow-hidden">
                    <img
                      src={src.thumbnailDataUrl}
                      alt={src.name}
                      className="w-full h-full object-contain bg-black"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition flex items-end justify-end p-2.5">
                      <span className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-ambercore-500 text-white text-[11px] font-extrabold shadow-amberGlow">
                        <Check className="w-3 h-3" /> Select
                      </span>
                    </div>
                    {src.bounds && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 border border-white/10 font-mono text-[10px] text-slate-200">
                        {src.bounds.width}×{src.bounds.height}
                      </span>
                    )}
                  </div>
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100 group-hover:text-ambercore-300 truncate">
                      {src.name}
                    </span>
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 shrink-0">
                      {src.type}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
