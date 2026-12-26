import React, { useEffect, useRef } from 'react';
import { ArrowUpCircle, CheckCircle2, Download, ExternalLink, Loader2, X } from 'lucide-react';
import type { UpdateState } from '../../../shared/types';

type Props = {
  state: UpdateState;
  error: string;
  onAction: (action: 'check' | 'download' | 'cancel' | 'install') => void;
  onClose: () => void;
};

const mb = (n: number) => (n / 1048576).toFixed(1) + ' MB';
const primary = 'flex items-center gap-2 bg-ambercore-500 hover:bg-ambercore-400 text-white font-bold text-xs px-4 py-2 rounded-lg';
const secondary = 'px-3 py-2 text-xs font-semibold text-slate-300 rounded-lg hover:bg-white/10';

export function UpdateDialog({ state, error, onAction, onClose }: Props) {
  const { stage, result, received = 0 } = state;
  const total = result?.installerSize || 0;
  const percent = total ? Math.floor(100 * received / total) : 0;
  const waiting = stage === 'checking' || stage === 'verifying' || stage === 'idle';
  const title = {
    idle: 'Checking for updates…', checking: 'Checking for updates…',
    available: 'Update available', current: 'Recordme is up to date',
    downloading: 'Downloading update', ready: 'Ready to install',
    verifying: 'Verifying installer…', error: 'Could not check for updates',
  }[stage];
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={dialog} data-studio-modal aria-labelledby="updates-title"
      onCancel={e => { e.preventDefault(); if (stage !== 'verifying') onClose(); }}
      onKeyDown={e => e.stopPropagation()}
      className="m-auto w-full max-w-md rounded-2xl bg-transparent text-slate-200 backdrop:bg-black/60 backdrop:backdrop-blur-sm">
      <div className="studio-glass rounded-2xl shadow-studio overflow-hidden">
        <header className="flex items-center gap-3 px-5 py-4 border-b border-white/10">
          <div className="p-2 rounded-xl bg-ambercore-500/15 text-ambercore-400">
            {waiting ? <Loader2 className="animate-spin w-5 h-5" /> :
              stage === 'current' || stage === 'ready' ? <CheckCircle2 className="w-5 h-5" /> : <ArrowUpCircle className="w-5 h-5" />}
          </div>
          <div className="flex-1" aria-live="polite">
            <h2 id="updates-title" className="text-sm font-bold text-white">{title}</h2>
            <div className="text-xs text-slate-400">Recordme for Windows
              {result && ' · v' + result.currentVersion}
              {result?.hasUpdate && ' → v' + result.latestVersion}
            </div>
          </div>
          <button aria-label="Close updates" disabled={stage === 'verifying'} onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="px-5 py-4 text-xs leading-relaxed space-y-3">
          {stage === 'current' && <p>You have the latest stable version.</p>}
          {stage === 'checking' && <p>Looking for a newer Windows release on GitHub.</p>}
          {stage === 'available' && <p>{result?.manualReason ||
            'Download the ' + mb(total) + ' installer now. You choose when to close Recordme and install.'}</p>}
          {stage === 'downloading' && <div>
            <div className="flex justify-between font-semibold"><span>{mb(received)} of {mb(total)}</span><span>{percent}%</span></div>
            <progress aria-label="Update download" className="w-full h-2 accent-ambercore-500" value={received} max={total} />
            <p className="text-slate-400 mt-2">You can hide this window and keep working.</p>
          </div>}
          {stage === 'ready' && <p>The download passed its checksum check. Save your work before continuing. Recordme will close and Windows Setup will open.</p>}
          {stage === 'verifying' && <p>Checking the installer again before closing Studio.</p>}
          {(error || state.message) && <p role="alert" className="text-ambercore-400 break-words">{error || state.message}</p>}
          {result?.hasUpdate && result.notes && <section>
            <h3 className="font-bold mb-1">What’s new</h3>
            <p className="whitespace-pre-wrap break-words max-h-[32vh] overflow-auto text-slate-300">{result.notes}</p>
          </section>}
        </div>
        <footer className="flex items-center gap-1 px-4 py-3 border-t border-white/10 bg-obsidian-950/60">
          <button onClick={() => window.recodme.openReleaseUrl(result?.releaseUrl || 'https://github.com/theshubzworld/RecordME/releases')}
            className="flex gap-1.5 items-center text-xs text-slate-400 hover:text-ambercore-400">
            <ExternalLink className="w-3.5 h-3.5" /> Releases
          </button>
          <div className="flex-1" />
          {stage === 'downloading' && <button className={secondary} onClick={() => onAction('cancel')}>Cancel download</button>}
          {stage !== 'verifying' && <button className={secondary} onClick={onClose}>
            {stage === 'downloading' ? 'Hide' : result?.hasUpdate ? 'Later' : 'Close'}
          </button>}
          {(stage === 'error' || error && stage === 'idle' || stage === 'available' && result?.manualReason) &&
            <button className={primary} onClick={() => onAction('check')}>Retry</button>}
          {stage === 'available' && result?.downloadUrl && <button className={primary} onClick={() => onAction('download')}>
            <Download className="w-4 h-4" /> Download update
          </button>}
          {stage === 'ready' && <button className={primary} onClick={() => onAction('install')}>Install and Close</button>}
        </footer>
      </div>
    </dialog>
  );
}
