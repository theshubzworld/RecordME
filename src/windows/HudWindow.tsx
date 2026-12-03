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
import type { CaptureSource, DisplayInfo, RegionRect } from '../../shared/types';

type CaptureMode = 'screen' | 'window' | 'region';

export const HudWindow: React.FC = () => {
  const [mode, setMode] = useState<CaptureMode>('screen');
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [selectedSource, setSelectedSource] = useState<CaptureSource | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<RegionRect | null>(null);

  const [micEnabled, setMicEnabled] = useState(true);
  const [micLiveMuted, setMicLiveMuted] = useState(false);
  const [systemAudio, setSystemAudio] = useState(true);
  const [webcamEnabled, setWebcamEnabled] = useState(false);
  const [countdownSec, setCountdownSec] = useState<0 | 3 | 5>(3);
  const [hideFromCapture, setHideFromCapture] = useState(true);

  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const usingNativeRef = useRef(false);
  const screenRecorderRef = useRef<MediaRecorder | null>(null);
  const sysAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const micRecorderRef = useRef<MediaRecorder | null>(null);
  const webcamRecorderRef = useRef<MediaRecorder | null>(null);
  const screenChunksRef = useRef<Blob[]>([]);
  const sysAudioChunksRef = useRef<Blob[]>([]);
  const micChunksRef = useRef<Blob[]>([]);
  const webcamChunksRef = useRef<Blob[]>([]);
  const activeStreamsRef = useRef<MediaStream[]>([]);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const regionCropRafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef(0);
  const pausedTotalRef = useRef(0);
  const pauseStartRef = useRef(0);
  const captureSizeRef = useRef({ width: 1920, height: 1080 });
  const startingRecordingRef = useRef(false);
  const stopRecordingRef = useRef<() => void>(() => {});
  const startRecordingRef = useRef<(opts?: { instant?: boolean; region?: RegionRect }) => void>(() => {});

  useEffect(() => {
    window.recodme.getDisplays().then(setDisplays).catch(() => {});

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

    return () => {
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

  function toggleLiveMicMute() {
    if (!isRecording) {
      setMicEnabled((v) => !v);
      return;
    }
    const nextMuted = !micLiveMuted;
    setMicLiveMuted(nextMuted);
    if (micTrackRef.current) {
      micTrackRef.current.enabled = !nextMuted;
    }
  }

  async function acquireDesktopStream(
    desktopSourceId: string,
    withSystemAudio: boolean,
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

    if (withSystemAudio) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints,
          video: videoConstraint,
        });
      } catch {
        setStatusMsg('System audio unavailable — capturing video + mic');
      }
    }

    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: videoConstraint,
    });
  }

  async function startRecording(opts?: { instant?: boolean; region?: RegionRect }) {
    if (isRecording || startingRecordingRef.current) return;
    startingRecordingRef.current = true;
    setStatusMsg('');
    const isInstant = Boolean(opts?.instant);
    const activeRegion = opts?.region ?? selectedRegion;
    if (opts?.region) {
      setSelectedRegion(opts.region);
      setMode('region');
    }

    // Ctrl+Shift+A passes an explicit region; Ctrl+Shift+V (instant without region) always records clean full screen
    const effectiveMode: CaptureMode = opts?.region
      ? 'region'
      : isInstant
        ? 'screen'
        : mode;
    if (effectiveMode === 'region' && !activeRegion) {
      startingRecordingRef.current = false;
      await window.recodme.openRegionSelector();
      return;
    }

    const displayList = displays.length > 0 ? displays : await window.recodme.getDisplays().catch(() => []);
    if (displays.length === 0 && displayList.length > 0) setDisplays(displayList);

    let targetSource = selectedSource;
    if (
      effectiveMode !== 'region' &&
      (!targetSource || (effectiveMode === 'window' && targetSource.type !== 'window'))
    ) {
      const fresh = await window.recodme.getSources();
      targetSource =
        (effectiveMode === 'window'
          ? fresh.find((s) => s.type === 'window')
          : fresh.find((s) => s.type === 'screen')) || fresh[0] || null;
      if (!targetSource) {
        startingRecordingRef.current = false;
        setStatusMsg('No capture source available');
        return;
      }
      setSelectedSource(targetSource);
    }

    // Instant headless recording starts immediately without countdown or popping up any window
    if (!isInstant && countdownSec > 0) {
      const ok = await window.recodme.runCountdown(countdownSec);
      if (!ok) {
        startingRecordingRef.current = false;
        return;
      }
    }

    try {
      const primary = displayList.find((d) => d.primary) || displayList[0];
      const activeDisp =
        effectiveMode === 'region' && activeRegion
          ? displayList.find((d) => d.id === activeRegion.displayId) || primary
          : displayList.find((d) => String(d.id) === targetSource?.displayId) || primary;

      const targetPhysSize = activeDisp
        ? {
            width: Math.round(activeDisp.bounds.width * (activeDisp.scaleFactor || 1)),
            height: Math.round(activeDisp.bounds.height * (activeDisp.scaleFactor || 1)),
          }
        : undefined;

      let telemetryBounds = activeDisp?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
      let desktopSourceId = targetSource?.id || '';

      if (effectiveMode === 'region' && activeRegion) {
        const fresh = await window.recodme.getSources();
        const screenSrc =
          fresh.find((s) => s.type === 'screen' && String(activeDisp?.id) === s.displayId) ||
          fresh.find((s) => s.type === 'screen');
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

      const nativeRes = await window.recodme.nativeRecStart(nativeOpts);
      nativeStarted = nativeRes.ok;
      usingNativeRef.current = nativeStarted;

      sysAudioChunksRef.current = [];
      sysAudioRecorderRef.current = null;
      screenChunksRef.current = [];
      screenRecorderRef.current = null;

      if (nativeStarted) {
        if (effectiveMode === 'region' && activeRegion) {
          window.recodme.setRegionRecordingBorder(activeRegion);
        }
        // Capture system audio loopback in parallel via Chromium audio-only MediaRecorder
        if (systemAudio) {
          try {
            const loopStream = await navigator.mediaDevices.getUserMedia({
              audio: { mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints,
              video: {
                mandatory: {
                  chromeMediaSource: 'desktop',
                  chromeMediaSourceId: desktopSourceId,
                  maxWidth: 320,
                  maxHeight: 180,
                  maxFrameRate: 5,
                },
              } as unknown as MediaTrackConstraints,
            });
            // Drop dummy low-res video track immediately and record only the clean system audio track!
            loopStream.getVideoTracks().forEach((t) => t.stop());
            const audioTracks = loopStream.getAudioTracks();
            if (audioTracks.length > 0) {
              const audioOnly = new MediaStream(audioTracks);
              activeStreamsRef.current.push(audioOnly);
              const sysRec = new MediaRecorder(audioOnly, { mimeType: 'audio/webm;codecs=opus' });
              sysRec.ondataavailable = (ev) => {
                if (ev.data.size > 0) sysAudioChunksRef.current.push(ev.data);
              };
              sysAudioRecorderRef.current = sysRec;
            }
          } catch {
            setStatusMsg('System audio unavailable — capturing cursor-free video + mic');
          }
        }
      } else {
        // Fallback to Chromium desktopCapturer (embedded OS cursor -> auto-disables duplicate vector cursor!)
        const rawScreenStream = await acquireDesktopStream(
          desktopSourceId,
          systemAudio,
          effectiveMode === 'window' ? undefined : targetPhysSize
        );
        activeStreamsRef.current.push(rawScreenStream);

        let recordStream: MediaStream = rawScreenStream;
        const videoTrack = rawScreenStream.getVideoTracks()[0];
        const vSettings = videoTrack.getSettings();
        recW = vSettings.width || targetPhysSize?.width || 1920;
        recH = vSettings.height || targetPhysSize?.height || 1080;

        if (effectiveMode === 'region' && activeRegion) {
          const srcVideo = document.createElement('video');
          srcVideo.srcObject = rawScreenStream;
          srcVideo.muted = true;
          srcVideo.playsInline = true;
          await new Promise<void>((resolve) => {
            srcVideo.onloadedmetadata = () => resolve();
            srcVideo.play().catch(() => {});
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
          rawScreenStream.getAudioTracks().forEach((t) => croppedStream.addTrack(t));
          recordStream = croppedStream;
          window.recodme.setRegionRecordingBorder(activeRegion);
        }

        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
          ? 'video/webm;codecs=vp9,opus'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
            ? 'video/webm;codecs=vp8,opus'
            : 'video/webm';

        const screenRec = new MediaRecorder(recordStream, {
          mimeType: mime,
          videoBitsPerSecond: 14_000_000,
        });
        screenRec.ondataavailable = (ev) => {
          if (ev.data.size > 0) screenChunksRef.current.push(ev.data);
        };
        screenRecorderRef.current = screenRec;
      }

      captureSizeRef.current = { width: recW, height: recH };

      // Separate Microphone track (supports live mute mid-recording!)
      micChunksRef.current = [];
      micRecorderRef.current = null;
      micTrackRef.current = null;
      if (micEnabled) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          activeStreamsRef.current.push(micStream);
          micTrackRef.current = micStream.getAudioTracks()[0] || null;
          setMicLiveMuted(false);
          const micRec = new MediaRecorder(micStream, { mimeType: 'audio/webm;codecs=opus' });
          micRec.ondataavailable = (ev) => {
            if (ev.data.size > 0) micChunksRef.current.push(ev.data);
          };
          micRecorderRef.current = micRec;
        } catch {
          setStatusMsg('Mic unavailable — recording without mic');
        }
      }

      // Separate Webcam track
      webcamChunksRef.current = [];
      webcamRecorderRef.current = null;
      if (webcamEnabled) {
        try {
          const camStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
            audio: false,
          });
          activeStreamsRef.current.push(camStream);
          const camRec = new MediaRecorder(camStream, {
            mimeType: 'video/webm;codecs=vp9',
            videoBitsPerSecond: 4_000_000,
          });
          camRec.ondataavailable = (ev) => {
            if (ev.data.size > 0) webcamChunksRef.current.push(ev.data);
          };
          webcamRecorderRef.current = camRec;
        } catch {
          setStatusMsg('Webcam unavailable');
        }
      }

      await window.recodme.startTelemetry(telemetryBounds);
      screenRecorderRef.current?.start(250);
      sysAudioRecorderRef.current?.start(250);
      micRecorderRef.current?.start(250);
      webcamRecorderRef.current?.start(250);

      startTimeRef.current = Date.now();
      pausedTotalRef.current = 0;
      pauseStartRef.current = 0;
      setElapsedMs(0);
      setIsRecording(true);
      setIsPaused(false);
      window.recodme.setRecordingBadge(true);

      timerRef.current = setInterval(() => {
        if (pauseStartRef.current === 0) {
          setElapsedMs(Date.now() - startTimeRef.current - pausedTotalRef.current);
        }
      }, 150);
    } catch (err) {
      console.error(err);
      setStatusMsg(err instanceof Error ? err.message : 'Failed to start recording');
      cleanupStreams();
    } finally {
      startingRecordingRef.current = false;
    }
  }

  async function togglePause() {
    if (!isRecording) return;
    if (!isPaused) {
      if (usingNativeRef.current) await window.recodme.nativeRecPause();
      else screenRecorderRef.current?.pause();
      sysAudioRecorderRef.current?.pause();
      micRecorderRef.current?.pause();
      webcamRecorderRef.current?.pause();
      window.recodme.pauseTelemetry();
      pauseStartRef.current = Date.now();
      setIsPaused(true);
    } else {
      if (usingNativeRef.current) await window.recodme.nativeRecResume();
      else screenRecorderRef.current?.resume();
      sysAudioRecorderRef.current?.resume();
      micRecorderRef.current?.resume();
      webcamRecorderRef.current?.resume();
      window.recodme.resumeTelemetry();
      if (pauseStartRef.current > 0) {
        pausedTotalRef.current += Date.now() - pauseStartRef.current;
        pauseStartRef.current = 0;
      }
      setIsPaused(false);
    }
  }

  function cleanupStreams() {
    if (regionCropRafRef.current) {
      cancelAnimationFrame(regionCropRafRef.current);
      regionCropRafRef.current = null;
    }
    for (const s of activeStreamsRef.current) {
      s.getTracks().forEach((t) => t.stop());
    }
    activeStreamsRef.current = [];
    micTrackRef.current = null;
  }

  async function stopRecording() {
    if (!usingNativeRef.current && !screenRecorderRef.current) return;
    setStatusMsg('Saving project…');
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const waitRecorder = (rec: MediaRecorder | null) =>
      new Promise<void>((resolve) => {
        if (!rec || rec.state === 'inactive') return resolve();
        rec.onstop = () => resolve();
        rec.stop();
      });

    const telemetry = await window.recodme.stopTelemetry();
    await Promise.all([
      waitRecorder(screenRecorderRef.current),
      waitRecorder(sysAudioRecorderRef.current),
      waitRecorder(micRecorderRef.current),
      waitRecorder(webcamRecorderRef.current),
    ]);

    cleanupStreams();
    setIsRecording(false);
    setIsPaused(false);
    window.recodme.setRecordingBadge(false);

    const sysBlob =
      sysAudioChunksRef.current.length > 0 ? new Blob(sysAudioChunksRef.current, { type: 'audio/webm' }) : null;
    const micBlob = micChunksRef.current.length > 0 ? new Blob(micChunksRef.current, { type: 'audio/webm' }) : null;
    const camBlob = webcamChunksRef.current.length > 0 ? new Blob(webcamChunksRef.current, { type: 'video/webm' }) : null;
    const durationMs = Math.max(500, telemetry.durationMs || elapsedMs || 1000);

    try {
      let project;
      if (usingNativeRef.current) {
        usingNativeRef.current = false;
        project = await window.recodme.nativeRecStopToProject({
          systemAudioBuffer: sysBlob ? await sysBlob.arrayBuffer() : null,
          micBuffer: micBlob ? await micBlob.arrayBuffer() : null,
          webcamBuffer: camBlob ? await camBlob.arrayBuffer() : null,
          durationMs,
          width: captureSizeRef.current.width,
          height: captureSizeRef.current.height,
          telemetry,
        });
      } else {
        const screenBlob = new Blob(screenChunksRef.current, { type: 'video/webm' });
        project = await window.recodme.createRecordingProject({
          screenBuffer: await screenBlob.arrayBuffer(),
          micBuffer: micBlob ? await micBlob.arrayBuffer() : null,
          webcamBuffer: camBlob ? await camBlob.arrayBuffer() : null,
          durationMs,
          width: captureSizeRef.current.width,
          height: captureSizeRef.current.height,
          telemetry,
          embeddedOsCursor: true,
        });
      }

      setStatusMsg('');
      await window.recodme.openEditor(project.folderPath);
    } catch (err) {
      console.error(err);
      setStatusMsg(err instanceof Error ? `Save failed: ${err.message}` : 'Failed to save recording');
    }
  }
  stopRecordingRef.current = stopRecording;
  startRecordingRef.current = startRecording;

  async function takeScreenshot() {
    if (isRecording) return;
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

  return (
    <div className="w-full h-full flex flex-col justify-center items-center px-2 select-none">
      {/* Main Owlio-Inspired Obsidian & Solar Amber HUD Pill */}
      <div className="studio-glass shadow-studio rounded-full px-3 py-2 flex items-center gap-2">
        {/* Native CSS Drag Handle + Brand (Zero IPC lag / zero crash!) */}
        <div
          title="Drag Recordme HUD"
          className="app-drag flex items-center gap-1.5 pl-1 pr-2 cursor-grab active:cursor-grabbing border-r border-white/10"
        >
          <GripVertical className="w-3.5 h-3.5 text-slate-500" />
          <BrandMark size={26} />
        </div>

        {/* Capture Mode Switcher */}
        {!isRecording && (
          <div className="app-no-drag flex items-center bg-obsidian-950/70 p-1 rounded-full border border-white/5">
            <button
              onClick={() => {
                setMode('screen');
                window.recodme.openSourceSelector('screen');
              }}
              title={selectedSource?.type === 'screen' ? selectedSource.name : 'Choose Screen'}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold transition ${
                mode === 'screen'
                  ? 'bg-ambercore-500 text-white shadow-amberGlow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span className="max-w-[82px] truncate">
                {mode === 'screen' && selectedSource?.type === 'screen' ? selectedSource.name : 'Screen'}
              </span>
            </button>

            <button
              onClick={() => {
                setMode('window');
                window.recodme.openSourceSelector('window');
              }}
              title={selectedSource?.type === 'window' ? selectedSource.name : 'Choose Window'}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold transition ${
                mode === 'window'
                  ? 'bg-ambercore-500 text-white shadow-amberGlow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <AppWindow className="w-3.5 h-3.5" />
              <span className="max-w-[92px] truncate">
                {mode === 'window' && selectedSource?.type === 'window' ? selectedSource.name : 'Window'}
              </span>
            </button>

            <button
              onClick={() => {
                setMode('region');
                window.recodme.openRegionSelector();
              }}
              title="Select Custom Capture Area"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold transition ${
                mode === 'region'
                  ? 'bg-ambercore-500 text-white shadow-amberGlow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span>{selectedRegion ? `${selectedRegion.width}×${selectedRegion.height}` : 'Area'}</span>
            </button>
          </div>
        )}

        {/* Audio & Camera Toggles */}
        <div className="app-no-drag flex items-center gap-1 px-1">
          <button
            onClick={toggleLiveMicMute}
            title={isRecording ? (micLiveMuted ? 'Unmute Mic (Live)' : 'Mute Mic (Live)') : micEnabled ? 'Mic On' : 'Mic Off'}
            className={`p-2 rounded-full transition border ${
              (isRecording ? !micLiveMuted && micEnabled : micEnabled)
                ? 'bg-ambercore-500/15 border-ambercore-500/40 text-ambercore-400'
                : 'bg-obsidian-800/80 border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            {(isRecording ? !micLiveMuted && micEnabled : micEnabled) ? (
              <Mic className="w-4 h-4" />
            ) : (
              <MicOff className="w-4 h-4" />
            )}
          </button>

          {!isRecording && (
            <>
              <button
                onClick={() => setSystemAudio((v) => !v)}
                title={systemAudio ? 'System Audio On' : 'System Audio Off'}
                className={`p-2 rounded-full transition border ${
                  systemAudio
                    ? 'bg-ambercore-500/15 border-ambercore-500/40 text-ambercore-400'
                    : 'bg-obsidian-800/80 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {systemAudio ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                onClick={() => setWebcamEnabled((v) => !v)}
                title={webcamEnabled ? 'Webcam Overlay On' : 'Webcam Overlay Off'}
                className={`p-2 rounded-full transition border ${
                  webcamEnabled
                    ? 'bg-ambercore-500/15 border-ambercore-500/40 text-ambercore-400'
                    : 'bg-obsidian-800/80 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {webcamEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              </button>

              <button
                onClick={() => setCountdownSec((c) => (c === 0 ? 3 : c === 3 ? 5 : 0))}
                title={`Countdown: ${countdownSec}s`}
                className="flex items-center gap-1 px-2 py-1.5 rounded-full bg-obsidian-800/80 border border-white/10 text-xs font-mono text-slate-300 hover:text-white"
              >
                <Timer className="w-3.5 h-3.5 text-ambercore-400" />
                {countdownSec}s
              </button>
            </>
          )}

          <button
            onClick={() => window.recodme.toggleTeleprompter()}
            title="Toggle Capture-Hidden Teleprompter"
            className="p-2 rounded-full bg-obsidian-800/80 border border-white/10 text-slate-300 hover:text-ambercore-400 hover:border-ambercore-500/40 transition"
          >
            <ScrollText className="w-4 h-4" />
          </button>

          <button
            onClick={toggleCaptureProtection}
            title={hideFromCapture ? 'HUD Hidden from Recording' : 'HUD Visible in Recording'}
            className={`p-2 rounded-full border transition ${
              hideFromCapture
                ? 'bg-obsidian-800/80 border-white/10 text-emerald-400'
                : 'bg-obsidian-800/80 border-white/10 text-slate-400'
            }`}
          >
            {hideFromCapture ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {/* Record / Live Controls */}
        <div className="app-no-drag flex items-center gap-2 pl-2 border-l border-white/10">
          {!isRecording ? (
            <>
              <button
                onClick={() => startRecording()}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs tracking-wide shadow-amberGlow transition active:scale-95"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-signal-red ring-2 ring-obsidian-950/30" />
                REC
              </button>
              <button
                onClick={takeScreenshot}
                title="Take Screenshot & Open Paint Studio (Ctrl+Shift+2 Area / Ctrl+Shift+3 Full Screen)"
                className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-obsidian-800/90 hover:bg-obsidian-700 border border-white/15 text-slate-100 hover:text-ambercore-300 font-bold text-xs transition active:scale-95"
              >
                <ImageIcon className="w-3.5 h-3.5 text-ambercore-400" />
                Snap
              </button>
              <button
                onClick={() => window.recodme.openEditor()}
                title="Open Studio Editor & Projects"
                className="p-2 rounded-full bg-obsidian-800/80 border border-white/10 text-slate-300 hover:text-ambercore-400 transition"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
              <button
                onClick={() => window.recodme.hudClose()}
                title="Close HUD"
                className="p-1.5 rounded-full text-slate-500 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-signal-red/15 border border-signal-red/40">
                <span className={`w-2 h-2 rounded-full bg-signal-red ${isPaused ? '' : 'animate-pulse'}`} />
                <span className="font-mono text-xs font-bold text-white">{fmtTime(elapsedMs)}</span>
              </div>
              <button
                onClick={togglePause}
                title={isPaused ? 'Resume' : 'Pause'}
                className="p-2 rounded-full bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-ambercore-400 transition"
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                onClick={stopRecording}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-signal-red hover:bg-red-500 text-white font-bold text-xs transition active:scale-95"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop
              </button>
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="mt-1 px-3 py-0.5 rounded-full bg-obsidian-900/95 border border-ambercore-500/35 text-[11px] text-ambercore-300 shadow">
          {statusMsg}
        </div>
      )}
    </div>
  );
};
