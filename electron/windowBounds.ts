import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Display } from 'electron';
import type { DetectedWindowRect } from '../shared/types';

interface RawWinRect {
  title: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const WINDOW_BOUNDS_PS1 = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class RecordmeWinEnum {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
    private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    public static long GetWindowExStyle(IntPtr hWnd) {
        return IntPtr.Size == 8 ? GetWindowLongPtr64(hWnd, -20).ToInt64() : GetWindowLong32(hWnd, -20);
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    public static void EnablePerMonitorV2() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    }

    public static string EnumerateJson(uint skipPid) {
        var list = new List<string>();
        var ignored = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "Program Manager", "Windows Input Experience", "Default IME",
            "MSCTFIME UI", "NVIDIA GeForce Overlay", "QA OSD", "Settings"
        };

        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (skipPid != 0 && pid == skipPid) return true;

            // Skip cloaked Windows 10/11 UWP or other-virtual-desktop windows
            int cloaked = 0;
            if (DwmGetWindowAttribute(hWnd, 14, out cloaked, Marshal.SizeOf(typeof(int))) == 0 && cloaked != 0) {
                return true;
            }

            long exStyle = GetWindowExStyle(hWnd);
            const long WS_EX_TOOLWINDOW = 0x00000080L;
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;

            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;
            if (ignored.Contains(title)) return true;
            if (title.StartsWith("Recordme", StringComparison.OrdinalIgnoreCase) || title.StartsWith("Recodme", StringComparison.OrdinalIgnoreCase)) return true;

            // Use DWMWA_EXTENDED_FRAME_BOUNDS (9) for crisp visible bounds without invisible Win11 drop-shadow margins
            RECT r;
            if (DwmGetWindowAttribute(hWnd, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) {
                if (!GetWindowRect(hWnd, out r)) return true;
            }
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w < 80 || h < 60) return true;

            string esc = title.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", " ").Replace("\\n", " ");
            list.Add(string.Format("{{\\"title\\":\\"{0}\\",\\"left\\":{1},\\"top\\":{2},\\"right\\":{3},\\"bottom\\":{4}}}", esc, r.Left, r.Top, r.Right, r.Bottom));
            return list.Count < 48;
        }, IntPtr.Zero);

        return "[" + string.Join(",", list) + "]";
    }
}
"@

[RecordmeWinEnum]::EnablePerMonitorV2()
[Console]::Out.WriteLine('__RECORDME_WIN_READY__')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line -eq '__QUIT__') { break }
  if ($line.Length -eq 0) { continue }
  try {
    $skipPid = [uint32]0
    [void][uint32]::TryParse($line, [ref]$skipPid)
    $json = [RecordmeWinEnum]::EnumerateJson($skipPid)
    [Console]::Out.WriteLine('__RECORDME_WIN_JSON__:' + $json)
  } catch {
    [Console]::Out.WriteLine('__RECORDME_WIN_JSON__:[]')
  }
  [Console]::Out.Flush()
}
`;

export class WindowsBoundsDetector {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private scriptPath: string | null = null;
  private readyPromise: Promise<void> | null = null;
  private stdoutBuf = '';
  private pendingResolve: ((rects: RawWinRect[]) => void) | null = null;

  warmup() {
    if (process.platform !== 'win32') return;
    void this.ensureWorker().catch(() => {});
  }

  private ensureWorker(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    const dir = path.join(os.tmpdir(), 'recordme-winbounds');
    fs.mkdirSync(dir, { recursive: true });
    this.scriptPath = path.join(dir, 'recordme-win-worker.ps1');
    fs.writeFileSync(this.scriptPath, WINDOW_BOUNDS_PS1, 'utf-8');

    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );
    this.proc = child;
    this.stdoutBuf = '';

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Window bounds worker startup timeout'));
        }
      }, 8000);

      child.stdout.on('data', (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString('utf-8');
        let idx: number;
        while ((idx = this.stdoutBuf.indexOf('\n')) >= 0) {
          const line = this.stdoutBuf.slice(0, idx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (line === '__RECORDME_WIN_READY__' && !settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          } else if (line.startsWith('__RECORDME_WIN_JSON__:')) {
            const payload = line.slice('__RECORDME_WIN_JSON__:'.length);
            const resolver = this.pendingResolve;
            this.pendingResolve = null;
            if (resolver) {
              try {
                resolver(JSON.parse(payload) as RawWinRect[]);
              } catch {
                resolver([]);
              }
            }
          }
        }
      });

      child.once('exit', () => {
        this.proc = null;
        this.readyPromise = null;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('Window bounds worker exited'));
        }
        if (this.pendingResolve) {
          const r = this.pendingResolve;
          this.pendingResolve = null;
          r([]);
        }
      });
    });

    return this.readyPromise;
  }

  async getVisibleWindowsForDisplay(display: Display, skipPid = process.pid): Promise<DetectedWindowRect[]> {
    if (process.platform !== 'win32') return [];
    try {
      await Promise.race([
        this.ensureWorker(),
        new Promise<never>((_res, rej) => setTimeout(() => rej(new Error('timeout')), 1200)),
      ]);
      if (!this.proc || this.proc.killed) return [];

      const raw = await new Promise<RawWinRect[]>((resolve) => {
        const timer = setTimeout(() => {
          if (this.pendingResolve === done) {
            this.pendingResolve = null;
            resolve([]);
          }
        }, 400);
        const done = (list: RawWinRect[]) => {
          clearTimeout(timer);
          resolve(list);
        };
        this.pendingResolve = done;
        try {
          this.proc!.stdin.write(`${skipPid}\n`);
        } catch {
          clearTimeout(timer);
          this.pendingResolve = null;
          resolve([]);
        }
      });

      const scale = display.scaleFactor || 1;
      const dispPhysX = Math.round(display.bounds.x * scale);
      const dispPhysY = Math.round(display.bounds.y * scale);
      const dispW = display.bounds.width;
      const dispH = display.bounds.height;

      const mapped: DetectedWindowRect[] = [];
      for (const r of raw) {
        const lx = Math.round((r.left - dispPhysX) / scale);
        const ly = Math.round((r.top - dispPhysY) / scale);
        const rx = Math.round((r.right - dispPhysX) / scale);
        const by = Math.round((r.bottom - dispPhysY) / scale);

        const cx1 = Math.max(0, Math.min(dispW, lx));
        const cy1 = Math.max(0, Math.min(dispH, ly));
        const cx2 = Math.max(0, Math.min(dispW, rx));
        const cy2 = Math.max(0, Math.min(dispH, by));
        const w = cx2 - cx1;
        const h = cy2 - cy1;

        // Keep meaningful visible windows on this display (skip full-desktop shell if needed, keep maximized apps)
        if (w >= 64 && h >= 48) {
          mapped.push({
            title: r.title,
            x: cx1,
            y: cy1,
            width: w,
            height: h,
          });
        }
      }
      return mapped;
    } catch {
      return [];
    }
  }

  dispose() {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write('__QUIT__\n');
      } catch {
        // ignore
      }
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.readyPromise = null;
  }
}
