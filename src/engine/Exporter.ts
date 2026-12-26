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
  if (Math.abs(video.currentTime - clamped) < 0.004) return;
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

export async function runStudioExport(
  project: RecodmeProject,
  req: ExportRequest,
  onProgress: (p: ExportProgress) => void,
  signal: { cancelled: boolean; cancel?:()=>void }
): Promise<string[]> {
  const outputs: string[] = [];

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

    const timestamps = buildExportTimelineTimestamps(project, req.fps);
    const aspects: AspectRatioPreset[] =
      req.aspectRatios.length > 0 ? req.aspectRatios : [project.beautification.aspectRatio];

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

      const { sessionId } = await window.recodme.startExportSession({
        width: dims.width,
        height: dims.height,
        fps: req.fps,
        format: req.format,
        quality: req.quality,
        fileName,
      });

      signal.cancel = () => { void window.recodme.cancelExportSession(sessionId); };
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const variantProject: RecodmeProject = {
        ...project,
        beautification: { ...project.beautification, aspectRatio: aspect },
      };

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
          await window.recodme.writeExportFrame(sessionId, new Uint8Array(imgData.data.buffer));

          if (i % 4 === 0 || i === timestamps.length - 1) {
            const aspectProgress = (i + 1) / timestamps.length;
            const totalPct = Math.round(((aIdx + aspectProgress * 0.9) / aspects.length) * 100);
            onProgress({
              stage: 'rendering',
              percent: Math.min(96, totalPct),
              currentLabel: `Rendering ${aspect} (${i + 1}/${timestamps.length} frames)`,
            });
          }
        }

        onProgress({
          stage: 'muxing',
          percent: Math.round(((aIdx + 0.95) / aspects.length) * 100),
          currentLabel: `Finalizing & muxing audio (${aspect})…`,
        });

        const { outputPath } = await window.recodme.finishExportSession(sessionId, {
          screenPath: project.media.screenFile,
          micPath: project.media.micFile,
          audioSettings: project.audio,
          spans: planEdits(project),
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

    onProgress({
      stage: 'done',
      percent: 100,
      currentLabel: `Exported ${outputs.length} file${outputs.length > 1 ? 's' : ''} successfully`,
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
