import { planEdits } from '../../shared/audioPlan';
import type {
  AnnotationRegion,
  AnnotationType,
  AspectRatioPreset,
  AudioSettings,
  BeautificationSettings,
  CaptionCue,
  CaptionSettings,
  CursorSettings,
  ExportResolutionPreset,
  SpeedRegion,
  TrimRegion,
  ZoomEasingType,
  ZoomRegion,
} from '../../shared/types';
import { useEditorStore, type SelectedRef } from '../store/editorStore';
import { computeOutputDimensions, getClipTimelineSlots, getSequenceDurationMs } from './Compositor';
import { runStudioExport } from './Exporter';

function makeBatchId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function computeAutoFitBitrate(
  targetSizeMb: number,
  outputDurationSec: number,
  requestedAudioKbps?: 96 | 128 | 192 | 256
): { targetBitrateMbps: number; audioBitrateKbps: 96 | 128 | 192 | 256 } {
  const cleanMb = Math.max(1, Math.min(2000, targetSizeMb));
  const effAudio: 96 | 128 | 192 | 256 =
    requestedAudioKbps ?? (cleanMb <= 16 ? 96 : cleanMb <= 50 ? 128 : 192);
  const totalBitsPerSec = (cleanMb * 1024 * 1024 * 8) / Math.max(0.5, outputDurationSec);
  const videoBps = Math.max(300_000, (totalBitsPerSec - effAudio * 1000) * 0.9);
  const vbrMbps = Math.max(0.35, Math.min(80, Math.round((videoBps / 1_000_000) * 10) / 10));
  return { targetBitrateMbps: vbrMbps, audioBitrateKbps: effAudio };
}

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
        inPointMs: proj.inPointMs ?? null,
        outPointMs: proj.outPointMs ?? null,
        beautification: proj.beautification,
        cursor: proj.cursor,
        captions: proj.captions,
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

    case 'rename_project': {
      const name = String(params.name || '').trim();
      if (!name) throw new Error('name is required');
      st.renameProject(name);
      await useEditorStore.getState().forceSaveNow();
      return { renamed: true, name: useEditorStore.getState().project?.name ?? name };
    }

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
      const muteAudio = params.muteAudio !== undefined ? Boolean(params.muteAudio) : undefined;
      st.addSpeedAt(startMs, rate);
      const created = useEditorStore.getState().project?.speedRegions.slice(-1)[0];
      if (created) {
        st.updateSpeed(
          created.id,
          {
            startMs,
            endMs: endMs > startMs + 250 ? endMs : created.endMs,
            rate,
            ...(muteAudio !== undefined ? { muteAudio } : {}),
          },
          false
        );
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
        ...(params.muteAudio !== undefined ? { muteAudio: Boolean(params.muteAudio) } : {}),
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
            ...(params.color !== undefined ? { color: String(params.color) } : {}),
            ...(params.backgroundColor !== undefined ? { backgroundColor: String(params.backgroundColor) } : {}),
            ...(params.fontSize !== undefined ? { fontSize: Number(params.fontSize) } : {}),
            ...(params.blurStrength !== undefined ? { blurStrength: Number(params.blurStrength) } : {}),
            ...(params.arrowAngle !== undefined ? { arrowAngle: Number(params.arrowAngle) } : {}),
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

    case 'delete_timeline_items': {
      const rawItems = Array.isArray(params.items) ? params.items : [];
      const validKinds = new Set(['zoom', 'trim', 'speed', 'annotation', 'clip', 'webcamScene']);
      const items: SelectedRef[] = rawItems
        .map((it) => it as { kind?: string; id?: string })
        .filter((it) => it && validKinds.has(String(it.kind)) && Boolean(it.id))
        .map((it) => ({ kind: it.kind as SelectedRef['kind'], id: String(it.id) }));
      if (items.length === 0) return { deletedCount: 0 };
      st.setSelectedItems(items);
      const ok = st.deleteSelectedItem();
      return { deleted: ok, deletedCount: items.length };
    }

    case 'batch_edit_timeline': {
      st.mutateProject((p) => {
        let clips = [...p.clips];
        let trimRegions = params.clearTrims ? [] : [...p.trimRegions];
        let speedRegions = params.clearSpeeds ? [] : [...p.speedRegions];
        let zoomRegions = params.clearZooms ? [] : [...p.zoomRegions];
        let annotations = params.clearAnnotations ? [] : [...p.annotations];

        // Optional deleteItems inside the same atomic transaction
        if (Array.isArray(params.deleteItems)) {
          const delZoom = new Set<string>();
          const delTrim = new Set<string>();
          const delSpeed = new Set<string>();
          const delAnn = new Set<string>();
          const delClip = new Set<string>();
          for (const raw of params.deleteItems as Array<{ kind?: string; id?: string }>) {
            if (!raw?.id) continue;
            if (raw.kind === 'zoom') delZoom.add(raw.id);
            else if (raw.kind === 'trim') delTrim.add(raw.id);
            else if (raw.kind === 'speed') delSpeed.add(raw.id);
            else if (raw.kind === 'annotation') delAnn.add(raw.id);
            else if (raw.kind === 'clip') delClip.add(raw.id);
          }
          if (delZoom.size) zoomRegions = zoomRegions.filter((z) => !delZoom.has(z.id));
          if (delTrim.size) trimRegions = trimRegions.filter((t) => !delTrim.has(t.id));
          if (delSpeed.size) speedRegions = speedRegions.filter((s) => !delSpeed.has(s.id));
          if (delAnn.size) annotations = annotations.filter((a) => !delAnn.has(a.id));
          if (delClip.size && clips.length > 1) {
            const kept = clips.filter((c) => !delClip.has(c.id));
            if (kept.length > 0) clips = kept;
          }
        }

        // Optional main clip trim
        if (params.trimMainClip && typeof params.trimMainClip === 'object' && clips.length > 0) {
          const tc = params.trimMainClip as { sourceStartMs?: number; sourceEndMs?: number };
          const first = { ...clips[0] };
          if (tc.sourceStartMs !== undefined) {
            first.sourceStartMs = Math.max(0, Math.min(p.media.durationMs - 200, Number(tc.sourceStartMs)));
          }
          if (tc.sourceEndMs !== undefined) {
            first.sourceEndMs = Math.max(first.sourceStartMs + 200, Math.min(p.media.durationMs, Number(tc.sourceEndMs)));
          }
          clips[0] = first;
        }

        const seqDur = clips.reduce((acc, c) => acc + Math.max(100, c.sourceEndMs - c.sourceStartMs), 0);

        if (Array.isArray(params.addTrims)) {
          for (const raw of params.addTrims as Array<Partial<TrimRegion>>) {
            const startMs = Math.max(0, Number(raw.startMs ?? 0));
            const endMs = Math.min(seqDur, Number(raw.endMs ?? startMs + 1000));
            if (endMs > startMs + 100) {
              trimRegions.push({
                id: makeBatchId('trim'),
                startMs,
                endMs,
                reason: raw.reason || 'manual',
              });
            }
          }
        }

        if (Array.isArray(params.addSpeeds)) {
          for (const raw of params.addSpeeds as Array<Partial<SpeedRegion>>) {
            const startMs = Math.max(0, Number(raw.startMs ?? 0));
            const endMs = Math.min(seqDur, Number(raw.endMs ?? startMs + 2000));
            const rate = Math.max(0.25, Math.min(8, Number(raw.rate ?? 2)));
            if (endMs > startMs + 200) {
              speedRegions.push({
                id: makeBatchId('speed'),
                startMs,
                endMs,
                rate,
                ...(raw.muteAudio !== undefined ? { muteAudio: Boolean(raw.muteAudio) } : {}),
              });
            }
          }
        }

        if (Array.isArray(params.addZooms)) {
          for (const raw of params.addZooms as Array<Partial<ZoomRegion>>) {
            const startMs = Math.max(0, Number(raw.startMs ?? 0));
            const endMs = Math.min(seqDur, Number(raw.endMs ?? startMs + 3000));
            if (endMs > startMs + 200) {
              zoomRegions.push({
                id: makeBatchId('zoom'),
                startMs,
                endMs,
                scale: Math.max(1.2, Math.min(3.5, Number(raw.scale ?? 1.8))),
                focusX: Math.max(0, Math.min(1, Number(raw.focusX ?? 0.5))),
                focusY: Math.max(0, Math.min(1, Number(raw.focusY ?? 0.5))),
                mode: 'manual',
                easing: (raw.easing || 'smooth') as ZoomEasingType,
                inDurationMs: Math.max(100, Number(raw.inDurationMs ?? 450)),
                outDurationMs: Math.max(100, Number(raw.outDurationMs ?? 450)),
                followCursor: Boolean(raw.followCursor ?? false),
              });
            }
          }
        }

        if (Array.isArray(params.addAnnotations)) {
          for (const raw of params.addAnnotations as Array<Partial<AnnotationRegion>>) {
            const startMs = Math.max(0, Number(raw.startMs ?? 0));
            const endMs = Math.min(seqDur, Number(raw.endMs ?? startMs + 3000));
            const type = (raw.type || 'text') as AnnotationType;
            if (endMs > startMs + 150) {
              annotations.push({
                id: makeBatchId('ann'),
                type,
                startMs,
                endMs,
                x: Math.max(0, Math.min(0.98, Number(raw.x ?? 0.04))),
                y: Math.max(0, Math.min(0.98, Number(raw.y ?? 0.04))),
                width: Math.max(0.02, Math.min(1, Number(raw.width ?? 0.34))),
                height: Math.max(0.02, Math.min(1, Number(raw.height ?? 0.08))),
                text: raw.text,
                color: raw.color || '#F59E0B',
                backgroundColor: raw.backgroundColor ?? (type === 'text' ? 'rgba(9, 9, 11, 0.84)' : undefined),
                fontSize: raw.fontSize ?? (type === 'text' ? 22 : undefined),
                blurStrength: raw.blurStrength ?? (type === 'blur' ? 18 : undefined),
                arrowAngle: raw.arrowAngle ?? (type === 'arrow' ? 0 : undefined),
              });
            }
          }
        }

        trimRegions.sort((a, b) => a.startMs - b.startMs);
        speedRegions.sort((a, b) => a.startMs - b.startMs);
        zoomRegions.sort((a, b) => a.startMs - b.startMs);
        annotations.sort((a, b) => a.startMs - b.startMs);

        return {
          ...p,
          ...(typeof params.name === 'string' && params.name.trim() ? { name: params.name.trim() } : {}),
          clips,
          trimRegions,
          speedRegions,
          zoomRegions,
          annotations,
          ...(params.beautification && typeof params.beautification === 'object'
            ? { beautification: { ...p.beautification, ...(params.beautification as Partial<BeautificationSettings>) } }
            : {}),
          ...(params.cursor && typeof params.cursor === 'object'
            ? { cursor: { ...p.cursor, ...(params.cursor as Partial<CursorSettings>) } }
            : {}),
          ...(params.audio && typeof params.audio === 'object'
            ? { audio: { ...p.audio, ...(params.audio as Partial<AudioSettings>) } }
            : {}),
          ...(params.inPointMs !== undefined ? { inPointMs: params.inPointMs as number | null } : {}),
          ...(params.outPointMs !== undefined ? { outPointMs: params.outPointMs as number | null } : {}),
        };
      }, true);

      const updated = useEditorStore.getState().project!;
      return {
        ok: true,
        name: updated.name,
        durationMs: getSequenceDurationMs(updated),
        counts: {
          clips: updated.clips.length,
          trimRegions: updated.trimRegions.length,
          speedRegions: updated.speedRegions.length,
          zoomRegions: updated.zoomRegions.length,
          annotations: updated.annotations.length,
        },
      };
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

    case 'update_cursor':
      st.updateCursor(params as Partial<CursorSettings>);
      return { cursor: useEditorStore.getState().project?.cursor };

    case 'set_in_out_range': {
      if (params.clear) {
        st.clearInOut();
      } else {
        if (params.inPointMs !== undefined) {
          st.setInPoint(params.inPointMs === null ? null : Number(params.inPointMs));
        }
        if (params.outPointMs !== undefined) {
          st.setOutPoint(params.outPointMs === null ? null : Number(params.outPointMs));
        }
      }
      const next = useEditorStore.getState().project;
      return {
        inPointMs: next?.inPointMs ?? null,
        outPointMs: next?.outPointMs ?? null,
      };
    }

    case 'set_captions': {
      const settingsPatch: Partial<CaptionSettings> = {};
      if (params.enabled !== undefined) settingsPatch.enabled = Boolean(params.enabled);
      if (params.fontSize !== undefined) settingsPatch.fontSize = Number(params.fontSize);
      if (params.animation !== undefined) settingsPatch.animation = params.animation as CaptionSettings['animation'];
      if (params.textColor !== undefined) settingsPatch.textColor = String(params.textColor);
      if (params.highlightColor !== undefined) settingsPatch.highlightColor = String(params.highlightColor);
      if (params.backgroundColor !== undefined) settingsPatch.backgroundColor = String(params.backgroundColor);
      if (params.bottomOffset !== undefined) settingsPatch.bottomOffset = Number(params.bottomOffset);
      if (Object.keys(settingsPatch).length > 0) {
        st.updateCaptions(settingsPatch);
      }
      if (Array.isArray(params.cues)) {
        const cleanCues: CaptionCue[] = (params.cues as Array<Partial<CaptionCue>>).map((c, idx) => ({
          id: c.id || makeBatchId(`cue${idx}`),
          startMs: Math.max(0, Number(c.startMs ?? 0)),
          endMs: Math.max(100, Number(c.endMs ?? 1000)),
          text: String(c.text || ''),
          words: Array.isArray(c.words) ? c.words : undefined,
          deleted: Boolean(c.deleted),
        }));
        st.setCaptionCues(cleanCues);
      }
      const next = useEditorStore.getState().project;
      return {
        captions: next?.captions,
        captionCount: next?.captionCues.length ?? 0,
      };
    }

    case 'update_audio_settings':
      st.updateAudio(params as Partial<AudioSettings>);
      return { audio: useEditorStore.getState().project?.audio };

    case 'capture_preview_frame': {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('Preview canvas is not mounted');
      if (params.timeMs !== undefined) {
        const targetMs = Number(params.timeMs);
        st.setCurrentTimeMs(targetMs);
        // Wait for the backing <video> element to settle seek + 2 RAF frames so
        // capture_preview_frame never snapshots a stale frame on long H.264 recordings.
        const deadline = performance.now() + 1600;
        await new Promise((r) => setTimeout(r, 40));
        while (performance.now() < deadline) {
          const videos = Array.from(document.querySelectorAll('video')).filter((v) => Boolean(v.src));
          const allSettled = videos.every((v) => !v.seeking && v.readyState >= 2);
          if (allSettled) break;
          await new Promise((r) => setTimeout(r, 35));
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width: canvas.width,
        height: canvas.height,
        timeMs: useEditorStore.getState().currentTimeMs,
      };
    }

    case 'probe_export_size': {
      if (typeof window.recodme.probeExportSize !== 'function') {
        throw new Error('probeExportSize IPC is unavailable');
      }
      const format = (params.format === 'gif' ? 'gif' : 'mp4') as 'mp4' | 'gif';
      const resolution = (String(params.resolution || '1080p') as ExportResolutionPreset);
      const aspect = (String(params.aspectRatio || proj.beautification.aspectRatio) as AspectRatioPreset);
      const fps = (Number(params.fps) === 60 ? 60 : 30) as 30 | 60;
      const quality = (
        params.quality === 'standard' || params.quality === 'studio' ? params.quality : 'high'
      ) as 'standard' | 'high' | 'studio';
      const useInOutRange = Boolean(params.useInOutRange ?? false);
      const dims = computeOutputDimensions(aspect, resolution, proj.media.width, proj.media.height);

      let targetBitrateMbps =
        params.targetBitrateMbps !== undefined ? Number(params.targetBitrateMbps) : undefined;
      let audioBitrateKbps = (
        params.audioBitrateKbps === 96 ||
        params.audioBitrateKbps === 128 ||
        params.audioBitrateKbps === 192 ||
        params.audioBitrateKbps === 256
          ? params.audioBitrateKbps
          : 192
      ) as 96 | 128 | 192 | 256;

      if (params.targetSizeMb !== undefined && targetBitrateMbps === undefined && format === 'mp4') {
        const spans = planEdits(proj, { useInOutRange });
        const durSec = Math.max(0.25, spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0));
        const fit = computeAutoFitBitrate(
          Number(params.targetSizeMb),
          durSec,
          params.audioBitrateKbps !== undefined ? audioBitrateKbps : undefined
        );
        targetBitrateMbps = fit.targetBitrateMbps;
        audioBitrateKbps = fit.audioBitrateKbps;
      }

      const probe = await window.recodme.probeExportSize({
        project: proj,
        width: dims.width,
        height: dims.height,
        fps,
        quality,
        format,
        targetBitrateMbps,
        audioBitrateKbps,
        useInOutRange,
      });
      return {
        ...probe,
        width: dims.width,
        height: dims.height,
        targetBitrateMbps,
        audioBitrateKbps,
      };
    }

    case 'export_video': {
      const format = (params.format === 'gif' ? 'gif' : 'mp4') as 'mp4' | 'gif';
      const resolution = (String(params.resolution || 'native') as ExportResolutionPreset);
      const aspectRatios: AspectRatioPreset[] =
        Array.isArray(params.aspectRatios) && params.aspectRatios.length
          ? (params.aspectRatios as AspectRatioPreset[])
          : [proj.beautification.aspectRatio];
      const fps = (Number(params.fps) === 60 ? 60 : 30) as 30 | 60;
      let quality = (
        params.quality === 'standard' || params.quality === 'studio' ? params.quality : 'high'
      ) as 'standard' | 'high' | 'studio';
      const copyToClipboard = Boolean(params.copyToClipboard ?? false);
      const useInOutRange = Boolean(params.useInOutRange ?? false);

      let targetBitrateMbps =
        params.targetBitrateMbps !== undefined ? Number(params.targetBitrateMbps) : undefined;
      let audioBitrateKbps = (
        params.audioBitrateKbps === 96 ||
        params.audioBitrateKbps === 128 ||
        params.audioBitrateKbps === 192 ||
        params.audioBitrateKbps === 256
          ? params.audioBitrateKbps
          : undefined
      ) as 96 | 128 | 192 | 256 | undefined;

      const currentProj = useEditorStore.getState().project!;
      if (params.targetSizeMb !== undefined && targetBitrateMbps === undefined && format === 'mp4') {
        const spans = planEdits(currentProj, { useInOutRange });
        const durSec = Math.max(0.25, spans.reduce((acc, s) => acc + (s.to - s.from) / s.rate / 1000, 0));
        const fit = computeAutoFitBitrate(Number(params.targetSizeMb), durSec, audioBitrateKbps);
        targetBitrateMbps = fit.targetBitrateMbps;
        audioBitrateKbps = fit.audioBitrateKbps;
        if (fit.targetBitrateMbps < 5) quality = 'standard';
      }

      let lastProgress: unknown = null;
      const outputs = await runStudioExport(
        currentProj,
        {
          projectId: currentProj.id,
          format,
          aspectRatios,
          resolution,
          fps,
          quality,
          copyToClipboard,
          targetBitrateMbps,
          audioBitrateKbps,
          useInOutRange,
        },
        (p) => {
          lastProgress = p;
        },
        { cancelled: false }
      );
      return { outputPaths: outputs, targetBitrateMbps, audioBitrateKbps, progress: lastProgress };
    }

    default:
      throw new Error(`Unknown renderer MCP method: ${method}`);
  }
}
