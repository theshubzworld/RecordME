import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow } from 'electron';

export interface McpBridgeStatus {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number | null;
  bridgeFile: string;
  mcpScriptPath: string;
}

export type MainRpcHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>;

interface PendingRendererCall {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RecordmeMcpBridge {
  private server: http.Server | null = null;
  private host = '127.0.0.1';
  private port: number | null = null;
  private token = '';
  private enabled = true;
  private bridgeFile: string;
  private mcpScriptPath: string;
  private appVersion: string;
  private mainHandler: MainRpcHandler;
  private getEditorWindow: () => BrowserWindow | null;
  private ensureEditorWindow: () => Promise<BrowserWindow>;
  private pendingRenderer = new Map<string, PendingRendererCall>();

  constructor(opts: {
    appVersion: string;
    userDataDir: string;
    mcpScriptPath: string;
    mainHandler: MainRpcHandler;
    getEditorWindow: () => BrowserWindow | null;
    ensureEditorWindow: () => Promise<BrowserWindow>;
  }) {
    this.appVersion = opts.appVersion;
    this.bridgeFile =
      process.env.RECORDME_BRIDGE_FILE || path.join(opts.userDataDir, 'mcp-bridge.json');
    this.mcpScriptPath = opts.mcpScriptPath;
    this.mainHandler = opts.mainHandler;
    this.getEditorWindow = opts.getEditorWindow;
    this.ensureEditorWindow = opts.ensureEditorWindow;
  }

  getStatus(): McpBridgeStatus {
    return {
      enabled: this.enabled,
      running: Boolean(this.server && this.port),
      host: this.host,
      port: this.port,
      bridgeFile: this.bridgeFile,
      mcpScriptPath: this.mcpScriptPath.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1'),
    };
  }

  async start(): Promise<void> {
    if (this.server) return;
    this.enabled = true;
    this.token = crypto.randomBytes(32).toString('hex');

    await new Promise<void>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        void this.handleHttp(req, res);
      });
      srv.once('error', reject);
      srv.listen(0, this.host, () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind MCP bridge port'));
          return;
        }
        this.server = srv;
        this.port = addr.port;
        this.writeBridgeFile();
        resolve();
      });
    });
  }

  stop(): void {
    this.enabled = false;
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
    }
    this.port = null;
    this.token = '';
    for (const [id, pending] of this.pendingRenderer) {
      clearTimeout(pending.timer);
      pending.reject(new Error('MCP bridge stopped'));
      this.pendingRenderer.delete(id);
    }
    this.removeBridgeFile();
  }

  async setEnabled(enabled: boolean): Promise<McpBridgeStatus> {
    if (enabled) await this.start();
    else this.stop();
    return this.getStatus();
  }

  handleRendererResponse(reqId: string, payload: { ok: boolean; data?: unknown; error?: string }): void {
    const pending = this.pendingRenderer.get(reqId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingRenderer.delete(reqId);
    if (payload.ok) pending.resolve(payload.data);
    else pending.reject(new Error(payload.error || 'Renderer MCP action failed'));
  }

  async dispatchToRenderer(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<unknown> {
    let win = this.getEditorWindow();
    if (!win || win.isDestroyed()) {
      win = await this.ensureEditorWindow();
    }
    const reqId = `mcp-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRenderer.delete(reqId);
        reject(new Error(`Timed out waiting for Studio renderer to handle "${method}"`));
      }, timeoutMs);
      this.pendingRenderer.set(reqId, { resolve, reject, timer });
      win!.webContents.send('mcp:request', { reqId, method, params });
    });
  }

  private verifyAuth(header: string | undefined): boolean {
    if (!header || !this.token) return false;
    const prefix = 'Bearer ';
    if (!header.startsWith(prefix)) return false;
    const provided = Buffer.from(header.slice(prefix.length).trim(), 'utf8');
    const expected = Buffer.from(this.token, 'utf8');
    if (provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(provided, expected);
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method !== 'POST' || req.url !== '/rpc') {
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      return;
    }
    if (!this.verifyAuth(req.headers.authorization)) {
      res.statusCode = 401;
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }

    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk.toString('utf8');
        if (body.length > 4 * 1024 * 1024) {
          res.statusCode = 413;
          res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
          return;
        }
      }
      const parsed = JSON.parse(body || '{}') as { method?: string; params?: Record<string, unknown> };
      if (!parsed.method || typeof parsed.method !== 'string') {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: 'Missing RPC method' }));
        return;
      }
      const data = await this.mainHandler(parsed.method, parsed.params || {});
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, data }));
    } catch (err) {
      res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    }
  }

  private writeBridgeFile(): void {
    try {
      fs.mkdirSync(path.dirname(this.bridgeFile), { recursive: true });
      const data = JSON.stringify(
        {
          host: this.host,
          port: this.port,
          token: this.token,
          pid: process.pid,
          version: this.appVersion,
          platform: os.platform(),
        },
        null,
        2
      );
      fs.writeFileSync(this.bridgeFile, data, { encoding: 'utf8', mode: 0o600 });
    } catch (err) {
      console.error('[Recordme MCP] Failed to write bridge metadata:', err);
    }
  }

  private removeBridgeFile(): void {
    try {
      if (fs.existsSync(this.bridgeFile)) fs.rmSync(this.bridgeFile, { force: true });
    } catch {
      // ignore
    }
  }
}
