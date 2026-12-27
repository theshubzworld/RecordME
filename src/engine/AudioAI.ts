import type { RecordingTelemetry, SpeedRegion, TrimRegion, ZoomRegion } from '../../shared/types';

// Analyze sources independently and keep only the silent intervals they share.
// Clip edits are in timeline coordinates, but decoded audio is in source time.
export function sharedSilences(lists: TrimRegion[][], clips: { sourceStartMs:number; sourceEndMs:number }[]) {
  let common = lists[0] || [];
  for (const other of lists.slice(1)) {
    const matches: TrimRegion[] = [];
    let j = 0;
    for (const region of common) {
      while (j < other.length && other[j].endMs <= region.startMs) j++;
      for (let i=j; i < other.length && other[i].startMs < region.endMs; i++) {
        const startMs = Math.max(region.startMs, other[i].startMs);
        const endMs = Math.min(region.endMs, other[i].endMs);
        if (endMs > startMs) matches.push({...region, startMs, endMs});
      }
    }
    common = matches;
  }
  const output: TrimRegion[] = [];
  let offset = 0;
  for (const clip of clips) {
    for (const region of common) {
      const startMs = offset + Math.max(0, region.startMs - clip.sourceStartMs);
      const endMs = offset + Math.min(clip.sourceEndMs, region.endMs) - clip.sourceStartMs;
      if (endMs - startMs >= 250)
        output.push({id:'trim-silence-'+startMs+'-'+output.length, startMs, endMs, reason:'silence'});
    }
    offset += clip.sourceEndMs - clip.sourceStartMs;
  }
  return output;
}

export interface SilenceDetectionResult {
  trimRegions: TrimRegion[];
  totalRemovedMs: number;
  waveformPeaks: number[];
}

/**
 * Client-side Voice Activity Detection (VAD) using WebAudio RMS envelope.
 * Scans a recorded audio/video URL, extracts waveform peaks, and detects silent stretches
 * cleanly with safety margins so spoken words never clip.
 */
export async function analyzeAudioForSilences(
  mediaUrl: string,
  options: {
    thresholdDb?: number;
    minSilenceMs?: number;
    paddingMs?: number;
  } = {}
): Promise<SilenceDetectionResult> {
  const thresholdDb = options.thresholdDb ?? -38;
  const minSilenceMs = options.minSilenceMs ?? 650;
  const paddingMs = options.paddingMs ?? 120;

  const response = await fetch(mediaUrl);
  const arrayBuf = await response.arrayBuffer();
  const audioCtx = new AudioContext();
  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuf);
    // Speech on either channel must prevent a cut.
    const channel = audioBuffer.getChannelData(0);
    for (let i = 1; i < audioBuffer.numberOfChannels; i++) {
      const other = audioBuffer.getChannelData(i);
      for (let j = 0; j < channel.length; j++)
        if (Math.abs(other[j]) > Math.abs(channel[j])) channel[j] = other[j];
    }
    const sampleRate = audioBuffer.sampleRate;
    const totalMs = audioBuffer.duration * 1000;

    // 1. Waveform peaks (180 buckets for crisp timeline visualization)
    const bucketCount = 180;
    const bucketSamples = Math.max(1, Math.floor(channel.length / bucketCount));
    const waveformPeaks: number[] = [];
    for (let b = 0; b < bucketCount; b++) {
      let peak = 0;
      const start = b * bucketSamples;
      const end = Math.min(channel.length, start + bucketSamples);
      for (let i = start; i < end; i += 4) {
        const v = Math.abs(channel[i]);
        if (v > peak) peak = v;
      }
      waveformPeaks.push(peak);
    }

    // 2. RMS silence scan in 25ms windows
    const windowMs = 25;
    const winSamples = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
    const thresholdAmp = Math.pow(10, thresholdDb / 20);

    const trimRegions: TrimRegion[] = [];
    let silenceStartMs: number | null = null;

    for (let pos = 0; pos < channel.length; pos += winSamples) {
      const end = Math.min(channel.length, pos + winSamples);
      let sumSq = 0;
      for (let i = pos; i < end; i++) {
        sumSq += channel[i] * channel[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - pos));
      const tMs = (pos / sampleRate) * 1000;

      if (rms < thresholdAmp) {
        if (silenceStartMs === null) silenceStartMs = tMs;
      } else if (silenceStartMs !== null) {
        const span = tMs - silenceStartMs;
        if (span >= minSilenceMs) {
          const s = Math.round(silenceStartMs + paddingMs);
          const e = Math.round(tMs - paddingMs);
          if (e - s >= 250) {
            trimRegions.push({
              id: `trim-silence-${s}-${trimRegions.length}`,
              startMs: s,
              endMs: e,
              reason: 'silence',
            });
          }
        }
        silenceStartMs = null;
      }
    }

    if (silenceStartMs !== null && totalMs - silenceStartMs >= minSilenceMs) {
      const s = Math.round(silenceStartMs + paddingMs);
      const e = Math.round(totalMs);
      if (e - s >= 250) {
        trimRegions.push({
          id: `trim-silence-${s}-${trimRegions.length}`,
          startMs: s,
          endMs: e,
          reason: 'silence',
        });
      }
    }

    const totalRemovedMs = trimRegions.reduce((acc, r) => acc + (r.endMs - r.startMs), 0);
    return { trimRegions, totalRemovedMs, waveformPeaks };
  } finally {
    await audioCtx.close();
  }
}

/**
 * Smart Zoom Suggestions from recorded click clusters & cursor dwell points.
 */
export function generateSmartZooms(telemetry: RecordingTelemetry, durationMs: number): ZoomRegion[] {
  const clicks = telemetry.clicks.filter((c) => c.kind === 'down');
  const isEdge = (x: number, y: number) => x < 0.03 || x > 0.97 || y < 0.03 || y > 0.96;

  type Cluster = {
    startMs: number;
    endMs: number;
    sumX: number;
    sumY: number;
    count: number;
    allEdge: boolean;
  };
  const clusters: Cluster[] = [];
  for (const click of clicks) {
    const startMs = Math.max(0, click.t - 320);
    const endMs = Math.min(durationMs, click.t + 1900);
    const edge = isEdge(click.x, click.y);
    const prev = clusters[clusters.length - 1];
    if (prev && startMs < prev.endMs + 750) {
      prev.endMs = Math.min(durationMs, Math.max(prev.endMs, endMs));
      prev.sumX += click.x;
      prev.sumY += click.y;
      prev.count += 1;
      prev.allEdge = prev.allEdge && edge;
      continue;
    }
    clusters.push({ startMs, endMs, sumX: click.x, sumY: click.y, count: 1, allEdge: edge });
  }

  const meaningful = clusters.filter((c) => !(c.count === 1 && c.allEdge));
  const pool = meaningful.length > 0 ? meaningful : clusters;
  const maxZooms = Math.min(60, Math.max(16, Math.round(durationMs / 18000)));
  let selected = pool;
  if (pool.length > maxZooms) {
    selected = [];
    const bucketMs = durationMs / maxZooms;
    for (let b = 0; b < maxZooms; b++) {
      const bStart = b * bucketMs;
      const bEnd = (b + 1) * bucketMs;
      const inBucket = pool.filter((c) => c.startMs >= bStart && c.startMs < bEnd);
      if (inBucket.length === 0) continue;
      inBucket.sort((a, z) => z.count - a.count || (z.endMs - z.startMs) - (a.endMs - a.startMs));
      selected.push(inBucket[0]);
    }
    selected.sort((a, b) => a.startMs - b.startMs);
  }

  const zooms: ZoomRegion[] = selected.map((c, idx) => ({
    id: `zoom-smart-${Math.round(c.startMs)}-${idx}`,
    startMs: c.startMs,
    endMs: c.endMs,
    scale: 1.8,
    focusX: Math.max(0.05, Math.min(0.95, c.sumX / c.count)),
    focusY: Math.max(0.05, Math.min(0.95, c.sumY / c.count)),
    mode: 'auto',
    easing: 'smooth',
    inDurationMs: 400,
    outDurationMs: 440,
    followCursor: true,
  }));

  // Fallback dwell detection when no clicks were captured
  let lastEnd = -1000;
  if (zooms.length === 0 && telemetry.cursor.length > 20) {
    let dwellStart = telemetry.cursor[0];
    for (let i = 1; i < telemetry.cursor.length; i++) {
      const s = telemetry.cursor[i];
      const dist = Math.hypot(s.x - dwellStart.x, s.y - dwellStart.y);
      if (dist > 0.05) {
        const dwellDur = s.t - dwellStart.t;
        if (dwellDur >= 1400 && dwellStart.t > lastEnd + 1000) {
          zooms.push({
            id: `zoom-dwell-${dwellStart.t}-${zooms.length}`,
            startMs: Math.max(0, dwellStart.t - 200),
            endMs: Math.min(durationMs, s.t + 400),
            scale: 1.65,
            focusX: dwellStart.x,
            focusY: dwellStart.y,
            mode: 'auto',
            easing: 'glide',
            inDurationMs: 420,
            outDurationMs: 460,
            followCursor: true,
          });
          lastEnd = s.t + 400;
        }
        dwellStart = s;
      }
    }
  }

  return zooms.slice(0, maxZooms);
}

/**
 * Automatic Pacing Improvements: detects long typing stretches or idle gaps
 * and suggests 2x speed-up regions to keep viewer retention tight.
 */
export function generateSmartPacingSpeeds(
  telemetry: RecordingTelemetry,
  durationMs: number
): SpeedRegion[] {
  const speeds: SpeedRegion[] = [];
  if (telemetry.typingBursts) {
    return telemetry.typingBursts.map(({startMs,endMs},i) => ({
      id:'speed-typing-'+startMs+'-'+i, startMs, endMs: Math.min(durationMs,endMs+250), rate:2,
    }));
  }
  const keys = telemetry.keys.filter((k) => !k.isShortcut);
  if (keys.length < 8) return speeds;

  let burstStart = keys[0].t;
  let prevT = keys[0].t;
  let count = 1;

  for (let i = 1; i < keys.length; i++) {
    const k = keys[i];
    if (k.t - prevT <= 550) {
      count++;
      prevT = k.t;
    } else {
      if (count >= 10 && prevT - burstStart >= 2200) {
        speeds.push({
          id: `speed-typing-${burstStart}-${speeds.length}`,
          startMs: burstStart,
          endMs: Math.min(durationMs, prevT + 250),
          rate: 2.0,
        });
      }
      burstStart = k.t;
      prevT = k.t;
      count = 1;
    }
  }
  if (count >= 10 && prevT - burstStart >= 2200) {
    speeds.push({
      id: `speed-typing-${burstStart}-${speeds.length}`,
      startMs: burstStart,
      endMs: Math.min(durationMs, prevT + 250),
      rate: 2.0,
    });
  }
  return speeds;
}
