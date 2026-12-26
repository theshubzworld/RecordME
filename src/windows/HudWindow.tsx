import React, { useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  Camera,
  CameraOff,
  Crop,
  Eye,
  EyeOff,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  ScrollText,
  Square,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { InputTest } from '../components/InputTest';
import { TrackMeter } from '../components/TrackMeter';
import type { RecordingPhase, CaptureSource, RegionRect } from '../../shared/types';

type CaptureMode = 'screen' | 'window' | 'region';

export const HudWindow: React.FC = () => {
  const [mode, setMode] = useState<CaptureMode>('screen');
  const [selectedSource, setSelectedSource] = useState<CaptureSource | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<RegionRect | null>(null);

  const [micEnabled, setMicEnabled] = useState(localStorage.getItem('recordme.micEnabled') !== 'false');
  const [systemAudio, setSystemAudio] = useState(localStorage.getItem('recordme.desktopEnabled') !== 'false');
  const [testDesktop, setTestDesktop] = useState<MediaStreamTrack>();
  useEffect(() => {
    localStorage.setItem('recordme.micEnabled', String(micEnabled));
    localStorage.setItem('recordme.desktopEnabled', String(systemAudio));
  }, [micEnabled, systemAudio]);
  const [webcamEnabled, setWebcamEnabled] = useState(false);
  const [countdownSec, setCountdownSec] = useState<0 | 3 | 5>(3);
  const [hideFromCapture, setHideFromCapture] = useState(true);

  const [elapsedMs, setElapsedMs] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const usingNativeRef = useRef(false);
  const screenRecorderRef = useRef<MediaRecorder | null>(null);
  const sysAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const micRecorderRef = useRef<MediaRecorder | null>(null);
  const webcamRecorderRef = useRef<MediaRecorder | null>(null);
  const activeStreamsRef = useRef<MediaStream[]>([]);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const regionCropRafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef(0);
  const pausedTotalRef = useRef(0);
  const pauseStartRef = useRef(0);
  const captureSizeRef = useRef({ width: 1920, height: 1080 });
  const audioOffsetMsRef = useRef(0);
  const stopRecordingRef = useRef<() => void>(() => {});
  const startRecordingRef = useRef<(opts?: { instant?: boolean; region?: RegionRect }) => void>(() => {});

  const [phase, setPhase] = useState<RecordingPhase>('idle');
  const phaseRef = useRef<RecordingPhase>('idle');
  const [compact, setCompact] = useState(false);
  const [target, setTarget] = useState('');
  const [checking, setChecking] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId,setMicId] = useState(localStorage.getItem('recordme.mic') || '');
  const [camId,setCamId] = useState(localStorage.getItem('recordme.cam') || '');
  const [testStream,setTestStream] = useState<MediaStream>();
  const [switching,setSwitching] = useState(false);
  const [recovery,setRecovery] = useState('');
  const [cameraLost,setCameraLost] = useState(false);
  const changing = useRef(false);
  const stopRequested = useRef(false);
  const cancelled = useRef(false);
  const warnings = useRef<string[]>([]);
  const writes = useRef(Promise.resolve());
  const writeError = useRef('');
  const pendingBytes = useRef(0);
  const folder = useRef('');
  const lastScreenWrite = useRef(0);
  const systemTrack = useRef<MediaStreamTrack | undefined>(undefined);
  const healthTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const isRecording = phase === 'recording' || phase === 'paused';
  const isPaused = phase === 'paused';
  const busy = phase !== 'idle' && phase !== 'error';
  const preparing = phase === 'preparing' || phase === 'countdown' || phase === 'starting';
  const phaseLabel = phase === 'preparing' ? 'Checking inputs' : phase === 'saving' ? 'Saving recording' :
    phase === 'countdown' ? 'Counting down' : 'Starting video';

  function transition(next: RecordingPhase) {
    phaseRef.current = next;
    setPhase(next);
    window.recodme.recordingPhase(next);
  }

  function warning(message: string) {
    if (!warnings.current.includes(message)) warnings.current.push(message);
    setStatusMsg(warnings.current.join(' • '));
  }

  function failLive(message: string) {
    warning(message);
    if (phaseRef.current === 'recording' || phaseRef.current === 'paused') stopRecordingRef.current();
  }

  function attachRecorder(rec: MediaRecorder, track: 'mic' | 'webcam' | 'system' | 'screen') {
    rec.ondataavailable = ({data}) => {
      if (!data.size || writeError.current) return;
      if (track === 'screen') lastScreenWrite.current = Date.now();
      pendingBytes.current += data.size;
      writes.current = writes.current.then(async () => {
        if (!writeError.current) await window.recodme.writeTrack(track, new Uint8Array(await data.arrayBuffer()));
      }).catch(err => {
        writeError.current = String(err);
        failLive('Storage write failed. Stopping to protect your files.');
      }).finally(() => { pendingBytes.current -= data.size; });
      if (pendingBytes.current > 64 * 1024 * 1024) failLive('Disk cannot keep up. Saving the recording.');
    };
    rec.onerror = () => failLive(track + ' recorder failed');
    rec.onstop = () => {
      if (phaseRef.current === 'recording' && !changing.current) {
        if (track === 'screen') failLive('Video stopped unexpectedly');
        else warning(track + ' stopped unexpectedly');
      }
    };
  }

  function watchTrack(track: MediaStreamTrack, label: string) {
    track.onended = () => {
      if (label === 'Camera') setCameraLost(true);
      if (label === 'Video') failLive('Video source closed');
      else warning(label + ' disconnected at ' + fmtTime(Date.now() - startTimeRef.current - pausedTotalRef.current));
    };
    track.onmute = () => warning(label + ' interrupted');
    track.onunmute = () => warning(label + ' restored');
  }

  useEffect(() => {
    if (!checking || busy) return;
    let active = true;
    let preview: MediaStream | undefined;
    const update = () => navigator.mediaDevices.enumerateDevices().then(list => {
      if (active) setDevices(list);
    }).catch(() => {});
    update();
    navigator.mediaDevices.addEventListener('devicechange', update);
    if (micEnabled || webcamEnabled) {
      navigator.mediaDevices.getUserMedia({
        audio: micEnabled && (micId ? { deviceId: { exact: micId } } : true),
        video: webcamEnabled && { ...camId && {deviceId:{exact:camId}},width:320,height:180 },
      }).then(stream => {
        if (!active) { stream.getTracks().forEach(t => t.stop()); return; }
        preview = stream;
        setTestStream(stream);
        update();
      }).catch(() => { if (active) setStatusMsg('Input unavailable. Select another device or check permissions.'); });
    }
    return () => {
      active = false;
      navigator.mediaDevices.removeEventListener('devicechange', update);
      preview?.getTracks().forEach(t => t.stop());
      setTestStream(undefined);
    };
  }, [checking,busy,micId,camId,micEnabled,webcamEnabled]);

  useEffect(() => {

    const unsubRegion = window.recodme.onRegionSelected((region) => {
      if (region) {
        setSelectedRegion(region);
        setMode('region');
      }
    });

    const unsubSource = window.recodme.onSourceSelected((src) => {
      if (src) {
        setSelectedSource(src);
        setMode(src.type === 'window' ? 'window' : 'screen');
      }
    });

    const unsubTrayStop = window.recodme.onStopRecordingRequest(() => {
      stopRecordingRef.current();
    });

    const unsubInstantStart = window.recodme.onInstantStartRecordingRequest((payload) => {
      startRecordingRef.current({ instant: true, region: payload?.region });
    });


    const onHidden = () => { if (document.hidden) setChecking(false); };
    document.addEventListener('visibilitychange',onHidden);
    const offAction = window.recodme.onRecordingAction(action => {
      if (action === 'hide') setChecking(false);
      if (action === 'toggle') setCompact(v=>!v);
      if (action === 'reveal') setCompact(false);
      if (action === 'cancel') cancelStart();
    });
    window.recodme.hudReady();
    const escape = (e:KeyboardEvent) => {
      if (e.key === 'Escape' && ['countdown','starting','preparing'].includes(phaseRef.current)) cancelStart();
    };
    window.addEventListener('keydown',escape);
    return () => {
      window.removeEventListener('keydown',escape);
      offAction();
      document.removeEventListener('visibilitychange',onHidden);
      unsubRegion();
      unsubSource();
      unsubTrayStop();
      unsubInstantStart();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleCaptureProtection() {
    const next = !hideFromCapture;
    setHideFromCapture(next);
    await window.recodme.hudSetContentProtection(next);
  }

  async function acquireDesktopStream(
    desktopSourceId: string,
    targetPhysSize?: { width: number; height: number }
  ): Promise<MediaStream> {
    const videoConstraint = {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: desktopSourceId,
        maxFrameRate: 60,
        maxWidth: targetPhysSize?.width || 3840,
        maxHeight: targetPhysSize?.height || 2160,
      },
    } as unknown as MediaTrackConstraints;

    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: videoConstraint,
    });
  }

  async function loopback(sourceId: string) {
    const acquire = (size:number) => navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId,
        maxWidth:size,maxHeight:size,maxFrameRate:1 } } as unknown as MediaTrackConstraints,
    });
    const stream = await acquire(16).catch(async()=>{
      await new Promise(resolve=>setTimeout(resolve,180));
      return acquire(64);
    });
    // Keep this dummy video track alive for WASAPI until the recorder has flushed.
    stream.getVideoTracks().forEach(t=>{ t.enabled = false; });
    return stream;
  }

  useEffect(()=>{
    if (!checking || busy || !systemAudio) return;
    let active = true;
    let preview: MediaStream | undefined;
    (async()=>{
      const source = (await window.recodme.getSources()).find(s=>s.type==='screen');
      if (!active) return;
      if (!source) throw new Error('No screen');
      const stream = await loopback(source.id);
      if (!active) { stream.getTracks().forEach(t=>t.stop()); return; }
      preview = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('No audio');
      setTestDesktop(track);
    })().catch(()=>{if (active) setStatusMsg('Desktop audio unavailable. Check the playback device.');});
    return ()=>{active=false;preview?.getTracks().forEach(t=>t.stop());setTestDesktop(undefined);};
  },[checking,busy,systemAudio]);

  function deviceListHasEnded() {
    return activeStreamsRef.current.some(stream => stream.getTracks().some(t=>t.readyState === 'ended'));
  }

  function cancelStart() {
    cancelled.current = true;
    window.recodme.cancelCountdown();
    setStatusMsg('Cancelling…');
  }

  async function startRecording(opts?: { instant?: boolean; region?: RegionRect }) {
    if (phaseRef.current !== 'idle' && phaseRef.current !== 'error') return;
    if (checking) {
      setStatusMsg('Finish the input test before starting a recording.');
      return;
    }
    cancelled.current = false;
    setChecking(false);
    setRecovery('');
    setStatusMsg('');
    setCompact(Boolean(opts?.instant));
    setCameraLost(false);
    warnings.current = [];
    writes.current = Promise.resolve();
    writeError.current = '';
    folder.current = '';
    systemTrack.current = undefined;
    usingNativeRef.current = false;
    stopRequested.current = false;
    const isInstant = Boolean(opts?.instant);
    const activeRegion = opts?.region ?? selectedRegion;
    const effectiveMode = opts?.region ? 'region' : isInstant ? 'screen' : mode;
    const checkCancel = () => { if (cancelled.current) throw new Error('Cancelled'); };
    transition('preparing');
    try {
      const [displayList,fresh] = await Promise.all([window.recodme.getDisplays(),window.recodme.getSources()]);
      checkCancel();
      const primary = displayList.find(d => d.primary) || displayList[0];
      const chosen = effectiveMode !== 'region' && selectedSource?.type === effectiveMode ? selectedSource : null;
      const displayId = effectiveMode === 'region' ? activeRegion?.displayId :
        chosen?.displayId ? Number(chosen.displayId) : primary?.id;
      const activeDisp = displayList.find(d => d.id === displayId) || (effectiveMode === 'window' ? primary : undefined);
      if (!activeDisp) throw new Error('Display unavailable. Choose a display again.');
      const findScreenSource = (list: CaptureSource[], dispId: number) =>
        list.find(s => s.type === 'screen' && s.displayId === String(dispId)) ||
        (displayList.length === 1 && list.filter(s => s.type === 'screen').length === 1
          ? list.find(s => s.type === 'screen')
          : undefined);
      const targetSource = chosen ? fresh.find(s => s.id === chosen.id && s.type === chosen.type) :
        findScreenSource(fresh, activeDisp.id);
      if (!targetSource || (effectiveMode === 'screen' && targetSource.displayId && targetSource.displayId !== String(activeDisp.id)) || (effectiveMode === 'window' && (!chosen || chosen.name !== targetSource.name))) {
        throw new Error('Source changed. Select the window or display again.');
      }
      if (effectiveMode === 'region') {
        if (!activeRegion || (activeRegion.viewportWidth && Math.abs(activeRegion.viewportWidth - activeDisp.bounds.width) > 2) ||
            (activeRegion.viewportHeight && Math.abs(activeRegion.viewportHeight - activeDisp.bounds.height) > 2)) {
          throw new Error('Display size changed. Select an area again.');
        }
        setSelectedRegion(activeRegion);
      } else setSelectedSource(targetSource);
      setMode(effectiveMode);
      setTarget(effectiveMode === 'region' ? 'Area ' + activeRegion?.width + '×' + activeRegion?.height : targetSource.name);
      const targetPhysSize = activeDisp
        ? {
            width: Math.round(activeDisp.bounds.width * (activeDisp.scaleFactor || 1)),
            height: Math.round(activeDisp.bounds.height * (activeDisp.scaleFactor || 1)),
          }
        : undefined;

      let telemetryBounds = activeDisp?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
      let desktopSourceId = targetSource?.id || '';

      if (effectiveMode === 'region' && activeRegion) {

        const screenSrc = findScreenSource(fresh, activeDisp.id);
        if (!screenSrc) throw new Error('Unable to find display for selected region');
        desktopSourceId = screenSrc.id;
        telemetryBounds = {
          x: (activeDisp?.bounds.x || 0) + activeRegion.x,
          y: (activeDisp?.bounds.y || 0) + activeRegion.y,
          width: activeRegion.width,
          height: activeRegion.height,
        };
      } else if (targetSource?.bounds) {
        telemetryBounds = targetSource.bounds;
      }

      const scale = activeDisp?.scaleFactor || 1;
      const physDisplayX = Math.round((activeDisp?.bounds.x || 0) * scale);
      const physDisplayY = Math.round((activeDisp?.bounds.y || 0) * scale);
      const physDisplayW = Math.round((activeDisp?.bounds.width || 1920) * scale);
      const physDisplayH = Math.round((activeDisp?.bounds.height || 1080) * scale);

      // 1. Try Native Cursor-Free Windows Recorder first (FFmpeg gdigrab -draw_mouse 0 -> ZERO duplicate mouse arrows!)
      let nativeStarted = false;
      let recW = physDisplayW;
      let recH = physDisplayH;

      let nativeOpts: {
        mode: 'screen' | 'region' | 'window';
        offsetX?: number;
        offsetY?: number;
        width?: number;
        height?: number;
        windowTitle?: string;
        fps?: number;
      };

      if (effectiveMode === 'region' && activeRegion) {
        const logicalW = Math.max(1, activeRegion.viewportWidth || activeDisp?.bounds.width || physDisplayW);
        const logicalH = Math.max(1, activeRegion.viewportHeight || activeDisp?.bounds.height || physDisplayH);
        const normX = Math.max(0, Math.min(1, activeRegion.x / logicalW));
        const normY = Math.max(0, Math.min(1, activeRegion.y / logicalH));
        const normW = Math.max(0.02, Math.min(1 - normX, activeRegion.width / logicalW));
        const normH = Math.max(0.02, Math.min(1 - normY, activeRegion.height / logicalH));
        const rawPxW = Math.max(64, Math.min(physDisplayW, Math.round(normW * physDisplayW)));
        const rawPxH = Math.max(64, Math.min(physDisplayH, Math.round(normH * physDisplayH)));
        recW = Math.max(64, rawPxW - (rawPxW % 2));
        recH = Math.max(64, rawPxH - (rawPxH % 2));
        const pxX = Math.max(
          physDisplayX,
          Math.min(physDisplayX + physDisplayW - recW, physDisplayX + Math.round(normX * physDisplayW))
        );
        const pxY = Math.max(
          physDisplayY,
          Math.min(physDisplayY + physDisplayH - recH, physDisplayY + Math.round(normY * physDisplayH))
        );
        nativeOpts = { mode: 'region', offsetX: pxX, offsetY: pxY, width: recW, height: recH, fps: 30 };
      } else if (effectiveMode === 'window' && targetSource?.name) {
        nativeOpts = { mode: 'window', windowTitle: targetSource.name, fps: 30 };
      } else {
        recW = physDisplayW - (physDisplayW % 2);
        recH = physDisplayH - (physDisplayH % 2);
        nativeOpts = { mode: 'screen', offsetX: physDisplayX, offsetY: physDisplayY, width: recW, height: recH, fps: 30 };
      }


      const missing:string[] = [];
      audioOffsetMsRef.current = 0;

      // 0. Pre-acquire Microphone, Webcam, and System Audio loopback BEFORE spawning FFmpeg gdigrab!
      // This prevents the 1–2s A/V desync caused by waiting on getUserMedia after video already started.
      if (micEnabled) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(micId ? { deviceId: {exact:micId} } : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          activeStreamsRef.current.push(micStream);
          micTrackRef.current = micStream.getAudioTracks()[0] || null;
          if (!micTrackRef.current) throw new Error('No microphone');
          const micRec = new MediaRecorder(micStream, { mimeType: 'audio/webm;codecs=opus' });
          attachRecorder(micRec,'mic');
          micRecorderRef.current = micRec;
        } catch {
          missing.push('microphone');
        }
      }

      if (webcamEnabled) {
        try {
          const camStream = await navigator.mediaDevices.getUserMedia({
            video: { ...(camId ? {deviceId:{exact:camId}} : {}), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
            audio: false,
          });
          activeStreamsRef.current.push(camStream);
          const camRec = new MediaRecorder(camStream, {
            mimeType: 'video/webm;codecs=vp9',
            videoBitsPerSecond: 4_000_000,
          });
          attachRecorder(camRec,'webcam');
          webcamRecorderRef.current = camRec;
        } catch {
          missing.push('camera');
        }
      }

      if (systemAudio) {
        const stream = await loopback(desktopSourceId).catch(()=>null);
        if (stream) {
          activeStreamsRef.current.push(stream);
          systemTrack.current = stream.getAudioTracks()[0];
          if (systemTrack.current) {
            const sysRec = new MediaRecorder(new MediaStream([systemTrack.current]), { mimeType:'audio/webm;codecs=opus' });
            attachRecorder(sysRec,'system');
            sysAudioRecorderRef.current = sysRec;
          }
        }
      }
      if (systemAudio && !systemTrack.current) missing.push('desktop audio');
      checkCancel();
      if (missing.length) throw new Error('Unavailable: ' + missing.join(', ') + '. Retry or switch off the missing inputs.');
      if (deviceListHasEnded()) throw new Error('Input disconnected. Check Inputs and retry.');
      if (!isInstant && countdownSec > 0) {
        transition('countdown');
        if (!(await window.recodme.runCountdown(countdownSec,activeDisp.id))) cancelled.current = true;
      }
      checkCancel();
      transition('starting');
      const [sources, currentDisplays] = await Promise.all([window.recodme.getSources(),window.recodme.getDisplays()]);
      const current = currentDisplays.find(d=>d.id===activeDisp.id);
      if (!current || current.scaleFactor !== activeDisp.scaleFactor ||
          ['x','y','width','height'].some(k=>current.bounds[k as keyof typeof current.bounds] !== activeDisp.bounds[k as keyof typeof activeDisp.bounds]))
        throw new Error('Display configuration changed. Select the source again.');
      if (deviceListHasEnded()) throw new Error('Input disconnected. Check Inputs and retry.');
      const verified = sources.find(s=>s.id===desktopSourceId && s.type===targetSource.type);
      if (!verified || verified.displayId !== targetSource.displayId || (effectiveMode==='window' && verified.name !== targetSource.name)) throw new Error('Source changed. Select again.');
      folder.current = await window.recodme.beginTake();
      checkCancel();
      const nativeRes = effectiveMode === 'window' && sources.filter(s=>s.name===targetSource.name).length > 1
        ? {ok:false,startedAtMs:undefined}
        : await window.recodme.nativeRecStart(nativeOpts);
      nativeStarted = nativeRes.ok;
      usingNativeRef.current = nativeStarted;

      if (nativeStarted) {
        if (effectiveMode === 'region' && activeRegion) {
          window.recodme.setRegionRecordingBorder(activeRegion);
        }
      } else {

        // Reuse the prepared loopback and keep the hardware dummy track alive in fallback.
        const rawScreenStream = await acquireDesktopStream(desktopSourceId, effectiveMode === 'window' ? undefined : targetPhysSize);
        activeStreamsRef.current.push(rawScreenStream);

        let recordStream: MediaStream = rawScreenStream;
        const videoTrack = rawScreenStream.getVideoTracks()[0];
        watchTrack(videoTrack,'Video');
        const vSettings = videoTrack.getSettings();
        recW = vSettings.width || targetPhysSize?.width || 1920;
        recH = vSettings.height || targetPhysSize?.height || 1080;

        if (effectiveMode === 'region' && activeRegion) {
          const srcVideo = document.createElement('video');
          srcVideo.srcObject = rawScreenStream;
          srcVideo.muted = true;
          srcVideo.playsInline = true;

          await new Promise<void>((resolve,reject) => {
            const timer = setTimeout(()=>reject(new Error('Video source timed out')),5000);
            srcVideo.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
            srcVideo.play().catch(reject);
          });
          await srcVideo.play().catch(() => {});

          const actualW = srcVideo.videoWidth || recW;
          const actualH = srcVideo.videoHeight || recH;
          const logicalW = Math.max(1, activeRegion.viewportWidth || activeDisp?.bounds.width || actualW);
          const logicalH = Math.max(1, activeRegion.viewportHeight || activeDisp?.bounds.height || actualH);

          const normX = Math.max(0, Math.min(1, activeRegion.x / logicalW));
          const normY = Math.max(0, Math.min(1, activeRegion.y / logicalH));
          const normW = Math.max(0.02, Math.min(1 - normX, activeRegion.width / logicalW));
          const normH = Math.max(0.02, Math.min(1 - normY, activeRegion.height / logicalH));

          const cropX = Math.round(normX * actualW);
          const cropY = Math.round(normY * actualH);
          const rawCropW = Math.max(64, Math.min(actualW - cropX, Math.round(normW * actualW)));
          const rawCropH = Math.max(64, Math.min(actualH - cropY, Math.round(normH * actualH)));
          recW = rawCropW - (rawCropW % 2);
          recH = rawCropH - (rawCropH % 2);

          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = recW;
          cropCanvas.height = recH;
          const cropCtx = cropCanvas.getContext('2d', { alpha: false })!;

          const pump = () => {
            if (srcVideo.readyState >= 2) {
              cropCtx.drawImage(srcVideo, cropX, cropY, recW, recH, 0, 0, recW, recH);
            }
            regionCropRafRef.current = requestAnimationFrame(pump);
          };
          pump();

          const croppedStream = cropCanvas.captureStream(60);
          activeStreamsRef.current.push(croppedStream);
          recordStream = croppedStream;
          window.recodme.setRegionRecordingBorder(activeRegion);
        }

        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
          ? 'video/webm;codecs=vp9,opus'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
            ? 'video/webm;codecs=vp8,opus'
            : 'video/webm';

        if (systemTrack.current) {
          recordStream.addTrack(systemTrack.current);
          sysAudioRecorderRef.current = null; // the fallback WebM contains the prepared loopback
        }
        const screenRec = new MediaRecorder(recordStream, {
          mimeType: mime,
          videoBitsPerSecond: 14_000_000,
        });
        attachRecorder(screenRec,'screen');
        screenRecorderRef.current = screenRec;
      }

      const deviceTracks = [micTrackRef.current, systemTrack.current, webcamRecorderRef.current?.stream.getVideoTracks()[0]];
      if (deviceTracks.some(t => t && t.readyState !== 'live')) throw new Error('A device disconnected before recording started.');
      if (micTrackRef.current) watchTrack(micTrackRef.current, 'Microphone');
      if (systemTrack.current) watchTrack(systemTrack.current, 'System audio');
      if (deviceTracks[2]) watchTrack(deviceTracks[2], 'Camera');
      captureSizeRef.current = { width: recW, height: recH };
      const audioStartEpoch = Date.now();
      if (nativeStarted && nativeRes.startedAtMs) {
        audioOffsetMsRef.current = Math.max(0, Math.min(2500, audioStartEpoch - nativeRes.startedAtMs));
      }
      lastScreenWrite.current = 0;
      for (const rec of recorders()) rec.start(250);
      startTimeRef.current = nativeRes.startedAtMs || audioStartEpoch;
      pausedTotalRef.current = 0;
      pauseStartRef.current = 0;
      setElapsedMs(0);
      await window.recodme.startTelemetry(telemetryBounds);
      checkCancel();
      // Record audio at the frame-one epoch. Only advertise REC once encoding advances.
      if (nativeStarted && !(await window.recodme.confirmFrames())) throw new Error('No video frames confirmed. Check recovery files.');
      if (!nativeStarted) {
        for (let i=0; i<50 && !lastScreenWrite.current; i++) {
          checkCancel();
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        if (!lastScreenWrite.current) throw new Error('Desktop video did not start.');
      }
      checkCancel();
      if (writeError.current) throw new Error(writeError.current);
      if (recorders().some(rec => rec.state === 'inactive')) throw new Error('Recorder did not start.');
      transition('recording');
      timerRef.current = setInterval(() => {
        if (!pauseStartRef.current) setElapsedMs(Date.now() - startTimeRef.current - pausedTotalRef.current);
      }, 150);
      if (!nativeStarted) {
        healthTimer.current = setInterval(()=>{
          if (phaseRef.current === 'recording' && !changing.current && Date.now()-lastScreenWrite.current > 7000)
            failLive('Screen recording stopped producing video');
        },1000);
      } else {
        healthTimer.current = setInterval(async () => {
          if (phaseRef.current !== 'recording' || changing.current) return;
          const fault = await window.recodme.recorderHealth().catch(() => 'Lost connection to recorder');
          if (fault && phaseRef.current === 'recording') failLive(fault);
        }, 1000);
      }
    } catch (err) {
      console.error(err);
      const hadFolder = folder.current;
      await window.recodme.sealVideo().catch(() => {});
      await window.recodme.stopTelemetry().catch(() => {});
      await Promise.allSettled(recorders().map(flush));
      cleanupStreams();
      await writes.current;
      await window.recodme.abandonTake().catch(() => {});
      if (cancelled.current) {
        setStatusMsg('');
        transition('idle');
      } else {
        if (hadFolder) setRecovery(hadFolder);
        setStatusMsg(err instanceof Error ? err.message : 'Recording failed. Retry.');
        transition('error');
      }
    }
  }

  function recorders() {
    return [screenRecorderRef, sysAudioRecorderRef, micRecorderRef, webcamRecorderRef]
      .map(r => r.current).filter((r): r is MediaRecorder => Boolean(r));
  }

  async function togglePause() {
    if (!isRecording || changing.current || phaseRef.current === 'saving') return;
    changing.current = true;
    setSwitching(true);
    const live = recorders().filter(rec => rec.state !== 'inactive');
    try {
      if (isPaused) {
        if (usingNativeRef.current && !(await window.recodme.nativeRecResume())) {
          warning('Resume failed. Retry or stop to save.');
          return;
        }
        lastScreenWrite.current = Date.now();
        for (const rec of live) rec.resume();
        pausedTotalRef.current += Date.now() - pauseStartRef.current;
        pauseStartRef.current = 0;
        await window.recodme.resumeTelemetry();
        if (usingNativeRef.current && !(await window.recodme.confirmFrames())) throw new Error('Resume failed');
        transition('recording');
      } else {
        pauseStartRef.current = Date.now();
        for (const rec of live) rec.pause();
        const telemetry = window.recodme.pauseTelemetry();
        if (usingNativeRef.current && !(await window.recodme.nativeRecPause())) {
          for (const rec of live) rec.resume();
          pauseStartRef.current = 0;
          await window.recodme.resumeTelemetry();
          warning('Pause failed. Recording is still active.');
          return;
        }
        await telemetry;
        transition('paused');
      }
    } catch {
      warning('Pause state uncertain. Saving the take.');
      stopRequested.current = true;
    } finally {
      changing.current = false;
      setSwitching(false);
      if (stopRequested.current) stopRecordingRef.current();
    }
  }

  function cleanupStreams() {
    if (regionCropRafRef.current) cancelAnimationFrame(regionCropRafRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    if (healthTimer.current) clearInterval(healthTimer.current);
    for (const stream of activeStreamsRef.current) stream.getTracks().forEach(t => t.stop());
    activeStreamsRef.current = [];
    micTrackRef.current = null;
    systemTrack.current = undefined;
    screenRecorderRef.current = sysAudioRecorderRef.current = micRecorderRef.current = webcamRecorderRef.current = null;
  }

  function flush(rec: MediaRecorder) {
    return new Promise<void>((resolve) => {
      if (rec.state === 'inactive') return resolve();
      const timeout = setTimeout(() => { warning('Track flush timed out'); resolve(); }, 5000);
      rec.onstop = () => { clearTimeout(timeout); resolve(); };
      try { rec.requestData(); } catch { /* stop still emits final data */ }
      rec.stop();
    });
  }

  async function stopRecording() {
    if (!['recording','paused'].includes(phaseRef.current)) return;
    if (changing.current) { stopRequested.current = true; return; }
    transition('saving');
    setStatusMsg('Finalizing video and checking audio…');
    const seal = window.recodme.sealVideo();
    const telemetry = window.recodme.stopTelemetry();
    try {
      const [events, , results] = await Promise.all([telemetry, seal, Promise.allSettled(recorders().map(flush))]);
      if (results.some(r => r.status === 'rejected')) warning('A track did not finish cleanly');
      cleanupStreams();
      await writes.current;
      if (writeError.current) throw new Error(writeError.current);
      const save = usingNativeRef.current ? window.recodme.nativeRecStopToProject : window.recodme.createRecordingProject;
      const project = await save({
        ...captureSizeRef.current, telemetry: events, durationMs: Math.max(500, events.durationMs || elapsedMs),
        audioOffsetMs: audioOffsetMsRef.current, warnings: warnings.current,
        requested: {mic: micEnabled, system: systemAudio, webcam: webcamEnabled},
      });
      const issues = project.media.captureWarnings || [];
      setStatusMsg(issues.join(' • '));
      if (issues.length) setRecovery(project.folderPath);
      transition('idle');
      await window.recodme.openEditor(project.folderPath);
      if (!issues.length) window.recodme.hudClose();
    } catch (err) {
      cleanupStreams();
      await writes.current;
      await window.recodme.abandonTake().catch(() => {});
      setRecovery(folder.current);
      setStatusMsg('Check recovery files • ' + (err instanceof Error ? err.message : 'Save failed'));
      transition('error');
    }
  }
  stopRecordingRef.current = stopRecording;
  startRecordingRef.current = startRecording;

  async function takeScreenshot() {
    if (busy) return;
    setStatusMsg('');
    try {
      if (mode === 'region') {
        // Always launch ShareX-instant freeze-frame drag-and-release snip overlay!
        await window.recodme.captureAreaScreenshot();
        return;
      }
      if (mode === 'window') {
        await window.recodme.captureScreenshot({
          mode: 'window',
          sourceId: selectedSource?.type === 'window' ? selectedSource.id : undefined,
          hideCursor: true,
        });
        return;
      }
      const dispId = selectedSource?.displayId ? Number(selectedSource.displayId) : undefined;
      await window.recodme.captureScreenScreenshot(Number.isFinite(dispId) ? dispId : undefined);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Screenshot failed');
    }
  }

  const fmtTime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  const icon = (active: boolean) => 'flex shrink-0 items-center justify-center gap-1 rounded-xl p-2 text-xs font-semibold transition ' +
    (active ? 'bg-ambercore-500/15 text-ambercore-300 ring-1 ring-ambercore-500/40' : 'text-slate-400 hover:bg-white/10 hover:text-white');
  const red = 'inline-flex items-center justify-center gap-1.5 bg-signal-red hover:bg-red-500 rounded-xl text-white font-bold text-xs px-3 py-2';
  const devicePicker = (mic: boolean) => {
    const list = devices.filter(d => d.kind === (mic ? 'audioinput' : 'videoinput') && d.deviceId);
    const value = mic ? micId : camId;
    return <select aria-label={mic ? 'Microphone device' : 'Camera device'} value={value}
      className="bg-obsidian-800 text-slate-100 text-xs w-36 max-[925px]:w-[84px] rounded-lg px-1 py-2"
      onChange={e => {
        const id = e.target.value;
        localStorage.setItem(mic ? 'recordme.mic' : 'recordme.cam',id);
        (mic ? setMicId : setCamId)(id);
      }}>
      <option value="">Default {mic ? 'mic' : 'camera'}</option>
      {value && !list.some(d=>d.deviceId===value) && <option value={value}>Unavailable</option>}
      {list.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label || 'Device ' + (i+1)}</option>)}
    </select>;
  };

  return <div className="w-full h-full flex flex-col justify-end items-center px-6 pb-5 pt-2 select-none">
    {(statusMsg || (isRecording && !compact)) && <div role="status" title={statusMsg || target}
      className="mb-1.5 flex gap-2 items-center max-w-full bg-obsidian-900/95 border border-white/15 text-xs px-3 py-1 rounded-xl shadow-lg">
      <span className={statusMsg ? 'truncate text-amber-400' : 'truncate text-slate-200'}>{statusMsg || target + (hideFromCapture ? '  •  Controls hidden from video' : '  •  Controls visible in video')}</span>
      {recovery && <button className="text-ambercore-300 shrink-0 underline" onClick={()=>window.recodme.revealInExplorer(recovery)}>Show files</button>}
    </div>}
    <div data-hud-dock className="studio-glass flex items-center gap-2 max-[925px]:gap-1 px-3 py-2 rounded-[22px] ring-1 ring-white/15 shadow-studio whitespace-nowrap shrink-0">
      <div title="Drag recording controls" className="app-drag flex items-center cursor-grab pr-1">
        <GripVertical size={15} className="text-slate-500"/><BrandMark size={26}/>
      </div>
      {preparing || phase === 'saving' ? <>
        <span className="px-3 text-sm font-semibold text-slate-100" role="status">{phaseLabel}</span>
        {preparing && <button className={icon(false)} onClick={cancelStart}>Cancel</button>}
      </> : isRecording ? <>
        <button className={'flex gap-2 items-center px-2 py-1.5 rounded-xl text-xs font-bold ' + (isPaused ? 'bg-amber-500/15 text-amber-400' : 'bg-red-500/15 text-red-400')}
          onClick={()=>setCompact(v=>!v)} title={compact?'Expand controls':'Collapse controls'}>
          <span className={'w-2 h-2 bg-current rounded-full ' + (isPaused?'':'animate-pulse')}/>
          {isPaused?'PAUSED':'REC'} <span className="font-mono text-white">{fmtTime(elapsedMs)}</span>
        </button>
        <TrackMeter name="Mic" paused={isPaused} compact={compact} track={micTrackRef.current || undefined}/>
        <TrackMeter name="System" paused={isPaused} compact={compact} track={systemTrack.current}/>
        {webcamEnabled && (cameraLost ? <CameraOff size={16} className="text-red-400"/> : <Camera size={16} className="text-emerald-400"/>)}
        {!compact && <button className={icon(false)} onClick={()=>window.recodme.toggleTeleprompter()} title="Teleprompter"><ScrollText size={16}/></button>}
        <button disabled={switching} className={icon(true)} onClick={togglePause} title={isPaused?'Resume Recording':'Pause Recording'}>
          {isPaused?<Play size={16}/>:<Pause size={16}/>}
        </button>
        <button className={red} onClick={stopRecording}><Square size={13} fill="currentColor"/> Stop</button>
      </> : checking ? <>
        <button className={icon(micEnabled)} onClick={()=>setMicEnabled(v=>!v)} title="Toggle test microphone">{micEnabled?<Mic size={16}/>:<MicOff size={16}/>}</button>
        {devicePicker(true)}
        <TrackMeter key={testStream?.id} name="Mic" paused={false} track={testStream?.getAudioTracks()[0]}/>
        <TrackMeter name="System" paused={false} track={testDesktop}/>
        <InputTest mic={testStream?.getAudioTracks()[0]} desktop={testDesktop}/>
        <button className={icon(webcamEnabled)} onClick={()=>setWebcamEnabled(v=>!v)} title="Toggle test camera">{webcamEnabled?<Camera size={16}/>:<CameraOff size={16}/>}</button>
        {devicePicker(false)}
        {webcamEnabled && testStream && <video className="w-16 max-[925px]:w-10 h-10 rounded-lg" muted autoPlay playsInline ref={v=>{if(v && v.srcObject!==testStream)v.srcObject=testStream;}}/>}
        <button className={icon(true)} onClick={()=>{setChecking(false);setStatusMsg('');}}>Done</button>
      </> : <>
        <div className="flex items-center gap-1 bg-obsidian-950/75 p-1 rounded-2xl border border-white/10">
          {(['screen','window','region'] as const).map((kind,i)=>{
            const Icon = [Monitor,AppWindow,Crop][i];
            const label = mode===kind && kind==='region' && selectedRegion ? selectedRegion.width+'×'+selectedRegion.height :
              mode===kind && selectedSource?.type===kind ? selectedSource.name : ['Screen','Window','Area'][i];
            return <button key={kind} title={'Choose '+['Screen','Window','Area'][i]} aria-pressed={mode===kind}
              className={mode===kind?'flex items-center gap-1 px-2 py-2 bg-ambercore-500 text-white rounded-xl text-xs font-bold':icon(false)}
              onClick={()=>kind==='region'?window.recodme.openRegionSelector():window.recodme.openSourceSelector(kind)}>
              <Icon size={15}/><span className={'truncate max-w-[74px] max-[800px]:max-w-[44px] '+(mode!==kind?'max-[925px]:hidden':'')}>{label}</span>
            </button>;
          })}
        </div>
        <button onClick={()=>setMicEnabled(v=>!v)} className={icon(micEnabled)} title={micEnabled?'Microphone enabled':'Microphone off'} aria-pressed={micEnabled}>{micEnabled?<Mic size={16}/>:<MicOff size={16}/>}</button>
        <button className={icon(systemAudio)} onClick={()=>setSystemAudio(v=>!v)} title={systemAudio?'All desktop audio enabled':'System audio off'} aria-pressed={systemAudio}>{systemAudio?<Volume2 size={16}/>:<VolumeX size={16}/>}</button>
        <button className={icon(webcamEnabled)} onClick={()=>setWebcamEnabled(v=>!v)} title={webcamEnabled?'Camera enabled':'Camera off'} aria-pressed={webcamEnabled}>{webcamEnabled?<Camera size={16}/>:<CameraOff size={16}/>}</button>
        <button className={icon(false)} title="Select devices and test mic or camera" onClick={()=>{setStatusMsg('');setChecking(true);}}>Inputs</button>
        <button onClick={()=>setCountdownSec(v=>v===0?3:v===3?5:0)} className={icon(false)} title="Countdown"><Timer size={15}/>{countdownSec}s</button>
        <button className={icon(false)+' max-[800px]:hidden'} onClick={()=>window.recodme.toggleTeleprompter()} title="Teleprompter"><ScrollText size={16}/></button>
        <button className={icon(hideFromCapture)} title={hideFromCapture?'Bar hidden in recording':'Bar visible in recording'} onClick={toggleCaptureProtection}>{hideFromCapture?<EyeOff size={16}/>:<Eye size={16}/>}</button>
        <button className={red} onClick={()=>startRecording()}><span className="w-2.5 h-2.5 rounded-full bg-white"/>Record</button>
        <button className={icon(false)} onClick={takeScreenshot} title="Take screenshot"><ImageIcon size={16}/><span className="max-[925px]:hidden">Snip</span></button>
        <button className={icon(false)} onClick={()=>window.recodme.openEditor()} title="Open Studio"><FolderOpen size={16}/></button>
        <button className={icon(false)} onClick={()=>window.recodme.hudClose()} title="Hide to tray"><X size={16}/></button>
      </>}
    </div>
  </div>;
};
