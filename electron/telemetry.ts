import { screen } from 'electron';
import type {
  RecordingTelemetry,
  TelemetryClickEvent,
  TelemetryCursorSample,
  TelemetryKeyEvent,
} from '../shared/types';

export interface CaptureBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Common uiohook keycode -> readable label map (Windows)
const KEYCODE_MAP: Record<number, string> = {
  1: 'Esc',
  14: 'Backspace',
  15: 'Tab',
  28: 'Enter',
  57: 'Space',
  2: '1', 3: '2', 4: '3', 5: '4', 6: '5', 7: '6', 8: '7', 9: '8', 10: '9', 11: '0',
  16: 'Q', 17: 'W', 18: 'E', 19: 'R', 20: 'T', 21: 'Y', 22: 'U', 23: 'I', 24: 'O', 25: 'P',
  30: 'A', 31: 'S', 32: 'D', 33: 'F', 34: 'G', 35: 'H', 36: 'J', 37: 'K', 38: 'L',
  44: 'Z', 45: 'X', 46: 'C', 47: 'V', 48: 'B', 49: 'N', 50: 'M',
  59: 'F1', 60: 'F2', 61: 'F3', 62: 'F4', 63: 'F5', 64: 'F6',
  65: 'F7', 66: 'F8', 67: 'F9', 68: 'F10', 87: 'F11', 88: 'F12',
  57416: '↑', 57424: '↓', 57419: '←', 57421: '→',
  3667: 'Del', 57427: 'Del',
  12: '-', 13: '=', 26: '[', 27: ']', 39: ';', 40: "'", 41: '`', 43: '\\', 51: ',', 52: '.', 53: '/',
};

const MODIFIER_CODES = new Set([29, 3613, 42, 54, 56, 3640, 3675, 3676]);

export class TelemetryRecorder {
  private active = false;
  private paused = false;
  private startedAt = 0;
  private pauseStartedAt = 0;
  private pausedTotalMs = 0;
  private bounds: CaptureBounds = { x: 0, y: 0, width: 1920, height: 1080 };
  private pollTimer: NodeJS.Timeout | null = null;
  private cursor: TelemetryCursorSample[] = [];
  private clicks: TelemetryClickEvent[] = [];
  private keys: TelemetryKeyEvent[] = [];
  private bursts: {startMs:number;endMs:number}[] = [];
  private typing = {start:0,end:0,count:0};

  private endTyping() {
    const {start,end,count} = this.typing;
    if (count >= 10 && end - start >= 2200) this.bursts.push({startMs:start,endMs:end});
    this.typing = {start:0,end:0,count:0};
  }
  private hookCleanup: (() => void) | null = null;
  private lastX = -1;
  private lastY = -1;

  start(bounds: CaptureBounds) {
    this.stop();
    this.bounds = {
      x: bounds.x,
      y: bounds.y,
      width: Math.max(1, bounds.width),
      height: Math.max(1, bounds.height),
    };
    this.active = true;
    this.paused = false;
    this.startedAt = Date.now();
    this.pauseStartedAt = 0;
    this.pausedTotalMs = 0;
    this.cursor = [];
    this.clicks = [];
    this.keys = [];
    this.bursts = [];
    this.lastX = -1;
    this.lastY = -1;

    // 60Hz cursor polling via Electron native Win32 cursor query
    this.pollTimer = setInterval(() => {
      if (!this.active || this.paused) return;
      this.sampleCursor();
    }, 16);
    this.sampleCursor();

    // Global click & keystroke hook via uiohook-napi (optional native module)
    this.attachNativeHooks();
  }

  private getElapsedMs(): number {
    if (!this.active) return 0;
    const now = this.paused ? this.pauseStartedAt : Date.now();
    return Math.max(0, now - this.startedAt - this.pausedTotalMs);
  }

  private normalizePoint(px: number, py: number): { x: number; y: number; inside: boolean } {
    const nx = (px - this.bounds.x) / this.bounds.width;
    const ny = (py - this.bounds.y) / this.bounds.height;
    const inside = nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02;
    return {
      x: Math.max(0, Math.min(1, nx)),
      y: Math.max(0, Math.min(1, ny)),
      inside,
    };
  }

  private sampleCursor() {
    try {
      const pt = screen.getCursorScreenPoint();
      const { x, y, inside } = this.normalizePoint(pt.x, pt.y);
      const t = this.getElapsedMs();
      // Keep periodic samples even if stationary (every ~120ms) or whenever moved
      const moved = Math.abs(x - this.lastX) > 0.0004 || Math.abs(y - this.lastY) > 0.0004;
      const prev = this.cursor[this.cursor.length - 1];
      if (moved || !prev || t - prev.t >= 120) {
        this.cursor.push({ t, x, y, visible: inside });
        this.lastX = x;
        this.lastY = y;
      }
    } catch {
      // ignore display query transient errors
    }
  }

  private attachNativeHooks() {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('uiohook-napi');
      const hook = mod?.uIOhook ?? mod?.default?.uIOhook ?? mod?.default;
      if (!hook || typeof hook.on !== 'function' || typeof hook.start !== 'function') {
        return;
      }

      const onMouseDown = (ev: { x?: number; y?: number; button?: number }) => {
        if (!this.active || this.paused) return;
        const pt = screen.getCursorScreenPoint();
        const norm = this.normalizePoint(pt.x, pt.y);
        if (!norm.inside) return;
        const btn = ev.button === 2 ? 'right' : ev.button === 3 ? 'middle' : 'left';
        const t = this.getElapsedMs();
        this.clicks.push({ t, x: norm.x, y: norm.y, button: btn, kind: 'down' });
        this.cursor.push({ t, x: norm.x, y: norm.y, visible: true });
      };

      const onMouseUp = (ev: { x?: number; y?: number; button?: number }) => {
        if (!this.active || this.paused) return;
        const pt = screen.getCursorScreenPoint();
        const norm = this.normalizePoint(pt.x, pt.y);
        if (!norm.inside) return;
        const btn = ev.button === 2 ? 'right' : ev.button === 3 ? 'middle' : 'left';
        this.clicks.push({ t: this.getElapsedMs(), x: norm.x, y: norm.y, button: btn, kind: 'up' });
      };

      const onKeyDown = (ev: {
        keycode?: number;
        ctrlKey?: boolean;
        shiftKey?: boolean;
        altKey?: boolean;
        metaKey?: boolean;
      }) => {
        if (!this.active || this.paused || typeof ev.keycode !== 'number') return;
        if (MODIFIER_CODES.has(ev.keycode)) return;
        const keyLabel = KEYCODE_MAP[ev.keycode];
        if (!keyLabel) return;
        const parts: string[] = [];
        if (ev.ctrlKey) parts.push('Ctrl');
        if (ev.altKey) parts.push('Alt');
        if (ev.shiftKey) parts.push('Shift');
        if (ev.metaKey) parts.push('Win');
        parts.push(keyLabel);

        const isShortcut = Boolean(
          ev.ctrlKey || ev.altKey || ev.metaKey || ['Enter', 'Esc', 'Tab', 'Backspace', 'Del'].includes(keyLabel) || /^F\d{1,2}$/.test(keyLabel)
        );
        // Discard ordinary text and AltGr combinations before storage.
        if (!isShortcut) {
          // Smart Pacing needs only burst boundaries, never characters or individual timings.
          const now = this.getElapsedMs();
          if (now - this.typing.end > 550) this.endTyping();
          if (!this.typing.count) this.typing.start = now;
          this.typing.count++;
          this.typing.end = now;
          return;
        }
        if (ev.ctrlKey && ev.altKey && !ev.metaKey) return;
        this.keys.push({
          t: this.getElapsedMs(),
          combo: parts.join(' + '),
          isShortcut,
        });
      };

      hook.on('mousedown', onMouseDown);
      hook.on('mouseup', onMouseUp);
      hook.on('keydown', onKeyDown);
      hook.start();

      this.hookCleanup = () => {
        try {
          hook.off?.('mousedown', onMouseDown);
          hook.off?.('mouseup', onMouseUp);
          hook.off?.('keydown', onKeyDown);
          hook.stop?.();
        } catch {
          // ignore cleanup failure
        }
      };
    } catch (err) {
      console.warn('[telemetry] uiohook-napi unavailable; using cursor-only telemetry:', err);
    }
  }

  pause() {
    if (!this.active || this.paused) return;
    this.endTyping();
    this.paused = true;
    this.pauseStartedAt = Date.now();
  }

  resume() {
    if (!this.active || !this.paused) return;
    this.pausedTotalMs += Date.now() - this.pauseStartedAt;
    this.paused = false;
  }

  stop(): RecordingTelemetry {
    this.endTyping();
    const durationMs = this.getElapsedMs();
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.hookCleanup) {
      this.hookCleanup();
      this.hookCleanup = null;
    }
    this.active = false;
    this.paused = false;

    return {
      version: 1,
      width: Math.round(this.bounds.width),
      height: Math.round(this.bounds.height),
      fps: 60,
      durationMs,
      cursor: this.cursor,
      clicks: this.clicks,
      keys: this.keys,
      typingBursts: this.bursts,
    };
  }
}
