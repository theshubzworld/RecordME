import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { nativeImage } from 'electron';

export interface OcrExtractionResult {
  ok: boolean;
  text: string;
  lines: string[];
  elapsedMs: number;
  error?: string;
}

const OCR_WORKER_PS1 = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function Await-WinRt($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  if ($langs.Count -gt 0) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
  }
}

[Console]::Out.WriteLine('__RECODME_OCR_READY__')
[Console]::Out.Flush()

while ($true) {
  $imgPath = [Console]::In.ReadLine()
  if ($null -eq $imgPath) { break }
  $imgPath = $imgPath.Trim()
  if ($imgPath -eq '__QUIT__') { break }
  if ($imgPath.Length -eq 0) { continue }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    if ($null -eq $engine) {
      throw 'No Windows OCR language pack installed.'
    }
    if (-not (Test-Path -LiteralPath $imgPath)) {
      throw ('Image file not found: ' + $imgPath)
    }
    $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await-WinRt ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()
    $bmp.Dispose()
    $sw.Stop()

    $lineList = New-Object System.Collections.Generic.List[string]
    foreach ($ln in $res.Lines) {
      $lineList.Add($ln.Text)
    }
    $joined = [string]::Join([Environment]::NewLine, $lineList)
    $payload = @{
      ok = $true
      text = $joined
      lines = $lineList
      elapsedMs = $sw.ElapsedMilliseconds
    } | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine($payload)
    [Console]::Out.Flush()
  } catch {
    $sw.Stop()
    $payload = @{
      ok = $false
      text = ''
      lines = @()
      elapsedMs = $sw.ElapsedMilliseconds
      error = $_.Exception.Message
    } | ConvertTo-Json -Compress -Depth 3
    [Console]::Out.WriteLine($payload)
    [Console]::Out.Flush()
  }
}
`;

interface PendingJob {
  resolve: (res: OcrExtractionResult) => void;
}

/**
 * Persistent pre-warmed Windows WinRT OcrEngine worker (~65-120ms per OCR request, 0 MB extra models!).
 */
export class WindowsNativeOcrEngine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private scriptPath: string | null = null;
  private ready = false;
  private readyResolvers: (() => void)[] = [];
  private stdoutBuf = '';
  private queue: PendingJob[] = [];

  public warmup(): void {
    if (process.platform !== 'win32') return;
    if (this.proc && !this.proc.killed) return;

    this.ready = false;
    this.scriptPath = path.join(os.tmpdir(), `recodme-winrt-ocr-${process.pid}.ps1`);
    fs.writeFileSync(this.scriptPath, OCR_WORKER_PS1, 'utf-8');

    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
      { windowsHide: true }
    );
    this.proc = proc;

    proc.stdout.setEncoding('utf-8');
    proc.stdout.on('data', (chunk: string) => {
      this.stdoutBuf += chunk;
      let idx = this.stdoutBuf.indexOf('\n');
      while (idx !== -1) {
        const line = this.stdoutBuf.slice(0, idx).trim();
        this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
        if (line === '__RECODME_OCR_READY__') {
          this.ready = true;
          const waiters = this.readyResolvers.splice(0);
          waiters.forEach((fn) => fn());
        } else if (line.startsWith('{')) {
          const job = this.queue.shift();
          if (job) {
            try {
              const parsed = JSON.parse(line) as OcrExtractionResult;
              const lines = Array.isArray(parsed.lines) ? parsed.lines : [];
              job.resolve({
                ok: Boolean(parsed.ok),
                text: typeof parsed.text === 'string' ? parsed.text.replace(/\r\n/g, '\n') : lines.join('\n'),
                lines,
                elapsedMs: Number(parsed.elapsedMs) || 0,
                error: parsed.error,
              });
            } catch (err) {
              job.resolve({
                ok: false,
                text: '',
                lines: [],
                elapsedMs: 0,
                error: err instanceof Error ? err.message : 'Invalid OCR JSON response',
              });
            }
          }
        }
        idx = this.stdoutBuf.indexOf('\n');
      }
    });

    proc.on('exit', () => {
      this.proc = null;
      this.ready = false;
      const pending = this.queue.splice(0);
      pending.forEach((j) =>
        j.resolve({ ok: false, text: '', lines: [], elapsedMs: 0, error: 'OCR worker stopped unexpectedly' })
      );
    });
  }

  private ensureReady(): Promise<void> {
    if (this.ready && this.proc && !this.proc.killed) return Promise.resolve();
    this.warmup();
    return new Promise((resolve) => {
      if (this.ready) return resolve();
      this.readyResolvers.push(resolve);
      setTimeout(resolve, 4000);
    });
  }

  public async recognizeFile(imagePath: string): Promise<OcrExtractionResult> {
    if (process.platform !== 'win32') {
      return { ok: false, text: '', lines: [], elapsedMs: 0, error: 'Windows Native OCR requires Windows 10/11.' };
    }
    await this.ensureReady();
    if (!this.proc || this.proc.killed) {
      return { ok: false, text: '', lines: [], elapsedMs: 0, error: 'OCR worker failed to start.' };
    }
    return new Promise<OcrExtractionResult>((resolve) => {
      this.queue.push({ resolve });
      this.proc?.stdin.write(`${path.resolve(imagePath)}\n`, 'utf-8');
    });
  }

  /**
   * Recognizes a NativeImage (automatically upscaling small crops 2x just like ShareX/PowerToys for razor-sharp accuracy!).
   */
  public async recognizeNativeImage(img: Electron.NativeImage): Promise<OcrExtractionResult> {
    const sz = img.getSize();
    let target = img;
    if (sz.width > 0 && sz.height > 0 && (sz.width < 480 || sz.height < 140)) {
      target = img.resize({ width: Math.min(2400, sz.width * 2), quality: 'best' });
    }
    const tmpFile = path.join(os.tmpdir(), `recodme-ocr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
    fs.writeFileSync(tmpFile, target.toPNG());
    try {
      return await this.recognizeFile(tmpFile);
    } finally {
      try {
        fs.rmSync(tmpFile, { force: true });
      } catch {
        // ignore
      }
    }
  }

  public async recognizeDataUrl(dataUrl: string): Promise<OcrExtractionResult> {
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) {
      return { ok: false, text: '', lines: [], elapsedMs: 0, error: 'Empty image for OCR.' };
    }
    return this.recognizeNativeImage(img);
  }

  public dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write('__QUIT__\n');
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
    if (this.scriptPath) {
      try {
        fs.rmSync(this.scriptPath, { force: true });
      } catch {
        // ignore
      }
      this.scriptPath = null;
    }
  }
}
