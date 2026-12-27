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
        timeout: method === 'export_video' ? 600_000 : 60_000,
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

// 1. Studio Status & Discovery
server.tool('get_studio_status', 'Check Recordme Studio status, version, active recording phase, and detected hardware encoder.', {}, async () =>
  okJson(await callBridge('get_studio_status'))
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

server.tool('get_project_state', 'Inspect the currently open Recordme project (clips, trims, speed regions, zooms, annotations, beautification, audio).', {}, async () =>
  okJson(await callBridge('get_project_state'))
);

server.tool('save_project', 'Immediately save the currently open project to disk.', {}, async () =>
  okJson(await callBridge('save_project'))
);

// 2. Capture & OCR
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

// 3. Timeline & Editing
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
  'Add a custom speed region (0.25x to 8x) on the timeline.',
  {
    startMs: z.number(),
    endMs: z.number(),
    rate: z.number().min(0.25).max(8).describe('Playback speed multiplier (0.25 to 8.0)'),
  },
  async (params) => okJson(await callBridge('add_speed_region', params))
);

server.tool(
  'update_speed_region',
  'Update an existing speed region rate or bounds (0.25x to 8x).',
  {
    id: z.string(),
    startMs: z.number().optional(),
    endMs: z.number().optional(),
    rate: z.number().min(0.25).max(8).optional(),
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
  'Add a blur, text, or arrow annotation on the timeline.',
  {
    type: z.enum(['blur', 'text', 'arrow']),
    timeMs: z.number(),
    endMs: z.number().optional(),
    x: z.number().min(0).max(1).optional(),
    y: z.number().min(0).max(1).optional(),
    width: z.number().min(0.02).max(1).optional(),
    height: z.number().min(0.02).max(1).optional(),
    text: z.string().optional(),
  },
  async (params) => okJson(await callBridge('add_annotation', params))
);

server.tool(
  'delete_item',
  'Delete a timeline item (zoom, trim, speed, annotation, or clip) by kind and id.',
  {
    kind: z.enum(['zoom', 'trim', 'speed', 'annotation', 'clip']),
    id: z.string(),
  },
  async (params) => okJson(await callBridge('delete_item', params))
);

server.tool('undo', 'Undo the last edit in Recordme Studio.', {}, async () =>
  okJson(await callBridge('undo'))
);

server.tool('redo', 'Redo the last undone edit in Recordme Studio.', {}, async () =>
  okJson(await callBridge('redo'))
);

// 4. Polish & Export
server.tool(
  'update_beautification',
  'Update Studio backdrop, padding, borderRadius, aspectRatio, or deviceFrame.',
  {
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', 'native']).optional(),
    padding: z.number().min(0).max(180).optional(),
    borderRadius: z.number().min(0).max(48).optional(),
    shadowIntensity: z.number().min(0).max(1).optional(),
    deviceFrame: z.enum(['none', 'macos-dark', 'browser-minimal', 'obsidian-bezel', 'studio-phone']).optional(),
  },
  async (params) => okJson(await callBridge('update_beautification', params))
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
  'export_video',
  'Export the currently open project using Recordme hardware-accelerated / direct FFmpeg export.',
  {
    format: z.enum(['mp4', 'gif']).optional(),
    resolution: z.enum(['native', '720p', '1080p', '1440p', '4k']).optional(),
    aspectRatios: z.array(z.enum(['16:9', '9:16', '1:1', '4:3', 'native'])).optional(),
    fps: z.union([z.literal(30), z.literal(60)]).optional(),
    quality: z.enum(['standard', 'high', 'studio']).optional(),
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
