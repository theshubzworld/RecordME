#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { version } from '../package.json';

interface BridgeInfo {
  host: string;
  port: number;
  token: string;
  pid?: number;
  version?: string;
}

function candidateBridgePaths(): string[] {
  const list: string[] = [];
  if (process.env.RECORDME_BRIDGE_FILE) list.push(process.env.RECORDME_BRIDGE_FILE);
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    list.push(path.join(appData, 'Recordme', 'mcp-bridge.json'));
    list.push(path.join(appData, 'recordme', 'mcp-bridge.json'));
  } else if (process.platform === 'darwin') {
    list.push(path.join(os.homedir(), 'Library', 'Application Support', 'Recordme', 'mcp-bridge.json'));
  } else {
    const cfg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    list.push(path.join(cfg, 'Recordme', 'mcp-bridge.json'));
  }
  return list;
}

function loadBridgeInfo(): BridgeInfo {
  for (const p of candidateBridgePaths()) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<BridgeInfo>;
        if (parsed.port && parsed.token) {
          return {
            host: parsed.host || '127.0.0.1',
            port: parsed.port,
            token: parsed.token,
            pid: parsed.pid,
            version: parsed.version,
          };
        }
      }
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    'Recordme is not running (or the MCP Bridge is disabled). Launch Recordme on your desktop first.'
  );
}

function callBridge(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const info = loadBridgeInfo();
  const payload = JSON.stringify({ method, params });

  const timeout =
    method === 'export_video'
      ? 600_000
      : method === 'inspect_video_frames' || method === 'analyze_recording' || method === 'probe_export_size'
        ? 120_000
        : 60_000;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: info.host,
        port: info.port,
        path: '/rpc',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: `Bearer ${info.token}`,
        },
        timeout,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed = JSON.parse(text) as { ok?: boolean; data?: unknown; error?: string };
            if (!parsed.ok) {
              reject(new Error(parsed.error || `Recordme returned HTTP ${res.statusCode}`));
              return;
            }
            resolve(parsed.data);
          } catch {
            reject(new Error(`Invalid JSON from Recordme bridge (HTTP ${res.statusCode})`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Recordme MCP request "${method}" timed out`));
    });
    req.on('error', (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

function okJson(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

const server = new McpServer({
  name: 'recordme',
  version,
});

// 1. Studio Status & Project Management
server.tool(
  'get_studio_status',
  'Check Recordme Studio status, version, active recording phase, and detected hardware encoder.',
  {},
  async () => okJson(await callBridge('get_studio_status'))
);

server.tool('list_projects', 'List all saved Recordme video projects.', {}, async () =>
  okJson(await callBridge('list_projects'))
);

server.tool('list_screenshots', 'List all saved Recordme screenshots.', {}, async () =>
  okJson(await callBridge('list_screenshots'))
);

server.tool('list_capture_sources', 'List available Windows displays and capture sources.', {}, async () =>
  okJson(await callBridge('list_capture_sources'))
);

server.tool(
  'open_project',
  'Open a Recordme video project in Studio by folderPath.',
  { folderPath: z.string().describe('Absolute folder path of the Recordme project') },
  async ({ folderPath }) => okJson(await callBridge('open_project', { folderPath }))
);

server.tool(
  'duplicate_project',
  'Safely duplicate a Recordme project (defaulting to the currently open project) and optionally open the duplicate in Studio.',
  {
    folderPath: z.string().optional().describe('Optional project folderPath; defaults to currently open project'),
    open: z.boolean().optional().describe('Whether to open the duplicated project in Studio (default true)'),
  },
  async (params) => okJson(await callBridge('duplicate_project', params))
);

server.tool(
  'rename_project',
  'Rename the currently open Recordme project and persist the change immediately.',
  { name: z.string().min(1).describe('New display name for the project') },
  async ({ name }) => okJson(await callBridge('rename_project', { name }))
);

server.tool(
  'get_project_state',
  'Inspect the currently open Recordme project (clips, trims, speed regions, zooms, annotations, beautification, cursor, captions, audio, in/out range).',
  {},
  async () => okJson(await callBridge('get_project_state'))
);

server.tool('save_project', 'Immediately save the currently open project to disk.', {}, async () =>
  okJson(await callBridge('save_project'))
);

// 2. Capture, Vision & Analysis
server.tool(
  'start_recording',
  'Start an instant screen recording (or region recording) in Recordme.',
  {
    region: z
      .object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        viewportWidth: z.number(),
        viewportHeight: z.number(),
        displayId: z.number(),
        scaleFactor: z.number().optional(),
      })
      .optional(),
  },
  async (params) => okJson(await callBridge('start_recording', params))
);

server.tool('stop_recording', 'Stop the active Recordme recording and open it in Studio.', {}, async () =>
  okJson(await callBridge('stop_recording'))
);

server.tool(
  'capture_screenshot',
  'Capture a full-screen screenshot in Recordme and return its saved file path.',
  { displayId: z.number().optional() },
  async (params) => okJson(await callBridge('capture_screenshot', params))
);

server.tool(
  'extract_ocr_text',
  'Run offline Windows OCR on an existing PNG/JPG image file path.',
  { imagePath: z.string().describe('Absolute path to a local PNG/JPG image') },
  async ({ imagePath }) => okJson(await callBridge('extract_ocr_text', { imagePath }))
);

server.tool(
  'inspect_video_frames',
  'Extract sampled JPEG frames across a time range of the open project (or any videoPath) so you can visually watch the video and identify exact cut/zoom timestamps.',
  {
    startMs: z.number().optional().describe('Range start in ms (default 0)'),
    endMs: z.number().optional().describe('Range end in ms (default full video duration)'),
    count: z.number().int().min(1).max(12).optional().describe('Number of evenly spaced frames to extract (default 6, max 12)'),
    width: z.number().int().min(320).max(1280).optional().describe('Scaled frame width in pixels (default 960)'),
    videoPath: z.string().optional().describe('Optional explicit video file path'),
    folderPath: z.string().optional().describe('Optional project folderPath'),
  },
  async (params) => {
    const res = (await callBridge('inspect_video_frames', params)) as {
      videoPath: string;
      durationMs: number;
      width: number;
      startMs: number;
      endMs: number;
      frames: Array<{ index: number; timeMs: number; mimeType: 'image/jpeg'; base64: string }>;
    };
    const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [
      {
        type: 'text',
        text: `Extracted ${res.frames.length} frames (${res.width}px wide) from ${res.startMs}ms to ${res.endMs}ms (total ${res.durationMs}ms).`,
      },
    ];
    for (const f of res.frames) {
      const sec = (f.timeMs / 1000).toFixed(2);
      content.push({ type: 'text', text: `Frame #${f.index + 1} @ ${f.timeMs}ms (${sec}s)` });
      content.push({ type: 'image', data: f.base64, mimeType: f.mimeType });
    }
    return { content };
  }
);

server.tool(
  'analyze_recording',
  'Analyze recording telemetry (click clusters & cursor idle stretches) and audio silence ranges so you can plan exact cuts, speed-ups, and zooms in one call.',
  {
    folderPath: z.string().optional().describe('Optional project folderPath; defaults to currently open project'),
    minIdleMs: z.number().min(1000).optional().describe('Minimum cursor-idle duration in ms (default 5000)'),
    minSilenceMs: z.number().min(500).optional().describe('Minimum audio silence duration in ms (default 2500)'),
    silenceNoiseDb: z.number().optional().describe('FFmpeg silencedetect noise floor in dB (default -38)'),
    clusterGapMs: z.number().min(300).optional().describe('Max gap between clicks in the same cluster (default 2000)'),
  },
  async (params) => okJson(await callBridge('analyze_recording', params))
);

// 3. Timeline & Batch Editing
server.tool(
  'split_clip',
  'Split the video clip at a specific timeline timestamp in milliseconds.',
  { timeMs: z.number().describe('Timeline position in milliseconds') },
  async ({ timeMs }) => okJson(await callBridge('split_clip', { timeMs }))
);

server.tool(
  'trim_clip',
  'Trim a clip directly (by sourceStartMs/sourceEndMs, or trimStartToMs/trimEndToMs at playhead).',
  {
    clipId: z.string().optional(),
    sourceStartMs: z.number().optional(),
    sourceEndMs: z.number().optional(),
    trimStartToMs: z.number().optional(),
    trimEndToMs: z.number().optional(),
    muted: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('trim_clip', params))
);

server.tool(
  'add_trim_cut',
  'Add a cut segment (non-destructive or ripple-deleted if applyRipple=true).',
  {
    startMs: z.number(),
    endMs: z.number(),
    applyRipple: z.boolean().optional().describe('If true, immediately splits and removes the cut range from clips'),
  },
  async (params) => okJson(await callBridge('add_trim_cut', params))
);

server.tool(
  'add_speed_region',
  'Add a custom speed region (0.25x to 8x) on the timeline, optionally muting audio during the fast-forward.',
  {
    startMs: z.number(),
    endMs: z.number(),
    rate: z.number().min(0.25).max(8).describe('Playback speed multiplier (0.25 to 8.0)'),
    muteAudio: z.boolean().optional().describe('Silence audio during this fast-forwarded segment'),
  },
  async (params) => okJson(await callBridge('add_speed_region', params))
);

server.tool(
  'update_speed_region',
  'Update an existing speed region rate, bounds (0.25x to 8x), or muteAudio flag.',
  {
    id: z.string(),
    startMs: z.number().optional(),
    endMs: z.number().optional(),
    rate: z.number().min(0.25).max(8).optional(),
    muteAudio: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('update_speed_region', params))
);

server.tool(
  'add_zoom',
  'Add a smooth zoom region at a timestamp and normalized focus point (0..1).',
  {
    timeMs: z.number(),
    endMs: z.number().optional(),
    focusX: z.number().min(0).max(1).optional(),
    focusY: z.number().min(0).max(1).optional(),
    scale: z.number().min(1.2).max(3.5).optional(),
  },
  async (params) => okJson(await callBridge('add_zoom', params))
);

server.tool(
  'add_annotation',
  'Add a blur, text, or arrow annotation on the timeline (with optional styling).',
  {
    type: z.enum(['blur', 'text', 'arrow']),
    timeMs: z.number(),
    endMs: z.number().optional(),
    x: z.number().min(0).max(1).optional(),
    y: z.number().min(0).max(1).optional(),
    width: z.number().min(0.02).max(1).optional(),
    height: z.number().min(0).max(1).optional(),
    text: z.string().optional(),
    color: z.string().optional(),
    backgroundColor: z.string().optional(),
    fontSize: z.number().min(10).max(96).optional(),
    blurStrength: z.number().min(4).max(64).optional(),
    arrowAngle: z.number().optional(),
  },
  async (params) => okJson(await callBridge('add_annotation', params))
);

server.tool(
  'delete_item',
  'Delete a single timeline item (zoom, trim, speed, annotation, or clip) by kind and id.',
  {
    kind: z.enum(['zoom', 'trim', 'speed', 'annotation', 'clip']),
    id: z.string(),
  },
  async (params) => okJson(await callBridge('delete_item', params))
);

server.tool(
  'delete_timeline_items',
  'Delete multiple timeline items at once in a single atomic Undo step.',
  {
    items: z.array(
      z.object({
        kind: z.enum(['zoom', 'trim', 'speed', 'annotation', 'clip', 'webcamScene']),
        id: z.string(),
      })
    ),
  },
  async (params) => okJson(await callBridge('delete_timeline_items', params))
);

server.tool(
  'batch_edit_timeline',
  'Apply an entire edit plan (clear/delete/add trims, speeds, zooms, annotations, clip trim, style, cursor, audio, in/out range, rename) in ONE atomic Undo step.',
  {
    name: z.string().optional(),
    trimMainClip: z
      .object({
        sourceStartMs: z.number().optional(),
        sourceEndMs: z.number().optional(),
      })
      .optional(),
    clearZooms: z.boolean().optional(),
    clearTrims: z.boolean().optional(),
    clearSpeeds: z.boolean().optional(),
    clearAnnotations: z.boolean().optional(),
    deleteItems: z
      .array(
        z.object({
          kind: z.enum(['zoom', 'trim', 'speed', 'annotation', 'clip']),
          id: z.string(),
        })
      )
      .optional(),
    addTrims: z
      .array(
        z.object({
          startMs: z.number(),
          endMs: z.number(),
          reason: z.enum(['manual', 'silence', 'transcript']).optional(),
        })
      )
      .optional(),
    addSpeeds: z
      .array(
        z.object({
          startMs: z.number(),
          endMs: z.number(),
          rate: z.number().min(0.25).max(8),
          muteAudio: z.boolean().optional(),
        })
      )
      .optional(),
    addZooms: z
      .array(
        z.object({
          startMs: z.number(),
          endMs: z.number(),
          focusX: z.number().min(0).max(1),
          focusY: z.number().min(0).max(1),
          scale: z.number().min(1.2).max(3.5).optional(),
          easing: z.enum(['smooth', 'snappy', 'spring', 'glide', 'linear']).optional(),
          inDurationMs: z.number().optional(),
          outDurationMs: z.number().optional(),
          followCursor: z.boolean().optional(),
        })
      )
      .optional(),
    addAnnotations: z
      .array(
        z.object({
          type: z.enum(['blur', 'text', 'arrow']),
          startMs: z.number(),
          endMs: z.number(),
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          width: z.number().min(0.02).max(1),
          height: z.number().min(0.02).max(1),
          text: z.string().optional(),
          color: z.string().optional(),
          backgroundColor: z.string().optional(),
          fontSize: z.number().optional(),
          blurStrength: z.number().optional(),
          arrowAngle: z.number().optional(),
        })
      )
      .optional(),
    beautification: z.record(z.string(), z.unknown()).optional(),
    cursor: z.record(z.string(), z.unknown()).optional(),
    audio: z.record(z.string(), z.unknown()).optional(),
    inPointMs: z.number().nullable().optional(),
    outPointMs: z.number().nullable().optional(),
  },
  async (params) => okJson(await callBridge('batch_edit_timeline', params))
);

server.tool(
  'set_in_out_range',
  'Set or clear the timeline In/Out range markers for range-scoped export.',
  {
    inPointMs: z.number().nullable().optional(),
    outPointMs: z.number().nullable().optional(),
    clear: z.boolean().optional().describe('Set true to clear both In and Out points'),
  },
  async (params) => okJson(await callBridge('set_in_out_range', params))
);

server.tool('undo', 'Undo the last edit in Recordme Studio.', {}, async () =>
  okJson(await callBridge('undo'))
);

server.tool('redo', 'Redo the last undone edit in Recordme Studio.', {}, async () =>
  okJson(await callBridge('redo'))
);

// 4. Polish, Cursor, Captions & Export
server.tool(
  'update_beautification',
  'Update Studio backdrop, padding, borderRadius, aspectRatio, shadowIntensity, or deviceFrame.',
  {
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', 'native']).optional(),
    padding: z.number().min(0).max(180).optional(),
    borderRadius: z.number().min(0).max(48).optional(),
    shadowIntensity: z.number().min(0).max(1).optional(),
    deviceFrame: z.enum(['none', 'macos-dark', 'browser-minimal', 'obsidian-bezel', 'studio-phone']).optional(),
    deviceFrameTitle: z.string().optional(),
    backgroundType: z.enum(['gradient', 'aurora', 'solid', 'image']).optional(),
    gradientId: z.string().optional(),
    solidColor: z.string().optional(),
  },
  async (params) => okJson(await callBridge('update_beautification', params))
);

server.tool(
  'update_cursor',
  'Configure vector cursor visibility, style, size, smoothing, click effects, bounce, and spotlight halo.',
  {
    show: z.boolean().optional(),
    style: z.enum(['macos-arrow', 'minimal-dot', 'studio-ring', 'spotlight-pointer', 'amber-pointer']).optional(),
    size: z.number().min(0.6).max(2.4).optional(),
    smoothing: z.number().min(0).max(1).optional(),
    sway: z.number().min(0).max(1).optional(),
    hideIdleMs: z.number().min(0).optional(),
    clickEffect: z.enum(['none', 'ripple', 'echo', 'spotlight']).optional(),
    clickEffectColor: z.string().optional(),
    clickBounce: z.boolean().optional(),
    spotlightHalo: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('update_cursor', params))
);

server.tool(
  'set_captions',
  'Configure caption styling/visibility and optionally replace caption cues on the currently open project.',
  {
    enabled: z.boolean().optional(),
    fontSize: z.number().min(12).max(96).optional(),
    animation: z.enum(['static', 'pop', 'karaoke', 'highlight', 'reels']).optional(),
    textColor: z.string().optional(),
    highlightColor: z.string().optional(),
    backgroundColor: z.string().optional(),
    bottomOffset: z.number().min(0.04).max(0.28).optional(),
    cues: z
      .array(
        z.object({
          id: z.string().optional(),
          startMs: z.number(),
          endMs: z.number(),
          text: z.string(),
          deleted: z.boolean().optional(),
        })
      )
      .optional(),
  },
  async (params) => okJson(await callBridge('set_captions', params))
);

server.tool(
  'update_audio_settings',
  'Update mic/system volume, mute, noise reduction, voice normalization, or music volume.',
  {
    micVolume: z.number().min(0).max(1.5).optional(),
    systemVolume: z.number().min(0).max(1.5).optional(),
    micMuted: z.boolean().optional(),
    systemMuted: z.boolean().optional(),
    noiseReduction: z.boolean().optional(),
    voiceNormalize: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('update_audio_settings', params))
);

server.tool(
  'capture_preview_frame',
  'Capture the current Studio preview canvas frame as a PNG image.',
  { timeMs: z.number().optional() },
  async (params) => {
    const res = (await callBridge('capture_preview_frame', params)) as {
      dataUrl: string;
      width: number;
      height: number;
      timeMs: number;
    };
    const base64 = res.dataUrl.replace(/^data:image\/png;base64,/, '');
    return {
      content: [
        { type: 'image' as const, data: base64, mimeType: 'image/png' },
        { type: 'text' as const, text: `Captured preview frame (${res.width}x${res.height}) at ${res.timeMs}ms` },
      ],
    };
  }
);

server.tool(
  'probe_export_size',
  'Measure real encoded output bytes for the current project via a real background encode probe (supports targetSizeMb auto-fit for WhatsApp/Discord).',
  {
    format: z.enum(['mp4', 'gif']).optional(),
    resolution: z.enum(['native', '720p', '1080p', '1440p', '4k']).optional(),
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', 'native']).optional(),
    fps: z.union([z.literal(30), z.literal(60)]).optional(),
    quality: z.enum(['standard', 'high', 'studio']).optional(),
    targetBitrateMbps: z.number().min(0.3).max(80).optional(),
    audioBitrateKbps: z.union([z.literal(96), z.literal(128), z.literal(192), z.literal(256)]).optional(),
    targetSizeMb: z.number().min(1).max(2000).optional().describe('Auto-fit video bitrate to stay under this size in MB (e.g. 16 for WhatsApp)'),
    useInOutRange: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('probe_export_size', params))
);

server.tool(
  'export_video',
  'Export the currently open project using Recordme Native D3D11 GPU / hardware-accelerated export (supports targetSizeMb for WhatsApp/Discord, custom bitrate, and In/Out range).',
  {
    format: z.enum(['mp4', 'gif']).optional(),
    resolution: z.enum(['native', '720p', '1080p', '1440p', '4k']).optional(),
    aspectRatios: z.array(z.enum(['16:9', '9:16', '1:1', '4:3', 'native'])).optional(),
    fps: z.union([z.literal(30), z.literal(60)]).optional(),
    quality: z.enum(['standard', 'high', 'studio']).optional(),
    targetBitrateMbps: z.number().min(0.3).max(80).optional(),
    audioBitrateKbps: z.union([z.literal(96), z.literal(128), z.literal(192), z.literal(256)]).optional(),
    targetSizeMb: z.number().min(1).max(2000).optional().describe('Auto-fit video bitrate to stay under this size in MB (e.g. 16 for WhatsApp, 10 for Discord)'),
    useInOutRange: z.boolean().optional(),
    copyToClipboard: z.boolean().optional(),
  },
  async (params) => okJson(await callBridge('export_video', params))
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[recordme-mcp] Fatal error:', err);
  process.exit(1);
});
