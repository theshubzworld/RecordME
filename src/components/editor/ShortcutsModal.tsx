import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Camera,
  Keyboard,
  Layers,
  ScanText,
  Settings,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type { AppSettings } from '../../../shared/types';

function formatAccel(accel: string): string[] {
  if (!accel) return ['Not set'];
  return accel
    .replace(/CommandOrControl/g, 'Ctrl')
    .replace(/PrintScreen/g, 'PrtSc')
    .split('+')
    .filter(Boolean);
}

const PAINT_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['Ctrl', 'C'], label: 'Copy selected shape — or copy whole annotated image when none selected' },
  { keys: ['Ctrl', 'Shift', 'C'], label: 'Always copy full annotated screenshot image to Clipboard' },
  { keys: ['Ctrl', 'V'], label: 'Paste copied annotation (or paste Clipboard image on Home screen)' },
  { keys: ['Ctrl', 'D'], label: 'Duplicate selected annotation' },
  { keys: ['Ctrl', 'Z'], label: 'Undo last stroke or edit' },
  { keys: ['Ctrl', 'Y'], label: 'Redo edit (or Ctrl+Shift+Z)' },
  { keys: ['Ctrl', 'S'], label: 'Force-save screenshot project' },
  { keys: ['V', 'P', 'H'], label: 'Tools: Select/Move · Freehand Pen · Highlighter' },
  { keys: ['A', 'L', 'R', 'O'], label: 'Tools: Arrow · Line · Rectangle · Circle / Ellipse' },
  { keys: ['T', 'N'], label: 'Tools: Write Text · Auto-numbered Step Badges (1, 2, 3)' },
  { keys: ['B', 'S', 'C', 'E'], label: 'Tools: Hide/Blur/Pixelate · Spotlight · Crop · Eraser' },
  { keys: ['Del'], label: 'Delete selected annotation (Esc deselects or exits Crop)' },
];

const VIDEO_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['Space'], label: 'Play / Pause preview' },
  { keys: ['←', '→'], label: 'Scrub ±0.25s (hold Shift for ±2s)' },
  { keys: ['Alt', 'Click'], label: 'Add or retarget Zoom directly on preview' },
  { keys: ['C'], label: 'Split video clip at playhead' },
  { keys: ['Z'], label: 'Add Zoom region at playhead' },
  { keys: ['T'], label: 'Add Cut / Trim region at playhead' },
  { keys: ['S'], label: 'Add 2× Speed region at playhead' },
  { keys: ['Ctrl', 'X / C / V / D'], label: 'Cut, Copy, Paste at playhead, or Duplicate selected timeline item' },
  { keys: ['Ctrl', 'Z / Y'], label: 'Undo / Redo edit' },
  { keys: ['Ctrl', 'S'], label: 'Force-save project immediately' },
  { keys: ['Del'], label: 'Delete selected Zoom, Cut, Speed, Blur, Layer, or Clip' },
  { keys: ['?'], label: 'Toggle this How to Use & Shortcuts guide' },
];

export const ShortcutsModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
}> = ({ open, onClose, onOpenSettings }) => {
  const [tab, setTab] = useState<'guide' | 'shortcuts'>('guide');
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    if (!open) return;
    window.recodme
      .getAppSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const hk = settings?.hotkeys;
  const areaKey = hk?.areaScreenshot || 'CommandOrControl+Shift+2';
  const fullKey = hk?.fullScreenshot || 'CommandOrControl+Shift+3';
  const paintKey = hk?.areaPaintScreenshot || 'CommandOrControl+Shift+4';
  const ocrKey = hk?.areaOcr || 'CommandOrControl+Shift+T';
  const areaRecKey = hk?.areaRecord || 'CommandOrControl+Shift+A';
  const instantRecKey = hk?.instantRecord || 'CommandOrControl+Shift+V';
  const recKey = hk?.toggleRecordHud || 'CommandOrControl+Shift+R';
  const studioKey = hk?.openStudio || 'CommandOrControl+Shift+E';
  const usePrtSc = settings?.usePrintScreenKey ?? true;

  const globalShortcuts: { keys: string[]; alt?: string; label: string }[] = [
    {
      keys: formatAccel(areaKey),
      alt: usePrtSc ? 'PrtSc' : undefined,
      label: 'Instant Area Screenshot → auto-copies to Clipboard + Corner Toast',
    },
    {
      keys: formatAccel(fullKey),
      alt: usePrtSc ? 'Ctrl+PrtSc' : undefined,
      label: 'Instant Full-Screen Screenshot → auto-copies to Clipboard',
    },
    {
      keys: formatAccel(paintKey),
      alt: usePrtSc ? 'Shift+PrtSc' : undefined,
      label: 'Area Screenshot → opens straight into Paint Studio',
    },
    {
      keys: formatAccel(ocrKey),
      label: 'Area OCR → extracts on-screen text (~65 ms) & copies to Clipboard',
    },
    {
      keys: formatAccel(areaRecKey),
      label: 'Area Resizer → Start Recording (resize box, hit Enter to record; press again to stop)',
    },
    {
      keys: formatAccel(instantRecKey),
      label: 'Instant Start / Stop Screen Recording (silent — NO Recording Bar popup!)',
    },
    {
      keys: formatAccel(recKey),
      label: 'Show / Hide floating Recording Bar (or Stop active recording)',
    },
    {
      keys: formatAccel(studioKey),
      label: 'Open / focus Recordme Studio & Library from Windows Tray',
    },
    {
      keys: ['Esc'],
      label: 'Cancel active Snip / OCR overlay immediately',
    },
  ];

  const renderKeyPills = (keys: string[], alt?: string) => (
    <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
      {keys.map((k, idx) => (
        <kbd
          key={`${k}-${idx}`}
          className="px-2 py-0.5 rounded-md bg-obsidian-800 border border-ambercore-500/35 font-mono text-[11px] font-bold text-ambercore-300"
        >
          {k}
        </kbd>
      ))}
      {alt && (
        <>
          <span className="text-[10px] text-slate-500 font-semibold px-0.5">or</span>
          <kbd className="px-2 py-0.5 rounded-md bg-obsidian-800 border border-white/15 font-mono text-[11px] font-bold text-slate-300">
            {alt}
          </kbd>
        </>
      )}
    </div>
  );

  return (
    <div
      data-studio-modal
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl studio-glass shadow-studio overflow-hidden flex flex-col max-h-[84vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-ambercore-400" />
            <div>
              <h2 className="text-sm font-extrabold text-white">How to Use Recordme & Shortcuts</h2>
              <p className="text-[11px] text-slate-400">
                ShareX-speed screenshots, instant Windows OCR, background tray & video studio
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-obsidian-950 border border-white/[0.06]">
            <button
              onClick={() => setTab('guide')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                tab === 'guide' ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              How to Use
            </button>
            <button
              onClick={() => setTab('shortcuts')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                tab === 'shortcuts' ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              All Shortcuts
            </button>
          </div>

          {onOpenSettings && (
            <button
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-bold text-ambercore-300 transition"
            >
              <Settings className="w-3.5 h-3.5" />
              Customize Hotkeys
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {tab === 'guide' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Workflow 1: ShareX-Instant Screenshots */}
                <div className="p-3.5 rounded-xl bg-obsidian-950/75 border border-white/[0.08] space-y-2">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                      <Camera className="w-4 h-4 text-ambercore-400 shrink-0" />
                      1. Instant Screenshots
                    </div>
                    <div className="flex items-center">{renderKeyPills(formatAccel(areaKey), usePrtSc ? 'PrtSc' : undefined)}</div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Press from any app, drag a region, and <strong className="text-slate-200">release</strong> — your
                    crop copies to Clipboard automatically (~5 ms) and shows a bottom-right preview toast. Paste with{' '}
                    <span className="font-mono text-ambercore-400">Ctrl+V</span> anywhere, or click{' '}
                    <strong className="text-slate-200">Edit / Paint</strong> to annotate.
                  </p>
                </div>

                {/* Workflow 2: Instant WinRT OCR */}
                <div className="p-3.5 rounded-xl bg-obsidian-950/75 border border-white/[0.08] space-y-2">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                      <ScanText className="w-4 h-4 text-emerald-400 shrink-0" />
                      2. Extract Text (OCR)
                    </div>
                    <div className="flex items-center">{renderKeyPills(formatAccel(ocrKey))}</div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Drag around any text on screen (errors, code screenshots, PDFs, videos). Windows native OCR reads
                    it offline in ~65 ms and puts the text straight on your clipboard. You can also click{' '}
                    <strong className="text-slate-200">OCR</strong> on any screenshot toast or{' '}
                    <strong className="text-slate-200">Copy Text</strong> inside Paint Studio.
                  </p>
                </div>

                {/* Workflow 3: Background Tray Mode */}
                <div className="p-3.5 rounded-xl bg-obsidian-950/75 border border-white/[0.08] space-y-2">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                      <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                      3. Silent Tray Mode
                    </div>
                    <div className="flex items-center">{renderKeyPills(formatAccel(studioKey))}</div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Close Recordme Studio (<span className="font-mono text-slate-200">X</span> or{' '}
                    <span className="font-mono text-slate-200">Alt+F4</span>) and it stays quietly in your Windows
                    system tray so your desktop stays clean. Left-click the tray icon to snip instantly, or right-click
                    for quick actions.
                  </p>
                </div>

                {/* Workflow 4: Area Resizer & Instant Headless Recording */}
                <div className="p-3.5 rounded-xl bg-obsidian-950/75 border border-white/[0.08] space-y-2">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                      <Video className="w-4 h-4 text-rose-400 shrink-0" />
                      4. Area Resizer & Instant Recording
                    </div>
                    <div className="flex items-center">
                      {renderKeyPills(formatAccel(areaRecKey), formatAccel(instantRecKey).join('+'))}
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Press <span className="font-mono text-ambercore-400">{formatAccel(areaRecKey).join('+')}</span> to
                    open the <strong className="text-slate-200">Area Resizer</strong> — drag edges, hit{' '}
                    <span className="font-mono text-slate-200">Enter</span> and recording starts immediately! Or press{' '}
                    <span className="font-mono text-ambercore-400">{formatAccel(instantRecKey).join('+')}</span> for
                    zero-bar full-screen recording. Press again to stop.
                  </p>
                </div>
              </div>

              {/* Pro Advice Box */}
              <div className="p-3.5 rounded-xl bg-ambercore-500/10 border border-ambercore-500/25 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-ambercore-300">
                  Quick Shortcut Advice
                </div>
                <ul className="text-[11px] text-slate-300 space-y-1 list-disc pl-4 leading-relaxed">
                  <li>
                    <strong className="text-white">Skip the toast for editing:</strong> use{' '}
                    <span className="font-mono text-ambercore-300">{formatAccel(paintKey).join('+')}</span>
                    {usePrtSc ? ' (or Shift+PrtSc)' : ''} to capture an area and jump straight into Paint Studio.
                  </li>
                  <li>
                    <strong className="text-white">Fast clipboard markup:</strong> press{' '}
                    <span className="font-mono text-ambercore-300">Ctrl+V</span> on the Home screen to open any copied
                    image in Paint Studio, and press <span className="font-mono text-ambercore-300">Ctrl+C</span> when
                    finished to copy the annotated result.
                  </li>
                  <li>
                    <strong className="text-white">Beautify in 1 click:</strong> toggle{' '}
                    <strong className="text-white">Beautify Frame</strong> in Paint Studio to wrap raw screenshots in
                    curated Mesh, Editorial Light, or Deep Studio backdrops with rounded corners and shadow.
                  </li>
                  <li>
                    <strong className="text-white">Conflict with Windows Snipping Tool?</strong> Click{' '}
                    <strong className="text-white">Customize Hotkeys</strong> above to toggle{' '}
                    <span className="font-mono text-ambercore-300">PrintScreen</span> or bind any custom key combo.
                  </li>
                </ul>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Section 1: Global Hotkeys */}
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-ambercore-400 px-1">
                  Global Windows Hotkeys (Work From Any App)
                </h3>
                <div className="space-y-1.5">
                  {globalShortcuts.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-obsidian-950/70 border border-white/[0.06]"
                    >
                      <span className="text-xs text-slate-300">{item.label}</span>
                      {renderKeyPills(item.keys, item.alt)}
                    </div>
                  ))}
                </div>
              </section>

              {/* Section 2: Paint Studio */}
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400 px-1">
                  Screenshot Paint Studio
                </h3>
                <div className="space-y-1.5">
                  {PAINT_SHORTCUTS.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-obsidian-950/70 border border-white/[0.06]"
                    >
                      <span className="text-xs text-slate-300">{item.label}</span>
                      {renderKeyPills(item.keys)}
                    </div>
                  ))}
                </div>
              </section>

              {/* Section 3: Video Editor */}
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400 px-1">
                  Video Motion Editor
                </h3>
                <div className="space-y-1.5">
                  {VIDEO_SHORTCUTS.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-obsidian-950/70 border border-white/[0.06]"
                    >
                      <span className="text-xs text-slate-300">{item.label}</span>
                      {renderKeyPills(item.keys)}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
