import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Plug, Power, Terminal, X } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';

interface McpStatus {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number | null;
  bridgeFile: string;
  mcpScriptPath: string;
  electronCommand?: string;
}

const TOOL_GROUPS = [
  {
    name: 'Studio & Projects',
    tools: 'get_studio_status, list_projects, list_screenshots, open_project, duplicate_project, rename_project, get_project_state, save_project',
  },
  {
    name: 'Capture, Vision & Analysis',
    tools: 'list_capture_sources, start_recording, stop_recording, capture_screenshot, extract_ocr_text, inspect_video_frames, analyze_recording, capture_preview_frame',
  },
  {
    name: 'Timeline & Batch Editing',
    tools: 'batch_edit_timeline, split_clip, trim_clip, add_trim_cut, add_speed_region, update_speed_region, add_zoom, add_annotation, delete_item, delete_timeline_items, set_in_out_range, undo, redo',
  },
  {
    name: 'Style, Captions & Export',
    tools: 'update_beautification, update_cursor, set_captions, update_audio_settings, probe_export_size, export_video',
  },
];

export const McpModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const showToast = useEditorStore((s) => s.showToast);
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [configMode, setConfigMode] = useState<'node' | 'bundled'>('node');
  const [copied, setCopied] = useState(false);
  const [toggling, setToggling] = useState(false);

  const refreshStatus = useCallback(async () => {
    if (!window.recodme?.getMcpStatus) return;
    try {
      const st = await window.recodme.getMcpStatus();
      setStatus(st);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshStatus();
    const timer = window.setInterval(() => void refreshStatus(), 2000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, refreshStatus]);

  if (!open) return null;

  const scriptPath = status?.mcpScriptPath || 'dist-electron/recordme-mcp.cjs';
  const electronPath = status?.electronCommand || 'Recordme.exe';

  const configObject =
    configMode === 'node'
      ? {
          mcpServers: {
            recordme: {
              command: 'node',
              args: [scriptPath],
            },
          },
        }
      : {
          mcpServers: {
            recordme: {
              command: electronPath,
              args: [scriptPath],
              env: {
                ELECTRON_RUN_AS_NODE: '1',
              },
            },
          },
        };

  const configJson = JSON.stringify(configObject, null, 2);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(configJson);
      setCopied(true);
      showToast('Copied Recordme MCP config JSON', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('Failed to copy MCP config', 'error');
    }
  }

  async function handleToggle() {
    if (!window.recodme?.setMcpEnabled || !status || toggling) return;
    setToggling(true);
    try {
      const next = await window.recodme.setMcpEnabled(!status.enabled);
      setStatus({ ...status, ...next });
      showToast(next.running ? 'Recordme MCP Bridge enabled' : 'Recordme MCP Bridge paused', 'info');
    } finally {
      setToggling(false);
    }
  }

  return (
    <div
      data-studio-modal
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl studio-glass shadow-studio overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center">
              <Plug className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold text-white">Recordme MCP Server</h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    status?.running
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : 'bg-obsidian-800 border-white/10 text-slate-400'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${status?.running ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                  {status?.running ? `127.0.0.1:${status.port}` : 'Paused'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Control Recordme from Antigravity, Claude Desktop, Cursor, or any MCP client (34 tools)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={toggling || !status}
              onClick={handleToggle}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition ${
                status?.running
                  ? 'bg-obsidian-800 hover:bg-obsidian-700 border-white/10 text-slate-200'
                  : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-400'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {status?.running ? 'Pause Bridge' : 'Start Bridge'}
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Config Mode Switcher */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-obsidian-950 border border-white/10">
              <button
                onClick={() => setConfigMode('node')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition ${
                  configMode === 'node' ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Node.js (Recommended)
              </button>
              <button
                onClick={() => setConfigMode('bundled')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition ${
                  configMode === 'bundled' ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Bundled Recordme.exe (No Node)
              </button>
            </div>

            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-ambercore-500 hover:bg-ambercore-400 text-white text-xs font-bold transition"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy MCP JSON'}
            </button>
          </div>

          {/* JSON Config Box */}
          <div className="rounded-xl bg-obsidian-950 border border-white/10 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-white/[0.06] flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span className="flex items-center gap-1.5">
                <Terminal className="w-3 h-3 text-ambercore-400" /> mcp_config.json
              </span>
              <span>Localhost Bearer Auth · 127.0.0.1 only</span>
            </div>
            <pre className="p-3.5 text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed select-text">
              {configJson}
            </pre>
          </div>

          {/* Available Tool Groups */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Available MCP Tools (34)
            </div>
            <div className="grid grid-cols-2 gap-2">
              {TOOL_GROUPS.map((g) => (
                <div key={g.name} className="p-2.5 rounded-xl bg-obsidian-950 border border-white/10 space-y-1">
                  <div className="text-[11px] font-bold text-slate-200">{g.name}</div>
                  <div className="text-[10px] font-mono text-slate-400 leading-relaxed">{g.tools}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
