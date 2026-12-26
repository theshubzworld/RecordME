import React, { useEffect, useRef, useState } from 'react';

// Test audio stays in memory. Never monitor the live mic through the output device.
export function InputTest({mic, desktop}: {mic?: MediaStreamTrack; desktop?: MediaStreamTrack}) {
  const [state, setState] = useState<'ready'|'testing'|'play'|'playing'|'failed'>('ready');
  const cleanup = useRef<() => void>(() => {});
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    setState('ready');
    return () => cleanup.current();
  }, [mic, desktop]);

  function test() {
    cleanup.current();
    const streams = [mic, desktop].filter((t): t is MediaStreamTrack => !!t && t.readyState === 'live' && t.enabled);
    if (!streams.length) { setState('failed'); return; }
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    for (const t of streams) ctx.createMediaStreamSource(new MediaStream([t])).connect(dest);
    const recorder = new MediaRecorder(dest.stream, {mimeType:'audio/webm;codecs=opus'});
    const chunks: Blob[] = [];
    let url = '';
    let disposed = false;
    const timer = setTimeout(() => {
      if (recorder.state === 'recording') {
        recorder.requestData();
        recorder.stop();
      }
    }, 5000);
    cleanup.current = () => {
      disposed = true;
      clearTimeout(timer);
      if (recorder.state === 'recording') { recorder.requestData(); recorder.stop(); }
      if (ctx.state !== 'closed') void ctx.close();
      if (url) URL.revokeObjectURL(url);
      player.current?.pause();
      player.current = null;
    };
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = () => { if (!disposed) setState('failed'); };
    recorder.onstop = () => {
      if (disposed) return;
      void ctx.close();
      if (!chunks.length) { setState('failed'); return; }
      url = URL.createObjectURL(new Blob(chunks, {type:'audio/webm'}));
      player.current = new Audio(url);
      player.current.onended = () => { if (!disposed) setState('ready'); };
      setState('play');
    };
    recorder.start();
    void ctx.resume();
    setState('testing');
  }

  return <button className="rounded-lg bg-ambercore-500/15 px-2 py-2 text-xs font-bold text-ambercore-300 disabled:opacity-60"
    title="Check the enabled inputs with a five-second local sample"
    disabled={(!mic && !desktop) || state === 'testing' || state === 'playing'}
    onClick={() => {
      if (state === 'play' && player.current) {
        setState('playing');
        player.current.play().catch(()=>setState('failed'));
      } else {
        try { test(); } catch { cleanup.current(); setState('failed'); }
      }
    }}>
    {{ready:'Test 5s',testing:'Testing…',play:'Play test',playing:'Playing…',failed:'Retry test'}[state]}
  </button>;
}
