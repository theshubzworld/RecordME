import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveFfmpegPath } from './ffmpeg';
import type { CaptionCue, CaptionWord, GroqTranscribeRequest, GroqTranscribeResult } from '../shared/types';

const execFileAsync = promisify(execFile);

const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_UPLOAD_BYTES = 24 * 1024 * 1024; // 24 MB safe ceiling below Groq's 25 MB limit

interface GroqWordItem {
  word?: string;
  start?: number;
  end?: number;
}

interface GroqSegmentItem {
  id?: number;
  start?: number;
  end?: number;
  text?: string;
}

interface GroqVerboseResponse {
  text?: string;
  language?: string;
  duration?: number;
  words?: GroqWordItem[];
  segments?: GroqSegmentItem[];
  error?: { message?: string };
}

/**
 * Groups word-level timestamps into crisp, rhythmic subtitle / lyric cues
 * (ideal for 9:16 vertical reels, karaoke word pop, and song lyrics).
 */
export function buildCaptionCuesFromGroq(
  data: GroqVerboseResponse,
  maxWordsPerCue = 5
): CaptionCue[] {
  const maxW = Math.max(2, Math.min(12, Math.round(maxWordsPerCue)));
  const rawWords: CaptionWord[] = (data.words || [])
    .map((w) => ({
      word: String(w.word || '').trim(),
      startMs: Math.max(0, Math.round(Number(w.start || 0) * 1000)),
      endMs: Math.max(0, Math.round(Number(w.end || 0) * 1000)),
    }))
    .filter((w) => w.word.length > 0);

  if (rawWords.length > 0) {
    const cues: CaptionCue[] = [];
    let bucket: CaptionWord[] = [];

    const flush = () => {
      if (bucket.length === 0) return;
      const startMs = bucket[0].startMs;
      const last = bucket[bucket.length - 1];
      const endMs = Math.max(startMs + 280, last.endMs);
      const text = bucket.map((w) => w.word).join(' ').replace(/\s+([,.;!?])/g, '$1').trim();
      if (text) {
        cues.push({
          id: `groq-cue-${cues.length}-${startMs}`,
          startMs,
          endMs,
          text,
          words: bucket.map((w) => ({
            word: w.word,
            startMs: w.startMs,
            endMs: Math.max(w.startMs + 80, w.endMs),
          })),
        });
      }
      bucket = [];
    };

    for (let i = 0; i < rawWords.length; i++) {
      const cur = rawWords[i];
      const prev = bucket[bucket.length - 1];
      const gapMs = prev ? cur.startMs - prev.endMs : 0;
      const spanMs = bucket.length > 0 ? cur.endMs - bucket[0].startMs : 0;
      const prevEndsSentence = prev ? /[.!?।|]$/.test(prev.word) : false;
      const prevHasClauseBreak = prev ? /[,;:]$/.test(prev.word) && bucket.length >= 3 : false;

      if (
        bucket.length > 0 &&
        (bucket.length >= maxW ||
          gapMs > 480 ||
          spanMs > 3400 ||
          prevEndsSentence ||
          prevHasClauseBreak)
      ) {
        flush();
      }
      bucket.push(cur);
    }
    flush();
    return cues;
  }

  // Fallback to segment-level timestamps if Groq didn't return word timings
  const segments = data.segments || [];
  if (segments.length > 0) {
    return segments
      .map((seg, idx): CaptionCue | null => {
        const text = String(seg.text || '').trim();
        if (!text) return null;
        const startMs = Math.max(0, Math.round(Number(seg.start || 0) * 1000));
        const endMs = Math.max(startMs + 400, Math.round(Number(seg.end || 0) * 1000));
        const parts = text.split(/\s+/).filter(Boolean);
        const step = (endMs - startMs) / Math.max(1, parts.length);
        return {
          id: `groq-seg-${idx}-${startMs}`,
          startMs,
          endMs,
          text,
          words: parts.map((word, wIdx) => ({
            word,
            startMs: Math.round(startMs + wIdx * step),
            endMs: Math.round(startMs + (wIdx + 1) * step),
          })),
        };
      })
      .filter((c): c is CaptionCue => Boolean(c));
  }

  return [];
}

/**
 * Formats CaptionCues as a standard SubRip (.srt) file string.
 */
export function formatCuesAsSrt(cues: CaptionCue[]): string {
  const fmt = (ms: number) => {
    const clamped = Math.max(0, Math.round(ms));
    const h = Math.floor(clamped / 3600000);
    const m = Math.floor((clamped % 3600000) / 60000);
    const s = Math.floor((clamped % 60000) / 1000);
    const rem = clamped % 1000;
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(rem, 3)}`;
  };
  return cues
    .filter((c) => !c.deleted && c.text.trim())
    .map((c, idx) => `${idx + 1}\n${fmt(c.startMs)} --> ${fmt(c.endMs)}\n${c.text.trim()}\n`)
    .join('\n');
}

async function extractCompactMp3(audioPath: string, bitrateKbps: number): Promise<string> {
  const ffmpeg = resolveFfmpegPath();
  const outMp3 = path.join(os.tmpdir(), `recodme-groq-${Date.now()}-${bitrateKbps}k.mp3`);
  await execFileAsync(ffmpeg, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    audioPath,
    '-vn',
    '-ar',
    '16000',
    '-ac',
    '1',
    '-b:a',
    `${bitrateKbps}k`,
    outMp3,
  ]);
  return outMp3;
}

export async function runGroqWhisper(
  req: GroqTranscribeRequest,
  fallbackApiKey: string
): Promise<GroqTranscribeResult> {
  const t0 = Date.now();
  const apiKey = (req.apiKey || fallbackApiKey || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      cues: [],
      elapsedMs: Date.now() - t0,
      error: 'Enter your Groq API key first (free at console.groq.com/keys).',
    };
  }
  if (!req.audioPath || !fs.existsSync(req.audioPath)) {
    return {
      ok: false,
      cues: [],
      elapsedMs: Date.now() - t0,
      error: 'Audio source file was not found on disk.',
    };
  }

  let mp3Path: string | null = null;
  try {
    // 1. Extract lightweight 16kHz mono MP3 so upload takes < 0.3s and fits Groq's 25MB limit
    mp3Path = await extractCompactMp3(req.audioPath, 64);
    if (!fs.existsSync(mp3Path) || fs.statSync(mp3Path).size < 256) {
      throw new Error('No audio track found in the selected video/audio file.');
    }
    if (fs.statSync(mp3Path).size > MAX_UPLOAD_BYTES) {
      fs.rmSync(mp3Path, { force: true });
      mp3Path = await extractCompactMp3(req.audioPath, 32);
    }
    if (fs.statSync(mp3Path).size > MAX_UPLOAD_BYTES) {
      throw new Error('Extracted audio exceeds Groq 25 MB single-request limit. Trim the clip or split first.');
    }

    const audioBytes = fs.readFileSync(mp3Path);
    const form = new FormData();
    form.append('file', new Blob([audioBytes], { type: 'audio/mpeg' }), 'audio.mp3');
    form.append('model', req.model || 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    form.append('temperature', '0');

    if (req.language && req.language !== 'auto') {
      form.append('language', req.language);
    }
    if (req.prompt && req.prompt.trim()) {
      form.append('prompt', req.prompt.trim().slice(0, 800));
    }

    const resp = await fetch(GROQ_TRANSCRIPTIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    const rawText = await resp.text();
    let parsed: GroqVerboseResponse = {};
    try {
      parsed = JSON.parse(rawText) as GroqVerboseResponse;
    } catch {
      // non-json error body
    }

    if (!resp.ok) {
      const apiMsg = parsed?.error?.message || rawText.slice(0, 220) || `HTTP ${resp.status}`;
      const friendly =
        resp.status === 401
          ? 'Invalid Groq API key (401). Check your key at console.groq.com/keys.'
          : resp.status === 429
            ? `Groq rate limit reached (429): ${apiMsg}`
            : `Groq Whisper error (${resp.status}): ${apiMsg}`;
      return {
        ok: false,
        cues: [],
        elapsedMs: Date.now() - t0,
        error: friendly,
      };
    }

    const cues = buildCaptionCuesFromGroq(parsed, req.maxWordsPerCue ?? 5);
    if (cues.length === 0) {
      return {
        ok: false,
        cues: [],
        detectedLanguage: parsed.language,
        elapsedMs: Date.now() - t0,
        error: 'Groq Whisper found no speech or lyrics in this audio track.',
      };
    }

    return {
      ok: true,
      cues,
      detectedLanguage: parsed.language,
      elapsedMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      ok: false,
      cues: [],
      elapsedMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (mp3Path) fs.rmSync(mp3Path, { force: true });
  }
}
