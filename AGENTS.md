# Recordme — Engineering Invariants & Anti-Regression Rules

> Read this before modifying capture, audio, playback, windowing, or packaging code. Every rule below corresponds to a real production bug already diagnosed and fixed.

## Mandatory Pre-Commit / Pre-Release Verification
Before committing or building a release installer, always run:
```bash
npm run release:check
```
This runs TypeScript + Vite + Electron builds (`npm run build`), all 8 automated regression suites (`npm test`), and the git secret scan (`npm run test:secrets`).

When fixing any new bug, **add a permanent assertion** to `tests/` (or `tests/verify_av_sync_and_invariants.cjs`) before closing the fix.

---

## Never-Break Invariants

### 1. Capture & A/V Sync (`electron/nativeRecorder.ts`, `src/windows/HudWindow.tsx`, `electron/main.ts`)
- **Always enforce Constant Frame Rate (CFR) on `gdigrab`:** Keep `-thread_queue_size 1024 -rtbufsize 256M -vsync cfr -r <fps> -g <fps*2> -keyint_min <fps> -sc_threshold 0`. Removing CFR or `-rtbufsize` causes progressive A/V drift when another app (e.g., AI upscaler or game) loads the GPU/CPU.
- **Pre-acquire audio/webcam BEFORE starting FFmpeg:** In `HudWindow.tsx`, acquire mic, webcam, and WASAPI system-audio loopback streams *before* calling `nativeRecStart`. Starting FFmpeg first introduces a 1–1.8 s video head-start.
- **Resolve `startedAtMs` at FFmpeg's frame-1 epoch (`Stream mapping:` / `Output #0`):** Do not wait for FFmpeg's 500 ms `frame=` stats printout before resolving `nativeRecStart`, or audio starts ~450 ms late.
- **Keep the dummy video track alive for Chromium WASAPI loopback:** Request a minimal `16×16 @ 1 fps` video track (with retry on VRAM contention) and disable it with `t.enabled = false` — **never** call `t.stop()` before `sysRec.stop()`, or Chromium may drop system audio silently.
- **Flush MediaRecorders on stop:** Call `rec.requestData()` right before `rec.stop()` so trailing audio buffers are never lost.
- **Align & safeguard muxing:** In `native-rec:stop-to-project`, apply `-itsoffset` + `-fflags +genpts -ar 48000 -af aresample=async=1:first_pts=0` (never `-shortest`), keep the `-err_detect ignore_err` fallback, and apply `adelay` to `mic.webm` when `audioOffsetMs > 25`.

### 2. Studio Preview & Anti-Flicker (`src/components/editor/PreviewStage.tsx`, `src/engine/Compositor.ts`)
- **Single Hardware Master Clock:** During playback, derive timeline progress from `<video>.currentTime` inside the active clip slot. **Never** run a competing 60 Hz `useEffect` or JS clock that force-seeks `v.currentTime` while playing — under VRAM load that flushes GPU decode surfaces, glitches audio, and causes black flickers.
- **Preserve scrub-while-playing:** Track `lastTickEmittedTimeRef` so the seek `useEffect` ignores normal RAF updates (`< 100 ms`) while still honoring deliberate user scrubs, Restart, and SkipBack/SkipForward clicks during playback.
- **Never clear or draw over `<canvas>` while video is seeking/stalling:** Guard both canvas resize (`canvas.width = ...`) and `renderCompositeFrame()` behind `videoReadyToDraw = !v || !v.src || (v.readyState >= 2 && !v.seeking && v.videoWidth > 0)`.

### 3. Windows Overlays, DPI & HUD (`electron/main.ts`, `src/windows/RegionSelectorWindow.tsx`, `src/windows/SnipOverlayWindow.tsx`, `src/windows/HudWindow.tsx`)
- **Full-display opaque overlays (zero `workArea` clamping):** On Windows with DPI scaling (e.g., 125% on 2560×1440), opaque frameless windows get clamped to `workArea` unless you call `win.setBounds(target.bounds)` **before and after** `win.show()` with `hasShadow: false`.
- **Freeze-frame resizer backdrop:** Keep the opaque freeze-frame backdrop so hardware-accelerated video (YouTube, DRM-free streams) stays visible inside the selection box instead of flashing white.
- **Window Snap click pass-through:** While `windowSnapMode` is active in `RegionSelectorWindow.tsx`, keep `pointer-events-none` on the existing selection box so hovering/clicking detected windows works cleanly.
- **HUD geometry & Tailwind v3 opacities:** Keep the floating recording bar at `1040×124` (with >24 px side margins) and use valid Tailwind v3 opacity stops (e.g. `border-white/15`, never `border-white/12`).
- **DPI-independent crop:** Always convert logical region coordinates using `scaleFactor` / viewport ratio and even-align width & height (`% 2 === 0`) for `yuv420p` H.264.

### 4. Packaging, Branding & Security (`package.json`, `.env`)
- **Windows Startup Apps name:** Keep `"description": "Recordme"` in `package.json` — Windows Task Manager / Startup Apps displays `description`, not `productName`.
- **Windows installer target:** Keep `"target": ["nsis"]` (no portable `.exe`).
- **Secrets hygiene:** Real API keys (such as `GROQ_API_KEY`) live only in gitignored `.env`. Never commit secrets; `npm run test:secrets` enforces this.
- **Settings Reset:** Resetting defaults must preserve the user's saved Groq API key and never resurrect deleted project folders on save.
