import type { RecodmeProject } from './types';

export interface EditSpan {
  timeline: number;
  from: number;
  to: number;
  rate: number;
  muted: boolean;
}

// The same ordered half-open intervals drive both frame sampling and audio muxing.
export function planEdits(
  project: Pick<RecodmeProject, 'media' | 'clips' | 'trimRegions' | 'speedRegions' | 'inPointMs' | 'outPointMs'>,
  options?: { useInOutRange?: boolean }
): EditSpan[] {
  const spans: EditSpan[] = [];
  let offset = 0;
  const speeds = project.speedRegions || [];
  const cuts = project.trimRegions || [];
  const rangeStart =
    options?.useInOutRange && typeof project.inPointMs === 'number' && project.inPointMs >= 0
      ? project.inPointMs
      : 0;
  const rangeEnd =
    options?.useInOutRange &&
    typeof project.outPointMs === 'number' &&
    project.outPointMs > rangeStart + 100
      ? project.outPointMs
      : Infinity;
  const rangeEdges = [
    ...(rangeStart > 0 ? [rangeStart] : []),
    ...(Number.isFinite(rangeEnd) ? [rangeEnd] : []),
  ];
  const edges = [...new Set([...[...speeds, ...cuts].flatMap(s => [s.startMs, s.endMs]), ...rangeEdges])].sort((a,b) => a-b);
  const clips = project.clips?.length ? project.clips : [{sourceStartMs:0,sourceEndMs:project.media.durationMs,muted:false}];
  for (const clip of clips) {
    const end = offset + clip.sourceEndMs - clip.sourceStartMs;
    if (!Number.isFinite(end) || end <= offset) throw new Error('Invalid clip bounds');
    let t = offset;
    for (const next of [...edges.filter(e => e > offset && e < end),end]) {
      const inRange = t >= rangeStart && next <= rangeEnd;
      const speed = speeds.find(s => t >= s.startMs && t < s.endMs);
      if (inRange && !cuts.some(c => t >= c.startMs && t < c.endMs)) {
        const rate = Math.max(0.25, Math.min(8, speed?.rate || 1));
        spans.push({timeline:t,from:clip.sourceStartMs + t - offset, to:clip.sourceStartMs + next - offset, rate, muted:Boolean(clip.muted || speed?.muteAudio)});
      }
      t = next;
    }
    offset = end;
  }
  if (!spans.length) throw new Error('Nothing to export. Restore at least one section.');
  return spans;
}

export function audioEdits(input: string, tag: string, spans: EditSpan[]): string[] {
  const filters: string[] = [];
  const last = Math.max(...spans.map(s => s.to));
  const split = spans.map((_,i) => '['+tag+'in'+i+']');
  filters.push(input + 'aresample=48000,apad=whole_dur=' + last/1000 + ',asplit=' + spans.length + split.join(''));
  const segments = spans.map(({from,to,rate,muted},i) => {
    const label = '[' + tag + 'out' + i + ']';
    const duration = ((to-from)/rate/1000).toFixed(8);
    const chain = ['atrim=start='+from/1000+':end='+to/1000, 'asetpts=PTS-STARTPTS'];
    if (muted) chain.push('volume=0');
    if (rate !== 1) {
      while (rate < 0.5) { chain.push('atempo=0.5'); rate *= 2; }
      while (rate > 2) { chain.push('atempo=2'); rate /= 2; }
      chain.push('atempo='+rate);
    }
    chain.push('apad=whole_dur='+duration, 'atrim=duration='+duration, 'asetpts=N/SR/TB');
    filters.push(split[i] + chain.join(',') + label);
    return label;
  });
  filters.push(segments.join('')+'concat=n='+segments.length+':v=0:a=1['+tag+']');
  return filters;
}
