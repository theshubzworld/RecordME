import { useEditorStore } from '../store/editorStore';
import { getClipTimelineSlots, getSequenceDurationMs } from './Compositor';
import { runStudioExport } from './Exporter';
import type {
  AnnotationType,
  AspectRatioPreset,
  AudioSettings,
  BeautificationSettings,
  ExportResolutionPreset,
} from '../../shared/types';

export function registerMcpRendererHandler(): () => void {
  if (!window.recodme?.onMcpRequest) return () => {};
  return window.recodme.onMcpRequest(async ({ reqId, method, params }) => {
    try {
      const data = await executeRendererMcpAction(method, params || {});
      window.recodme.sendMcpResponse(reqId, { ok: true, data });
    } catch (err) {
      window.recodme.sendMcpResponse(reqId, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

async function executeRendererMcpAction(method: string, params: Record<string, unknown>): Promise<unknown> {
  const st = useEditorStore.getState();

  if (method === 'open_project') {
    const folderPath = String(params.folderPath || '');
    if (!folderPath) throw new Error('folderPath is required');
    const loaded = await window.recodme.loadProject(folderPath);
    if (!loaded) throw new Error(`Project not found: ${folderPath}`);
    st.setProject(loaded);
    return {
      id: loaded.id,
      name: loaded.name,
      durationMs: getSequenceDurationMs(loaded),
      width: loaded.media.width,
      height: loaded.media.height,
    };
  }

  const proj = st.project;
  if (!proj) throw new Error('No project is currently open in Recordme Studio. Call open_project first.');

  switch (method) {
    case 'get_project_state':
      return {
        id: proj.id,
        name: proj.name,
        folderPath: proj.folderPath,
        media: proj.media,
        durationMs: getSequenceDurationMs(proj),
        currentTimeMs: st.currentTimeMs,
        beautification: proj.beautification,
        audio: proj.audio,
        clips: getClipTimelineSlots(proj).map((s) => ({
          id: s.clip.id,
          label: s.clip.label,
          sourceStartMs: s.clip.sourceStartMs,
          sourceEndMs: s.clip.sourceEndMs,
          timelineStartMs: s.timelineStartMs,
          timelineEndMs: s.timelineEndMs,
          muted: Boolean(s.clip.muted),
        })),
        trimRegions: proj.trimRegions,
        speedRegions: proj.speedRegions,
        zoomRegions: proj.zoomRegions,
        annotations: proj.annotations,
        captionCount: proj.captionCues.length,
      };

    case 'save_project':
      await st.forceSaveNow();
      return { saved: true, projectId: proj.id };

    case 'split_clip': {
      const timeMs = Number(params.timeMs ?? st.currentTimeMs);
      const ok = st.splitClipAt(timeMs);
      if (!ok) throw new Error('Cannot split clip at that timestamp (too close to clip edge)');
      return { split: true, clipCount: useEditorStore.getState().project?.clips.length ?? 0 };
    }

    case 'trim_clip': {
      if (params.trimStartToMs !== undefined) {
        const ok = st.trimClipStartToPlayhead(Number(params.trimStartToMs));
        if (!ok) throw new Error('Could not trim clip start at that timestamp');
        return { trimmed: 'start', durationMs: getSequenceDurationMs(useEditorStore.getState().project!) };
      }
      if (params.trimEndToMs !== undefined) {
        const ok = st.trimClipEndToPlayhead(Number(params.trimEndToMs));
        if (!ok) throw new Error('Could not trim clip end at that timestamp');
        return { trimmed: 'end', durationMs: getSequenceDurationMs(useEditorStore.getState().project!) };
      }
      const clipId = String(params.clipId || proj.clips[0]?.id || '');
      if (!clipId) throw new Error('clipId is required');
      st.updateClip(clipId, {
        ...(params.sourceStartMs !== undefined ? { sourceStartMs: Number(params.sourceStartMs) } : {}),
        ...(params.sourceEndMs !== undefined ? { sourceEndMs: Number(params.sourceEndMs) } : {}),
        ...(params.muted !== undefined ? { muted: Boolean(params.muted) } : {}),
      });
      return { updated: clipId, durationMs: getSequenceDurationMs(useEditorStore.getState().project!) };
    }

    case 'add_trim_cut': {
      const startMs = Number(params.startMs ?? st.currentTimeMs);
      const endMs = Number(params.endMs ?? startMs + 2000);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs + 100) {
        throw new Error('endMs must be at least 100ms greater than startMs');
      }
      st.addTrimAt(startMs, endMs - startMs);
      const created = useEditorStore.getState().project?.trimRegions.slice(-1)[0];
      if (params.applyRipple && created) {
        st.applyTrimCut(created.id);
        return { appliedRipple: true, durationMs: getSequenceDurationMs(useEditorStore.getState().project!) };
      }
      return { trim: created };
    }

    case 'add_speed_region': {
      const startMs = Number(params.startMs ?? st.currentTimeMs);
      const endMs = Number(params.endMs ?? startMs + 3000);
      const rate = Number(params.rate ?? 2);
      st.addSpeedAt(startMs, rate);
      const created = useEditorStore.getState().project?.speedRegions.slice(-1)[0];
      if (created && endMs > startMs + 250) {
        st.updateSpeed(created.id, { startMs, endMs, rate }, false);
      }
      return { speedRegion: useEditorStore.getState().project?.speedRegions.find((s) => s.id === created?.id) };
    }

    case 'update_speed_region': {
      const id = String(params.id || '');
      if (!id) throw new Error('id is required');
      st.updateSpeed(id, {
        ...(params.startMs !== undefined ? { startMs: Number(params.startMs) } : {}),
        ...(params.endMs !== undefined ? { endMs: Number(params.endMs) } : {}),
        ...(params.rate !== undefined ? { rate: Number(params.rate) } : {}),
      });
      return { speedRegion: useEditorStore.getState().project?.speedRegions.find((s) => s.id === id) };
    }

    case 'add_zoom': {
      const timeMs = Number(params.timeMs ?? st.currentTimeMs);
      const focusX = Number(params.focusX ?? 0.5);
      const focusY = Number(params.focusY ?? 0.5);
      const scale = Number(params.scale ?? 2.0);
      st.addZoomAt(timeMs, focusX, focusY, scale);
      const created = useEditorStore.getState().project?.zoomRegions.slice(-1)[0];
      if (created && params.endMs !== undefined && Number(params.endMs) > created.startMs + 200) {
        st.updateZoom(created.id, { endMs: Number(params.endMs) }, false);
      }
      return { zoom: useEditorStore.getState().project?.zoomRegions.find((z) => z.id === created?.id) };
    }

    case 'add_annotation': {
      const timeMs = Number(params.timeMs ?? st.currentTimeMs);
      const type = (String(params.type || 'blur') as AnnotationType);
      st.addAnnotationAt(timeMs, type);
      const created = useEditorStore.getState().project?.annotations.slice(-1)[0];
      if (created) {
        st.updateAnnotation(
          created.id,
          {
            ...(params.endMs !== undefined ? { endMs: Number(params.endMs) } : {}),
            ...(params.x !== undefined ? { x: Number(params.x) } : {}),
            ...(params.y !== undefined ? { y: Number(params.y) } : {}),
            ...(params.width !== undefined ? { width: Number(params.width) } : {}),
            ...(params.height !== undefined ? { height: Number(params.height) } : {}),
            ...(params.text !== undefined ? { text: String(params.text) } : {}),
          },
          false
        );
      }
      return { annotation: useEditorStore.getState().project?.annotations.find((a) => a.id === created?.id) };
    }

    case 'delete_item': {
      const kind = String(params.kind || '');
      const id = String(params.id || '');
      if (kind === 'zoom') st.deleteZoom(id);
      else if (kind === 'trim') st.deleteTrim(id);
      else if (kind === 'speed') st.deleteSpeed(id);
      else if (kind === 'annotation') st.deleteAnnotation(id);
      else if (kind === 'clip') st.deleteClip(id);
      else throw new Error(`Unsupported item kind: ${kind}`);
      return { deleted: true, kind, id };
    }

    case 'undo':
      st.undo();
      return { undone: true };

    case 'redo':
      st.redo();
      return { redone: true };

    case 'update_beautification':
      st.updateBeautification(params as Partial<BeautificationSettings>);
      return { beautification: useEditorStore.getState().project?.beautification };

    case 'update_audio_settings':
      st.updateAudio(params as Partial<AudioSettings>);
      return { audio: useEditorStore.getState().project?.audio };

    case 'capture_preview_frame': {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('Preview canvas is not mounted');
      if (params.timeMs !== undefined) {
        st.setCurrentTimeMs(Number(params.timeMs));
        await new Promise((r) => setTimeout(r, 120));
      }
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width: canvas.width,
        height: canvas.height,
        timeMs: useEditorStore.getState().currentTimeMs,
      };
    }

    case 'export_video': {
      const format = (params.format === 'gif' ? 'gif' : 'mp4') as 'mp4' | 'gif';
      const resolution = (String(params.resolution || 'native') as ExportResolutionPreset);
      const aspectRatios: AspectRatioPreset[] = Array.isArray(params.aspectRatios) && params.aspectRatios.length
        ? (params.aspectRatios as AspectRatioPreset[])
        : [proj.beautification.aspectRatio];
      const fps = (Number(params.fps) === 60 ? 60 : 30) as 30 | 60;
      const quality = (
        params.quality === 'standard' || params.quality === 'studio' ? params.quality : 'high'
      ) as 'standard' | 'high' | 'studio';
      const copyToClipboard = Boolean(params.copyToClipboard ?? false);

      let lastProgress: unknown = null;
      const outputs = await runStudioExport(
        useEditorStore.getState().project!,
        { projectId: proj.id, format, aspectRatios, resolution, fps, quality, copyToClipboard },
        (p) => { lastProgress = p; },
        { cancelled: false }
      );
      return { outputPaths: outputs, progress: lastProgress };
    }

    default:
      throw new Error(`Unknown renderer MCP method: ${method}`);
  }
}
