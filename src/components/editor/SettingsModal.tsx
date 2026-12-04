import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Keyboard,
  Layers,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import type { AppSettings, HotkeyStatus, TrayClickAction, UpdateCheckResult } from '../../../shared/types';
import { useEditorStore } from '../../store/editorStore';

type HotkeyField = keyof AppSettings['hotkeys'];

const HOTKEY_ROWS: { field: HotkeyField; label: string; hint: string }[] = [
  {
    field: 'areaScreenshot',
    label: 'Area Screenshot (Quick Copy)',
    hint: 'Freeze-frame drag & release → instant clipboard copy + corner preview',
  },
  {
    field: 'fullScreenshot',
    label: 'Full Screen Instant Screenshot',
    hint: 'Captures active display immediately to clipboard + corner preview',
  },
  {
    field: 'areaPaintScreenshot',
    label: 'Area Screenshot → Paint Studio',
    hint: 'Freeze-frame drag & release → jumps straight into Blur / Paint / Text',
  },
  {
    field: 'areaOcr',
    label: 'Extract Text (Area OCR)',
    hint: 'Drag over any text on screen → native Windows OCR copies text in ~70ms',
  },
  {
    field: 'areaRecord',
    label: 'Select Area Resizer → Start Recording',
    hint: 'Opens resizable capture box — press Enter or Start Recording to record immediately (press again to stop)',
  },
  {
    field: 'instantRecord',
    label: 'Instant Start / Stop Recording (No Bar)',
    hint: 'Starts recording immediately in background without opening the Recording Bar — press again to stop',
  },
  {
    field: 'toggleRecordHud',
    label: 'Show / Hide Recording Bar',
    hint: 'Summons floating recorder bar on demand (press again to hide or stop)',
  },
  {
    field: 'openStudio',
    label: 'Open Recordme Studio',
    hint: 'Opens Studio Editor & Library anytime from the System Tray',
  },
];

function prettyAcc(acc: string): string {
  return (acc || 'Not set')
    .replace(/CommandOrControl/gi, 'Ctrl')
    .replace(/PrintScreen/gi, 'PrtSc')
    .replace(/\+/g, ' + ');
}

function normalizeRecordmeSubfolder(
  pickedDir: string,
  sub: 'Screenshots' | 'Exports' | 'Projects'
): string {
  const clean = pickedDir.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/).filter(Boolean);
  const last = (parts[parts.length - 1] || '').toLowerCase();
  const prev = (parts[parts.length - 2] || '').toLowerCase();
  if (last === sub.toLowerCase()) return clean;
  if (last === 'recodme' || last === 'recordme') return `${clean}\\${sub}`;
  // If user picked an existing Recordme\Screenshots (or Exports/Projects) folder as base, pivot cleanly to sibling
  if (
    (last === 'screenshots' || last === 'exports' || last === 'projects') &&
    (prev === 'recordme' || prev === 'recodme')
  ) {
    const parentBase = clean.replace(/[\\/][^\\/]+$/, '');
    return `${parentBase}\\${sub}`;
  }
  return `${clean}\\Recordme\\${sub}`;
}

function keyEventToAccelerator(e: React.KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  // Use physical e.code so Shift+2 yields '2' (NOT '@'!) and works with Electron globalShortcut
  let key: string | null = null;
  if (/^Digit([0-9])$/.test(e.code)) key = e.code.slice(5);
  else if (/^Key([A-Z])$/.test(e.code)) key = e.code.slice(3);
  else if (/^F([1-9]|1[0-2])$/.test(e.code)) key = e.code;
  else if (e.code === 'PrintScreen' || e.key === 'PrintScreen') key = 'PrintScreen';
  else if (e.code === 'Space') key = 'Space';
  else if (e.code === 'Minus') key = '-';
  else if (e.code === 'Equal') key = '=';
  else if (e.code === 'BracketLeft') key = '[';
  else if (e.code === 'BracketRight') key = ']';
  else if (e.code === 'Backquote') key = '`';
  else if (e.code.startsWith('Arrow')) key = e.code.replace('Arrow', '');
  else if (e.key.length === 1 && /[a-zA-Z0-9]/.test(e.key)) key = e.key.toUpperCase();

  if (!key) return null;

  // Require at least one modifier unless it's a Function key or PrintScreen
  const isSpecialSingle = /^F([1-9]|1[0-2])$/.test(key) || key === 'PrintScreen';
  if (mods.length === 0 && !isSpecialSingle) return null;

  return [...mods, key].join('+');
}

export const SettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [status, setStatus] = useState<HotkeyStatus | null>(null);
  const [resolvedDirs, setResolvedDirs] = useState<{
    screenshotsDir: string;
    exportsDir: string;
    projectsDir: string;
  } | null>(null);
  const [recordingField, setRecordingField] = useState<HotkeyField | null>(null);
  const [appVersion, setAppVersion] = useState<string>('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const showToast = useEditorStore((s) => s.showToast);

  useEffect(() => {
    if (!open) {
      setRecordingField(null);
      window.recodme?.resumeGlobalHotkeys?.().catch(() => {});
      return;
    }
    window.recodme
      .getAppSettings()
      .then((res) => {
        setSettings(res.settings);
        setStatus(res.hotkeyStatus);
      })
      .catch(() => {});
    window.recodme
      .getStorageDirs?.()
      .then(setResolvedDirs)
      .catch(() => {});
    window.recodme
      .getAppVersion?.()
      .then(setAppVersion)
      .catch(() => {});
  }, [open]);

  async function handleCheckUpdates() {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await window.recodme.checkForUpdates(true);
      setUpdateResult(res);
      if (res.ok && res.hasUpdate) {
        showToast(`Recordme v${res.latestVersion} is available!`, 'success');
      } else if (res.ok) {
        showToast(`You're up to date (v${res.currentVersion})`, 'info');
      } else {
        showToast(res.error || 'Could not check GitHub Releases', 'error');
      }
    } finally {
      setCheckingUpdate(false);
    }
  }

  // Pause global shortcuts while recording a key combo so pressing an existing hotkey records instead of firing!
  useEffect(() => {
    if (!open) return;
    if (recordingField) {
      window.recodme?.pauseGlobalHotkeys?.().catch(() => {});
    } else {
      window.recodme?.resumeGlobalHotkeys?.().then(setStatus).catch(() => {});
    }
  }, [open, recordingField]);

  // Close Settings modal cleanly on Escape (when not actively recording a shortcut)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !recordingField) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, recordingField, onClose]);

  if (!open || !settings) return null;

  async function applyPatch(patch: Partial<AppSettings>, toastMsg?: string) {
    const res = await window.recodme.updateAppSettings(patch);
    setSettings(res.settings);
    setStatus(res.hotkeyStatus);
    if (toastMsg) showToast(toastMsg, 'success');
  }

  async function handleReset() {
    const res = await window.recodme.resetAppSettings();
    setSettings(res.settings);
    setStatus(res.hotkeyStatus);
    setRecordingField(null);
    const dirs = await window.recodme.getStorageDirs?.().catch(() => null);
    if (dirs) setResolvedDirs(dirs);
    showToast('Hotkeys & Tray settings reset to defaults', 'info');
  }

  return (
    <div
      data-studio-modal
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl studio-glass shadow-studio overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-ambercore-500/15 border border-ambercore-500/40 flex items-center justify-center">
              <Settings className="w-4 h-4 text-ambercore-400" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-white">Global Hotkeys & Background Tray</h2>
              <p className="text-[11px] text-slate-400">
                Use Recordme silently from Windows Tray just like ShareX
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Global Hotkeys Section */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Global Windows Shortcuts
                </h3>
              </div>
              <span className="text-[10px] text-slate-500">Click any shortcut pill to rebind</span>
            </div>

            <div className="space-y-1.5">
              {HOTKEY_ROWS.map((row) => {
                const isRec = recordingField === row.field;
                const ok = status ? status[row.field] : true;
                return (
                  <div
                    key={row.field}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl studio-card"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                        {row.label}
                        {ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <span title="Shortcut in use by another app">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">{row.hint}</div>
                    </div>

                    <button
                      onClick={() => setRecordingField(isRec ? null : row.field)}
                      onKeyDown={(e) => {
                        if (!isRec) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === 'Escape') {
                          setRecordingField(null);
                          return;
                        }
                        const acc = keyEventToAccelerator(e);
                        if (acc) {
                          setRecordingField(null);
                          applyPatch(
                            { hotkeys: { ...settings.hotkeys, [row.field]: acc } },
                            `Updated ${row.label} → ${prettyAcc(acc)}`
                          );
                        }
                      }}
                      className={`shrink-0 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold border transition ${
                        isRec
                          ? 'bg-ambercore-500 text-white border-ambercore-400 shadow-amberGlow animate-pulse'
                          : 'bg-obsidian-950 border-white/15 text-ambercore-300 hover:border-ambercore-500/60'
                      }`}
                    >
                      {isRec ? 'Press keys…' : prettyAcc(settings.hotkeys[row.field])}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* ShareX PrintScreen Binding */}
            <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl studio-card">
              <div>
                <div className="text-xs font-bold text-slate-100 flex items-center gap-2">
                  Also Bind PrintScreen (ShareX Style)
                  {settings.usePrintScreenKey && status && (
                    <span
                      className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                        status.printScreen
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {status.printScreen ? 'PrtSc Active' : 'Held by Windows/ShareX'}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500">
                  PrtSc = Area • Ctrl+PrtSc = Full Screen • Shift+PrtSc = Area → Paint Studio
                </div>
              </div>
              <button
                onClick={() => applyPatch({ usePrintScreenKey: !settings.usePrintScreenKey })}
                className={`studio-toggle shrink-0 ${settings.usePrintScreenKey ? 'is-on' : ''}`}
              >
                <span className="studio-toggle-thumb" />
              </button>
            </div>
          </section>

          {/* Background Daemon & System Tray Section */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Background & System Tray Behavior
            </h3>

            <div className="space-y-2 p-3 rounded-xl studio-card">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">Keep Recording Bar Hidden Until Summoned</div>
                  <div className="text-[10px] text-slate-500">
                    No floating HUD bar on startup — press {prettyAcc(settings.hotkeys.toggleRecordHud)} whenever you want to record
                  </div>
                </div>
                <button
                  onClick={() => applyPatch({ hideHudOnStartup: !settings.hideHudOnStartup })}
                  className={`studio-toggle shrink-0 ${settings.hideHudOnStartup ? 'is-on' : ''}`}
                >
                  <span className="studio-toggle-thumb" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <div>
                  <div className="text-xs font-semibold text-slate-200">Stay Active in System Tray on Close</div>
                  <div className="text-[10px] text-slate-500">
                    Clicking X hides Recordme silently so your screenshot hotkeys stay ready 24/7
                  </div>
                </div>
                <button
                  onClick={() => applyPatch({ minimizeToTrayOnClose: !settings.minimizeToTrayOnClose })}
                  className={`studio-toggle shrink-0 ${settings.minimizeToTrayOnClose ? 'is-on' : ''}`}
                >
                  <span className="studio-toggle-thumb" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <div>
                  <div className="text-xs font-semibold text-slate-200">Start Silently in Tray with Windows</div>
                  <div className="text-[10px] text-slate-500">
                    Automatically runs in the background when you log into Windows (packaged app)
                  </div>
                </div>
                <button
                  onClick={() => applyPatch({ launchAtLogin: !settings.launchAtLogin })}
                  className={`studio-toggle shrink-0 ${settings.launchAtLogin ? 'is-on' : ''}`}
                >
                  <span className="studio-toggle-thumb" />
                </button>
              </div>

              <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-300">System Tray Left-Click Action</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 bg-obsidian-950 p-1 rounded-lg">
                  {(
                    [
                      ['area-screenshot', 'Area Shot'],
                      ['area-record', 'Area Rec'],
                      ['instant-record', 'Instant Rec'],
                      ['toggle-hud', 'Record Bar'],
                      ['open-studio', 'Studio'],
                    ] as [TrayClickAction, string][]
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      onClick={() => applyPatch({ trayClickAction: val })}
                      className={`py-1.5 rounded-md text-[11px] font-bold transition ${
                        settings.trayClickAction === val
                          ? 'bg-ambercore-500 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Output & Storage Folders Section */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Output & Storage Folders
                </h3>
              </div>
              <button
                onClick={async () => {
                  const res = await window.recodme.flattenLegacyScreenshots();
                  if (res.migrated > 0) {
                    showToast(`Converted ${res.migrated} old screenshot folders into flat PNGs`, 'success');
                  } else {
                    showToast('All screenshots are already clean flat PNGs', 'info');
                  }
                }}
                title="Convert older .recodme-shot folders into flat visible PNGs while keeping Paint edits"
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[10px] font-bold text-ambercore-300 transition"
              >
                <Layers className="w-3 h-3" /> Flatten Old Shot Folders → PNGs
              </button>
            </div>

            <div className="space-y-2 p-3 rounded-xl studio-card">
              {/* 1-Click Master Base Folder: automatically creates Recordme\Screenshots, Exports & Projects */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
                <div>
                  <div className="text-xs font-bold text-white">Change All Folders at Once</div>
                  <div className="text-[10px] text-slate-400">
                    Pick any drive or folder — Recordme auto-creates <span className="font-mono text-ambercore-400">Recordme\Screenshots</span>, <span className="font-mono text-ambercore-400">Exports</span> &amp; <span className="font-mono text-ambercore-400">Projects</span>
                  </div>
                </div>
                <button
                  onClick={async () => {
                    const picked = await window.recodme.pickFolder('Select Base Folder for Recordme');
                    if (!picked) return;
                    const nextStorage = {
                      screenshotsDir: normalizeRecordmeSubfolder(picked, 'Screenshots'),
                      exportsDir: normalizeRecordmeSubfolder(picked, 'Exports'),
                      projectsDir: normalizeRecordmeSubfolder(picked, 'Projects'),
                    };
                    await applyPatch({ storage: nextStorage });
                    const dirs = await window.recodme.getStorageDirs();
                    setResolvedDirs(dirs);
                    showToast('Created & switched all Recordme folders', 'success');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ambercore-500 hover:bg-ambercore-400 text-white text-[11px] font-extrabold shrink-0 transition"
                >
                  Pick Base Folder…
                </button>
              </div>

              {(
                [
                  [
                    'screenshotsDir',
                    'Screenshots',
                    'Screenshots Folder (Flat PNGs)',
                    'Auto-creates Recordme\\Screenshots inside any folder you pick',
                  ],
                  [
                    'exportsDir',
                    'Exports',
                    'Video & SRT Exports Folder',
                    'Auto-creates Recordme\\Exports for MP4, GIF, snapshots & .SRT files',
                  ],
                  [
                    'projectsDir',
                    'Projects',
                    'Video Projects Folder',
                    'Auto-creates Recordme\\Projects for editable .recodme recordings',
                  ],
                ] as const
              ).map(([field, subName, label, hint]) => {
                const customVal = settings.storage?.[field] || '';
                const activePath = customVal || resolvedDirs?.[field] || 'Default';
                return (
                  <div
                    key={field}
                    className="space-y-1.5 pt-2 first:pt-0 first:border-0 border-t border-white/[0.06]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-200">{label}</div>
                        <div className="text-[10px] text-slate-500">{hint}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={async () => {
                            const picked = await window.recodme.pickFolder(`Select ${label}`, activePath);
                            if (!picked) return;
                            const resolved = normalizeRecordmeSubfolder(picked, subName);
                            await applyPatch({
                              storage: { ...(settings.storage || {}), [field]: resolved },
                            });
                            const dirs = await window.recodme.getStorageDirs();
                            setResolvedDirs(dirs);
                            showToast(`Saved to ${resolved}`, 'success');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-ambercore-500 hover:text-white border border-white/10 text-[11px] font-bold text-ambercore-300 transition"
                        >
                          Browse…
                        </button>
                        <button
                          onClick={() => activePath && window.recodme.openFolderPath(activePath)}
                          title="Open folder in Explorer"
                          className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-300 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        {customVal && (
                          <button
                            onClick={async () => {
                              await applyPatch({
                                storage: { ...(settings.storage || {}), [field]: '' },
                              });
                              const dirs = await window.recodme.getStorageDirs();
                              setResolvedDirs(dirs);
                              showToast(`Reset ${label} to default`, 'info');
                            }}
                            title="Reset to default folder"
                            className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-400 hover:text-white transition"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="px-2.5 py-1 rounded-md bg-obsidian-950 border border-white/[0.07] font-mono text-[10px] text-slate-400 truncate">
                      {activePath}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* About & GitHub Release Updates Section */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <div className="flex items-center gap-1.5">
              <ArrowUpCircle className="w-3.5 h-3.5 text-emerald-400" />
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                App Version &amp; GitHub Updates
              </h3>
            </div>
            <div className="p-3 rounded-xl studio-card flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-100 flex items-center gap-2">
                  <span>Recordme Studio {appVersion ? `v${appVersion}` : ''}</span>
                  {updateResult?.ok && !updateResult.hasUpdate && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-extrabold">
                      Up to date ✓
                    </span>
                  )}
                  {updateResult?.ok && updateResult.hasUpdate && (
                    <span className="px-1.5 py-0.5 rounded bg-ambercore-500/20 text-ambercore-300 text-[10px] font-extrabold">
                      v{updateResult.latestVersion} available
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {updateResult && !updateResult.ok
                    ? updateResult.error || 'Could not reach GitHub Releases'
                    : 'Checks github.com/theshubzworld/RecordME/releases for newer Windows installers'}
                </div>
                <div className="text-[10px] text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>Built by <strong className="text-slate-200">Shubz World</strong></span>
                  <button
                    type="button"
                    onClick={() => window.recodme.openReleaseUrl('https://github.com/theshubzworld')}
                    className="text-ambercore-400 hover:underline font-mono"
                  >
                    @theshubzworld
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => window.recodme.openReleaseUrl('https://theinstadna.com')}
                    className="text-slate-300 hover:text-white hover:underline font-mono"
                  >
                    theinstadna.com
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => window.recodme.openReleaseUrl('https://instagram.com/theinstadna')}
                    className="text-slate-300 hover:text-white hover:underline font-mono"
                  >
                    IG @theinstadna
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => window.recodme.openReleaseUrl('https://instagram.com/shubz.ai.labs')}
                    className="text-slate-300 hover:text-white hover:underline font-mono"
                  >
                    IG @shubz.ai.labs
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {updateResult?.ok && updateResult.hasUpdate && (
                  <button
                    onClick={() =>
                      window.recodme.openReleaseUrl(updateResult.downloadUrl || updateResult.releaseUrl)
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white text-[11px] font-extrabold transition"
                  >
                    <Download className="w-3.5 h-3.5" /> Download v{updateResult.latestVersion}
                  </button>
                )}
                <button
                  disabled={checkingUpdate}
                  onClick={handleCheckUpdates}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[11px] font-bold text-slate-200 disabled:opacity-60 transition"
                >
                  <RefreshCw className={`w-3 h-3 text-ambercore-400 ${checkingUpdate ? 'animate-spin' : ''}`} />
                  {checkingUpdate ? 'Checking…' : 'Check for Updates'}
                </button>
                <button
                  onClick={() => window.recodme.openReleaseUrl('https://github.com/theshubzworld/RecordME/releases')}
                  title="Open GitHub Releases"
                  className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-slate-400 hover:text-white transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-obsidian-950/60 flex items-center justify-between">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs font-semibold text-slate-300 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
          </button>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
