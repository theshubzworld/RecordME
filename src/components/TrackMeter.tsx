import React, { useEffect, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';

export function TrackMeter({name, track, paused, compact = false}: {
  name: 'Mic' | 'System'; track?: MediaStreamTrack; paused: boolean; compact?: boolean;
}) {
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [status, setStatus] = useState('Checking');
  useEffect(() => {
    if (!track || paused || muted) return;
    let context: AudioContext | undefined;
    let last = performance.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser); // no speaker output
      void context.resume().catch(() => setStatus('No meter'));
      const data = new Float32Array(analyser.fftSize);
      timer = setInterval(() => {
        analyser.getFloatTimeDomainData(data);
        let peak = 0;
        for (const sample of data) peak = Math.max(peak, Math.abs(sample));
        const bars = Math.max(0, Math.min(7, Math.ceil(7 + 20 * Math.log10(peak || 1e-8) / 8)));
        setLevel(bars);
        if (bars) last = performance.now();
        setStatus(track.readyState === 'ended' ? 'Lost' : track.muted ? 'Interrupted' :
          context?.state !== 'running' ? 'No meter' : bars ? 'Signal' :
          performance.now() - last >= 8000 ? 'Quiet 8s+' : 'Quiet');
      }, 110);
    } catch { setStatus('No meter'); }
    return () => { clearInterval(timer); void context?.close(); };
  }, [track, paused, muted]);
  const state = !track ? 'Off' : track.readyState === 'ended' ? 'Lost' : muted ? 'Muted' : paused ? 'Held' : status;
  const Icon = name === 'Mic' ? (muted || !track ? MicOff : Mic) : (muted || !track ? VolumeX : Volume2);
  return <button disabled={!track || state === 'Lost'} title={track ? (muted ? 'Unmute ' : 'Mute ') + name + ' • ' + track.label : name + ' off for this take'}
    aria-label={name + ' ' + state} aria-pressed={muted}
    onClick={() => { if (track) { track.enabled = muted; setMuted(!muted); } }}
    className={'flex items-center justify-center gap-1.5 rounded-xl px-2 py-1 text-[11px] font-semibold hover:bg-white/10 ' +
      (state === 'Signal' ? 'text-emerald-400' : state === 'Off' ? 'text-slate-400' : state === 'Lost' ? 'text-red-400' : 'text-amber-400')}>
    <Icon size={15}/><span className={compact ? 'w-[62px]' : 'w-[72px]'}>
      <span className="block leading-4">{state === 'Signal' ? name : state}</span>
      <span className="flex h-1 gap-0.5">{Array.from({length:7}, (_,i) =>
        <span key={i} className={'flex-1 rounded-sm ' + (state === 'Signal' && i < level ? 'bg-current' : 'bg-slate-500/40')}/>)}</span>
    </span>
  </button>;
}
