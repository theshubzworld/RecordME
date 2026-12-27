import { planEdits } from '../../shared/audioPlan';
import type { AspectRatioPreset, ExportProgress, ExportRequest, RecodmeProject } from '../../shared/types';
import {
  buildExportTimelineTimestamps,
  computeOutputDimensions,
  mapTimelineToSourceMs,
  renderCompositeFrame,
} from './Compositor';

async function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(video.duration || 0, timeSec));
  if (Math.abs(video.currentTime - clamped) < 0.012) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
    };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('Export seek failed. Check the source video.')); };
    const timer = setTimeout(failed, 12000);
    video.addEventListener('seeked', done);
    video.addEventListener('error', failed);
    video.currentTime = clamped;
  });
}

async function resolveWebCodecsConfig(
  width: number,
  height: number,
  fps: number,
  quality: 'standard' | 'high' | 'studio',
  targetBitrateMbps?: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const pixels = width * height;
  const candidates =
    pixels > 2560 * 1440
      ? ['avc1.640033', 'avc1.4d4033']
      : pixels > 1920 * 1080
        ? ['avc1.640032', 'avc1.640033']
        : fps > 30
          ? ['avc1.64002a', 'avc1.640032']
          : ['avc1.640028', 'avc1.64002a', 'avc1.4d4028'];
  const baseBps =
    targetBitrateMbps && targetBitrateMbps > 0
      ? targetBitrateMbps * 1_000_000
      : (pixels / (1920 * 1080)) *
        (fps === 60 ? 1.45 : 1) *
        (quality === 'studio' ? 20_000_000 : quality === 'high' ? 12_000_000 : 7_000_000);
  const bitrate = Math.round(Math.max(350_000, Math.min(60_000_000, baseBps)));

  for (const codec of candidates) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'quality',
      avc: { format: 'annexb' },
    } as VideoEncoderConfig;
    try {
      const sup = await VideoEncoder.isConfigSupported(cfg);
      if (sup.supported) return cfg;
    } catch {
      // try next codec profile
    }
  }
  return null;
}

export function canUseDirectFfmpegExport(project: RecodmeProject, format: 'mp4' | 'gif'): boolean {
  if (format !== 'mp4') return false;
  if (project.beautification.padding > 0 || project.beautification.borderRadius > 0) return false;
  if (project.beautification.deviceFrame !== 'none' || project.beautification.perspectiveTilt3D) return false;
  if (project.cursor.show) return false;
  if (project.zoomRegions.length > 0 || project.annotations.length > 0) return false;
  if (project.webcam.enabled && project.media.webcamFile) return false;
  if (project.captions.enabled && project.captionCues.some((c) => !c.deleted)) return false;
  if (project.keystrokes.mode !== 'off') return false;
  return true;
}

export async function runStudioExport(
  project: RecodmeProject,
  req: ExportRequest,
  onProgress: (p: ExportProgress) => void,
  signal: { cancelled: boolean; cancel?:()=>void }
): Promise<string[]> {
  const outputs: string[] = [];
  const aspects: AspectRatioPreset[] =
    req.aspectRatios.length > 0 ? req.aspectRatios : [project.beautification.aspectRatio];
  const exportStartedAt = performance.now();

  // Tier 1 (ShutDaCut-Style Native Zero-Copy D3D11 + Media Foundation + Direct2D GPU Engine):
  // Handles 100% of Recordme projects (zooms, cursor, device chrome, aurora, webcam, annotations, captions)
  // straight in VRAM at ~5x-10x (1080p) / ~2.3x-3x (4K60) with parallel audio mix & stream-copy mux!
  if (req.format === 'mp4' && typeof window.recodme.runNativeGpuExport === 'function') {
    const spans = planEdits(project, { useInOutRange: req.useInOutRange });
    const totalOutSec = spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0);
    let nativeFallback = false;
    let lastNativeEncoder = 'D3D11 GPU';
    const outputSizes: number[] = [];

    for (let aIdx = 0; aIdx < aspects.length; aIdx++) {
      if (signal.cancelled) return outputs;
      const aspect = aspects[aIdx];
      const dims = computeOutputDimensions(aspect, req.resolution, project.media.width, project.media.height);
      const safeName = project.name.replace(/[^a-zA-Z0-9-_ ]/g, '').trim() || 'recordme';
      const tag = aspect.replace(':', 'x');
      const fileName = `${safeName}-${tag}-${Date.now()}.mp4`;
      const jobId = `native-${Date.now()}-${aIdx}-${Math.random().toString(36).slice(2, 6)}`;

      onProgress({
        stage: 'rendering',
        percent: Math.max(2, Math.round((aIdx / aspects.length) * 100)),
        currentLabel: `GPU rendering ${aspect} (${dims.width}×${dims.height})…`,
        encoder: lastNativeEncoder,
      });

      signal.cancel = () => {
        void window.recodme.cancelNativeGpuExport?.(jobId);
      };

      const unsub = window.recodme.onNativeGpuExportProgress?.((ev) => {
        if (ev.jobId !== jobId || signal.cancelled) return;
        if (ev.encoder) lastNativeEncoder = ev.encoder;
        const aspectFrac = ev.percent / 100;
        const totalPct = Math.round(((aIdx + aspectFrac) / aspects.length) * 100);
        onProgress({
          stage: ev.stage,
          percent: Math.min(98, Math.max(2, totalPct)),
          currentLabel:
            ev.stage === 'muxing'
              ? `Stream-copy muxing ${aspect}…`
              : `GPU rendering ${aspect} (${ev.frame}/${ev.totalFrames} frames)`,
          encoder: lastNativeEncoder,
          speedFactor: ev.speedFactor,
        });
      });

      let res: Awaited<ReturnType<typeof window.recodme.runNativeGpuExport>>;
      try {
        res = await window.recodme.runNativeGpuExport({
          jobId,
          project,
          aspect,
          width: dims.width,
          height: dims.height,
          fps: req.fps,
          quality: req.quality,
          fileName,
          targetBitrateMbps: req.targetBitrateMbps,
          audioBitrateKbps: req.audioBitrateKbps,
          useInOutRange: req.useInOutRange,
        });
      } finally {
        unsub?.();
      }

      if (signal.cancelled || res.cancelled) return outputs;
      if (res.ok && res.outputPath) {
        if (res.encoder) lastNativeEncoder = res.encoder;
        outputs.push(res.outputPath);
        outputSizes.push(res.outputSizeBytes || 0);
        continue;
      }
      if (res.fallback && outputs.length === 0) {
        nativeFallback = true;
        break;
      }
      throw new Error(res.error || 'Native GPU export failed.');
    }

    if (!nativeFallback) {
      if (req.copyToClipboard && outputs.length > 0) {
        await window.recodme.copyFileToClipboard(outputs[0]);
      }
      const elapsedSec = Math.max(0.05, (performance.now() - exportStartedAt) / 1000);
      onProgress({
        stage: 'done',
        percent: 100,
        currentLabel: `Exported ${outputs.length} file${outputs.length > 1 ? 's' : ''} in ${elapsedSec.toFixed(1)}s`,
        encoder: lastNativeEncoder,
        speedFactor: Number(((totalOutSec * aspects.length) / elapsedSec).toFixed(1)),
        outputPaths: outputs,
        outputSizes,
      });
      return outputs;
    }
  }

  // Tier 2 Fast Path: Zero-IPC single-pass hardware-accelerated FFmpeg export when no canvas overlays are active
  if (canUseDirectFfmpegExport(project, req.format)) {
    const spans = planEdits(project, { useInOutRange: req.useInOutRange });
    const totalOutSec = spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0);
    for (let aIdx = 0; aIdx < aspects.length; aIdx++) {
      if (signal.cancelled) return outputs;
      const aspect = aspects[aIdx];
      const dims = computeOutputDimensions(aspect, req.resolution, project.media.width, project.media.height);
      const safeName = project.name.replace(/[^a-zA-Z0-9-_ ]/g, '').trim() || 'recordme';
      const tag = aspect.replace(':', 'x');
      const fileName = `${safeName}-${tag}-${Date.now()}.mp4`;

      onProgress({
        stage: 'encoding',
        percent: Math.round(((aIdx + 0.15) / aspects.length) * 100),
        currentLabel: `Direct GPU/FFmpeg export (${aspect} ${dims.width}×${dims.height})…`,
        encoder: 'Direct FFmpeg',
      });

      const res = await window.recodme.runDirectExport({
        screenPath: project.media.screenFile,
        micPath: project.media.micFile,
        audioSettings: project.audio,
        spans,
        hasSystemAudio: project.media.hasSystemAudio,
        width: dims.width,
        height: dims.height,
        fps: req.fps,
        quality: req.quality,
        fileName,
      });
      if (signal.cancelled) return outputs;
      outputs.push(res.outputPath);
      const elapsedSec = Math.max(0.05, (performance.now() - exportStartedAt) / 1000);
      onProgress({
        stage: 'encoding',
        percent: Math.min(98, Math.round(((aIdx + 0.95) / aspects.length) * 100)),
        currentLabel: `Encoded ${aspect} via ${res.encoder}`,
        encoder: res.encoder,
        speedFactor: Number((totalOutSec / elapsedSec).toFixed(1)),
      });
    }

    if (req.copyToClipboard && outputs.length > 0) {
      await window.recodme.copyFileToClipboard(outputs[0]);
    }
    const elapsedSec = Math.max(0.05, (performance.now() - exportStartedAt) / 1000);
    onProgress({
      stage: 'done',
      percent: 100,
      currentLabel: `Exported ${outputs.length} file${outputs.length > 1 ? 's' : ''} in ${elapsedSec.toFixed(1)}s`,
      speedFactor: Number(((totalOutSec * aspects.length) / elapsedSec).toFixed(1)),
      outputPaths: outputs,
    });
    return outputs;
  }

  // Load off-DOM video elements so live editor preview stays undisturbed
  const screenVideo = document.createElement('video');
  screenVideo.src = window.recodme.getMediaUrl(project.media.screenFile);
  screenVideo.muted = true;
  screenVideo.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    screenVideo.onloadeddata = () => resolve();
    screenVideo.onerror = () => reject(new Error('Failed to load source screen recording for export'));
  });

  let webcamVideo: HTMLVideoElement | null = null;
  try {
    if (project.media.webcamFile && project.webcam.enabled) {
      webcamVideo = document.createElement('video');
      webcamVideo.src = window.recodme.getMediaUrl(project.media.webcamFile);
      webcamVideo.muted = true;
      webcamVideo.preload = 'auto';
      await new Promise<void>((resolve) => {
        webcamVideo!.onloadeddata = () => resolve();
        webcamVideo!.onerror = () => resolve();
      });
    }

    let customBgImage: HTMLImageElement | null = null;
    if (project.beautification.backgroundType === 'image' && project.beautification.customImageDataUrl) {
      customBgImage = new Image();
      customBgImage.src = project.beautification.customImageDataUrl;
      await new Promise<void>((resolve) => {
        customBgImage!.onload = () => resolve();
        customBgImage!.onerror = () => resolve();
      });
    }

    const timestamps = buildExportTimelineTimestamps(project, req.fps, { useInOutRange: req.useInOutRange });
    const totalOutSec = timestamps.length / Math.max(1, req.fps);
    let lastEncoder = 'CPU x264';

    for (let aIdx = 0; aIdx < aspects.length; aIdx++) {
      if (signal.cancelled) return outputs;
      const aspect = aspects[aIdx];
      const dims = computeOutputDimensions(
        aspect,
        req.resolution,
        screenVideo.videoWidth || project.media.width,
        screenVideo.videoHeight || project.media.height
      );

      const safeName = project.name.replace(/[^a-zA-Z0-9-_ ]/g, '').trim() || 'recordme';
      const tag = aspect.replace(':', 'x');
      const fileName = `${safeName}-${tag}-${Date.now()}.${req.format}`;

      const webCodecsCfg =
        req.format === 'mp4' && typeof window.recodme.startH264ExportSession === 'function'
          ? await resolveWebCodecsConfig(dims.width, dims.height, req.fps, req.quality, req.targetBitrateMbps)
          : null;

      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const variantProject: RecodmeProject = {
        ...project,
        beautification: { ...project.beautification, aspectRatio: aspect },
      };

      if (webCodecsCfg) {
        // Ultra-Fast Zero-Readback GPU WebCodecs Path:
        // <canvas> -> VideoFrame (stays on GPU) -> Hardware H.264 Annex-B -> batched IPC -> FFmpeg -c:v copy
        const ctx = canvas.getContext('2d')!;
        const { sessionId, encoder: encLabel } = await window.recodme.startH264ExportSession({
          width: dims.width,
          height: dims.height,
          fps: req.fps,
          quality: req.quality,
          fileName,
        });
        lastEncoder = encLabel;
        signal.cancel = () => { void window.recodme.cancelExportSession(sessionId); };

        let encoderErr: Error | null = null;
        let pendingChunks: Uint8Array[] = [];
        let pendingBytes = 0;
        let pendingFrames = 0;
        let ipcChain = Promise.resolve();

        const flushChunks = () => {
          if (pendingChunks.length === 0) return;
          const merged = new Uint8Array(pendingBytes);
          let offset = 0;
          for (const c of pendingChunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          const frameCount = pendingFrames;
          pendingChunks = [];
          pendingBytes = 0;
          pendingFrames = 0;
          ipcChain = ipcChain.then(() => window.recodme.writeH264ExportChunk(sessionId, merged, frameCount));
        };

        const videoEncoder = new VideoEncoder({
          output: (chunk) => {
            const buf = new Uint8Array(chunk.byteLength);
            chunk.copyTo(buf);
            pendingChunks.push(buf);
            pendingBytes += buf.byteLength;
            pendingFrames += 1;
            if (pendingBytes >= 262_144 || pendingFrames >= 24) {
              flushChunks();
            }
          },
          error: (e) => {
            encoderErr = e instanceof Error ? e : new Error(String(e));
          },
        });
        videoEncoder.configure(webCodecsCfg);

        const frameDurUs = Math.round(1_000_000 / req.fps);
        const keyframeInterval = req.fps * 2;
        try {
          for (let i = 0; i < timestamps.length; i++) {
            if (signal.cancelled) {
              try { videoEncoder.close(); } catch { /* ignore */ }
              await window.recodme.cancelExportSession(sessionId);
              return outputs;
            }
            if (encoderErr) throw encoderErr;

            const tMs = timestamps[i];
            const { sourceMs } = mapTimelineToSourceMs(project, tMs);
            await seekVideo(screenVideo, sourceMs / 1000);
            if (webcamVideo && webcamVideo.readyState >= 2) {
              await seekVideo(webcamVideo, sourceMs / 1000);
            }

            renderCompositeFrame({
              ctx,
              width: dims.width,
              height: dims.height,
              timeMs: tMs,
              project: variantProject,
              screenVideo,
              webcamVideo,
              customBgImage,
            });

            while (videoEncoder.encodeQueueSize > 8 && !encoderErr && !signal.cancelled) {
              await new Promise((r) => setTimeout(r, 2));
            }
            if (encoderErr) throw encoderErr;

            const vf = new VideoFrame(canvas, {
              timestamp: Math.round((i * 1_000_000) / req.fps),
              duration: frameDurUs,
            });
            videoEncoder.encode(vf, { keyFrame: i % keyframeInterval === 0 });
            vf.close();

            if (i % 6 === 0 || i === timestamps.length - 1) {
              const aspectProgress = (i + 1) / timestamps.length;
              const totalPct = Math.round(((aIdx + aspectProgress * 0.9) / aspects.length) * 100);
              const elapsedSec = Math.max(0.1, (performance.now() - exportStartedAt) / 1000);
              const renderedSec = (aIdx * totalOutSec) + ((i + 1) / Math.max(1, req.fps));
              onProgress({
                stage: 'rendering',
                percent: Math.min(96, totalPct),
                currentLabel: `Rendering ${aspect} (${i + 1}/${timestamps.length} frames)`,
                encoder: encLabel,
                speedFactor: Number((renderedSec / elapsedSec).toFixed(1)),
              });
            }
          }

          await videoEncoder.flush();
          videoEncoder.close();
          if (encoderErr) throw encoderErr;
          flushChunks();
          await ipcChain;

          onProgress({
            stage: 'muxing',
            percent: Math.round(((aIdx + 0.95) / aspects.length) * 100),
            currentLabel: `Stream-copy muxing audio (${aspect})…`,
            encoder: encLabel,
          });

          const { outputPath } = await window.recodme.finishH264ExportSession(sessionId, {
            screenPath: project.media.screenFile,
            micPath: project.media.micFile,
            audioSettings: project.audio,
            spans: planEdits(project, { useInOutRange: req.useInOutRange }),
            hasSystemAudio: project.media.hasSystemAudio,
          });
          if (signal.cancelled) return outputs;
          outputs.push(outputPath);
        } catch (err) {
          try { videoEncoder.close(); } catch { /* ignore */ }
          await window.recodme.cancelExportSession(sessionId);
          throw err;
        }
        continue;
      }

      const { sessionId, encoder } = await window.recodme.startExportSession({
        width: dims.width,
        height: dims.height,
        fps: req.fps,
        format: req.format,
        quality: req.quality,
        fileName,
      });
      lastEncoder = encoder;

      signal.cancel = () => { void window.recodme.cancelExportSession(sessionId); };
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

      // Bounded 4-frame IPC pipeline: overlap next frame seek/composite with FFmpeg stdin encode
      const PIPELINE_DEPTH = 4;
      const inFlight: Promise<void>[] = [];

      try {
        for (let i = 0; i < timestamps.length; i++) {
          if (signal.cancelled) {
            await window.recodme.cancelExportSession(sessionId);
            return outputs;
          }
          const tMs = timestamps[i];
          const { sourceMs } = mapTimelineToSourceMs(project, tMs);
          await seekVideo(screenVideo, sourceMs / 1000);
          if (webcamVideo && webcamVideo.readyState >= 2) {
            await seekVideo(webcamVideo, sourceMs / 1000);
          }

          renderCompositeFrame({
            ctx,
            width: dims.width,
            height: dims.height,
            timeMs: tMs,
            project: variantProject,
            screenVideo,
            webcamVideo,
            customBgImage,
          });

          const imgData = ctx.getImageData(0, 0, dims.width, dims.height);
          const p = window.recodme.writeExportFrame(sessionId, new Uint8Array(imgData.data.buffer));
          inFlight.push(p);
          if (inFlight.length >= PIPELINE_DEPTH) {
            await inFlight.shift()!;
          }

          if (i % 6 === 0 || i === timestamps.length - 1) {
            const aspectProgress = (i + 1) / timestamps.length;
            const totalPct = Math.round(((aIdx + aspectProgress * 0.9) / aspects.length) * 100);
            const elapsedSec = Math.max(0.1, (performance.now() - exportStartedAt) / 1000);
            const renderedSec = (aIdx * totalOutSec) + ((i + 1) / Math.max(1, req.fps));
            onProgress({
              stage: 'rendering',
              percent: Math.min(96, totalPct),
              currentLabel: `Rendering ${aspect} (${i + 1}/${timestamps.length} frames)`,
              encoder,
              speedFactor: Number((renderedSec / elapsedSec).toFixed(1)),
            });
          }
        }
        await Promise.all(inFlight);

        onProgress({
          stage: 'muxing',
          percent: Math.round(((aIdx + 0.95) / aspects.length) * 100),
          currentLabel: `Finalizing & muxing audio (${aspect})…`,
          encoder,
        });

        const { outputPath } = await window.recodme.finishExportSession(sessionId, {
          screenPath: project.media.screenFile,
          micPath: project.media.micFile,
          audioSettings: project.audio,
          spans: planEdits(project, { useInOutRange: req.useInOutRange }),
          hasSystemAudio: project.media.hasSystemAudio,
        });
        if (signal.cancelled) return outputs;
        outputs.push(outputPath);
      } catch (err) {
        await window.recodme.cancelExportSession(sessionId);
        throw err;
      }
    }

    if (req.copyToClipboard && outputs.length > 0) {
      await window.recodme.copyFileToClipboard(outputs[0]);
    }

    const elapsedSec = Math.max(0.1, (performance.now() - exportStartedAt) / 1000);
    onProgress({
      stage: 'done',
      percent: 100,
      currentLabel: `Exported ${outputs.length} file${outputs.length > 1 ? 's' : ''} in ${elapsedSec.toFixed(1)}s`,
      encoder: lastEncoder,
      speedFactor: Number(((totalOutSec * aspects.length) / elapsedSec).toFixed(1)),
      outputPaths: outputs,
    });

    return outputs;
  } finally {
    // Always release off-DOM media handles on Windows so project files are never locked after export!
    for (const v of [screenVideo, webcamVideo]) {
      if (!v) continue;
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore cleanup errors
      }
    }
  }
}
