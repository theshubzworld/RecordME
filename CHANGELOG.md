# Changelog

All notable changes to **Recordme Studio** are documented in this file.

## [1.4.4] - 2026-12-27
### Fixed
- **Accurate Export Size Probe (`electron/nativeGpuExport.ts`):** `probeRealExportSize()` now runs the exact same Native D3D11 + Media Foundation GPU renderer (`recordme-gpu-render.exe`) across 5 representative timeline slices (`10%`, `30%`, `50%`, `70%`, `90%`) instead of a separate FFmpeg/QSV pass on a single static frame — cutting preview-vs-exported MB error from 3–4× mismatch down to **~5–10%**.
- **Peak-Constrained VBR Hardware Rate Control (`native/gpu-render/recordme_gpu_render.cpp`):** Configured `CODECAPI_AVEncCommonRateControlMode = PeakConstrainedVBR` + `MeanBitRate` + `MaxBitRate` on `MFSinkWriter` so target-size exports (WhatsApp 16 MB, WhatsApp HD 64 MB, Discord 10 MB) hit their size budgets accurately without CBR bloat on static screens.
- **Long-video export duration tolerance (`electron/nativeGpuExport.ts`):** Scaled final mux duration verification tolerance (`400 ms`–`1500 ms`) so multi-speed 10–30 min exports never fail due to AAC frame rounding.
- **Default Auto-Zoom full-timeline coverage (`electron/projects.ts`, `src/engine/AudioAI.ts`):** Removed the 12-zoom / 16-zoom cap that stopped zooming after ~2 minutes on long recordings; zooms now scale dynamically (up to 60 across time buckets), use clustered click centroids, and filter isolated taskbar/scrollbar edge clicks.
- **`followCursor` source-time sync (`shared/exportPlan.ts`):** Mapped `timelineMs` → `sourceMs` inside `resolveRegionFocus()` and tightened smooth cursor tracking (`94%` pull) so `followCursor` stays locked to the rendered cursor after clip trims, splits, or ripple cuts.
- **MCP `capture_preview_frame` seek readiness (`src/engine/mcpHandler.ts`):** Waits for `<video>` seek completion + 2 RAF paints before snapshotting `<canvas>` so MCP frame captures never return stale frames on long recordings.
- **Clean Windows native build script (`scripts/build-native.mjs`):** Replaced fragile inline shell quoting in `npm run build:native`.

## [1.4.3] - 2026-12-27
### Added
- **Recordme MCP v2 (34 tools):** Added `inspect_video_frames` (multimodal frame sampling directly over MCP), `analyze_recording` (click clusters, cursor-idle stretches, and FFmpeg audio silence detection), `batch_edit_timeline` (atomic single-Undo multi-edit transactions), `delete_timeline_items`, `duplicate_project`, `rename_project`, `update_cursor`, `set_in_out_range`, `set_captions`, and `probe_export_size`, plus `targetSizeMb` (WhatsApp/Discord auto-fit), custom bitrate, `useInOutRange`, and `muteAudio` support on `export_video`, `add_speed_region`, `update_speed_region`, and `add_annotation`.
- **Mute audio during fast-forwarded speed regions (`SpeedRegion.muteAudio`):** Added **"Mute audio during speed-up"** toggle in the Speed Inspector, mute badge on timeline speed bars, live preview muting, and FFmpeg `volume=0` export audio silencing for sped-up waits/spinners.
- **Smooth `200 ms` annotation fades:** Added smooth fade-in and fade-out opacity transitions for `text`, `arrow`, and `blur` annotations across both live Canvas preview (`Compositor.ts`) and the Native D3D11/HLSL + Direct2D GPU exporter (`recordme-gpu-render.exe`).
### Fixed
- **Clean project duplication (`electron/projects.ts`):** `duplicateProject()` now filters out transient leftover files (`screen-video-only.mp4`, `recording-in-progress.json`, `project.json.tmp`, `seg-*.mp4`, `concat.txt`).
- **Packaged MCP script path (`electron/mcpBridge.ts`):** `RecordmeMcpBridge.getStatus()` normalizes `app.asar` → `app.asar.unpacked` directly so status and setup config always point to the runnable unpacked MCP binary.
- **Native GPU build script (`package.json`):** Fixed Windows shell quoting in `npm run build:native`.

## [1.4.2] - 2026-12-27
### Added
- **ShutDaCut-grade timeline UX, Blade tool & multi-selection (`TimelineDock.tsx`, `editorStore.ts`):** Added `Select (V)` / `Blade (B)` tool switcher (hover razor guide + click-to-slice on clips, zooms, speeds, cuts, annotations, and webcam scenes), `Ctrl/Shift+Click` + rubber-band marquee box multi-selection, group drag move, atomic batch delete/undo, Magnet Snap toggle, In/Out export range (`I` / `O` / `Alt+X`), direct `+ Text` / `+ Arrow` toolbar buttons, per-clip sliced waveforms, right-click context menu, and high-contrast Light/Dark semantic track colors.
- **Export Studio & Share Size Optimizer (`ExportModal.tsx`, `nativeGpuExport.ts`):** Added debounced real encoded size measurement (`probeRealExportSize` — no fake heuristic estimates), 8 quick share presets including **WhatsApp (≤ 16 MB)**, **WhatsApp HD (≤ 64 MB)**, and **Discord Free (≤ 10 MB)**, Target File Size (MB) auto-fit with calibrated `Tighten Fit`, custom video/AAC bitrate controls, In→Out export range toggle, and final exported size badges.
- **MCP Server UI & packaged binary unpack (`McpModal.tsx`, `EditorWindow.tsx`):** Added live top-bar **MCP** status button and setup modal (Enable/Pause bridge, Node.js & Bundled `Recordme.exe` 1-click JSON copy, 24-tool list) and unpacked `dist-electron/recordme-mcp.cjs` in `asarUnpack`.
### Fixed
- **Timeline Scale slider shrinking:** Switched to direct pixel-per-second logarithmic scaling (`25%`–`1400%` of Fit) so users can shrink the timeline smaller than viewport width with right-side breathing room for easy end-trimming.
- **Interrupted recording auto-recovery (`electron/projects.ts`):** Added Windows `EPERM`/`EBUSY` retry + safe fallback on `saveProject()` atomic rename, and automatic `project.json.tmp` promotion + stale `recording-in-progress.json` cleanup in `loadProject()` so interrupted-during-save recordings appear in Library automatically.

## [1.4.1] - 2026-12-27
### Added
- **Native Zero-Copy D3D11 + Media Foundation GPU Export Engine (`native/gpu-render/recordme-gpu-render.exe`):** Ported ShutDaCut's D3D11VA/NVDEC + HLSL + Direct2D 1.1/DirectWrite + pipelined 12/24-slot NV12 VRAM ring buffer + hardware `MFSinkWriter` (NVENC/AMF/QSV) architecture to Recordme, eliminating per-frame `<video>` seeking for all Recordme projects (aurora backgrounds, macOS/browser/phone device chrome, camera zoom + 3D tilt + motion blur, smooth vector cursors, click ripples, blur/text/arrow annotations, webcam PiP/split/fullscreen, keystroke HUD, and karaoke captions).
- **Parallel audio mixing & exact Rec.709 stream-copy mux (`electron/nativeGpuExport.ts`):** Mixes mic/system/music audio concurrently while the GPU renders video, then muxes with `-c:v copy -c:a copy` and integer-FPS Rec.709 bitstream timing (`renderMuxTiming`), achieving **~9.6× real-time at 1080p30**, **~6.8× at 1080p60**, and **~2.2× at 4K60** on RTX 4050 Laptop GPU with automatic fallback to WebCodecs/FFmpeg.

## [1.4.0] - 2026-12-26
### Added
- **Real clip trimming & dynamic timeline scale:** Draggable left/right trim handles on Video clips, **Trim In (`[`)** and **Trim Out (`]`)** actions, **Apply Cut & Ripple Timeline**, dynamic viewport-aware Scale slider with **Fit** button and `Ctrl + Wheel` playhead-anchored zoom, plus Selected Clip & Cut Segment inspector cards.
- **Multi-step & custom speed controls (`0.25×`–`8×`):** `+ Speed` preset picker on the timeline and a Selected Speed Region inspector card with 12 presets, `0.05×`-step slider, numeric input, output duration readout, and automatic FFmpeg `atempo` chaining up to `8×`.
- **Fast GPU & WebCodecs export engine:** Zero-readback WebCodecs GPU `VideoEncoder` (`<canvas>` → `VideoFrame` → Annex-B H.264 → `-c:v copy` audio mux), cached static background canvas, hardware H.264 auto-detection (`h264_nvenc` → `h264_amf` → `h264_qsv` → `libx264` fallback), zero-IPC single-pass Direct FFmpeg fast-path for clean timelines, and live encoder + speed (`×` realtime) badges in Export Studio.
- **Recordme MCP server & authenticated Studio bridge:** Localhost-only (`127.0.0.1`) Bearer-authenticated HTTP RPC bridge (`electron/mcpBridge.ts`), live Zustand Studio handler (`src/engine/mcpHandler.ts`), and 24-tool stdio MCP server (`dist-electron/recordme-mcp.cjs`).
### Fixed
- **Native resolution & aspect ratio:** Added `Native (srcW×srcH)` as a first-class Export Resolution option, synced Export default aspect ratio to the project, and fixed `computeOutputDimensions` to fit `native` aspect inside preset bounding boxes instead of exploding ultrawide/cropped regions.

## [1.3.3] - 2026-12-26
### Fixed
- **Region & screen "Source changed" error on Windows:** Resolved empty `display_id` values returned by Electron `desktopCapturer.getSources` for Windows displays across `electron/main.ts`, `src/windows/HudWindow.tsx`, and `electron/screenshots.ts`, with a permanent regression test in `tests/verify_area_record.cjs`.

## [1.3.2] - 2026-12-26
### Added
- **In-app Windows updater (`electron/updater.ts`, `UpdateDialog.tsx`):** Background download, size + SHA-256 digest verification against GitHub Releases, recording/export safety guards, and explicit **Install and Close** Setup handoff from the tray, Studio header, or Settings.
- **Recording & audio upgrades:** Compact recording timer with live audio meters (`TrackMeter`), pre-record `InputTest`, unified `shared/audioPlan.ts` audio edit pipeline, and pause/resume native capture support.
- **Durable recording writes & recovery (`electron/recordingFiles.ts`):** Atomic saves, failed-mux recovery, and protected settings persistence.
### Changed
- **Telemetry privacy:** New recordings retain clicks, cursor movement, and keyboard shortcuts while discarding ordinary typed characters.

## [1.3.1] - 2026-12-04
### Fixed
- **Audio loss & system loopback dropouts:** Request minimal `16×16 @ 1 fps` dummy desktop track with retry under VRAM contention, keep track alive via `enabled = false` (instead of premature `stop()`), flush `requestData()` on stop, and add lenient FFmpeg mux fallback (`-err_detect ignore_err`).
- **1–2 s playback audio delay & drift:** Pre-acquire mic, webcam, and system audio *before* launching FFmpeg `gdigrab`; enforce `-vsync cfr -rtbufsize 256M -thread_queue_size 1024` with 2-second keyframes; resolve `startedAtMs` at FFmpeg's `Stream mapping:` / `Output #0` epoch; apply exact `-itsoffset` + `aresample=async=1:first_pts=0` (and `adelay` for mic).
- **Black-screen preview flickers & playback stutters under heavy GPU/VRAM load:** Switched `PreviewStage` to use `<video>` as the single hardware Master Clock (preserving scrub/skip while playing via `lastTickEmittedTimeRef`) and guarded `<canvas>` resizes/redraws against `v.seeking || v.readyState < 2`.

## [1.3.0] - 2026-12-04
### Added
- **Auto-Detect Window Bounds (`electron/windowBounds.ts`):** Pre-warmed Win32 DWM `DWMWA_EXTENDED_FRAME_BOUNDS` worker (`0 ms` warm query), 1-click Window Snap in `SnipOverlayWindow`, and `Snap Window (W / Alt)` mode in `RegionSelectorWindow`.
- **In-App GitHub Release Update Checker (`electron/updater.ts`):** Automatic update detection with Studio header `↑ vX.Y.Z` pill, release-notes modal, and Settings About & Updates card.

## [1.2.5] - 2026-12-03
### Added
- **Visual Studio Previews & Quick Peek Lightbox (`MediaPreviewThumb.tsx`):** Recent Captures gallery on Studio Home, live hover-to-play video previews, and instant Eye lightbox modal.
### Changed
- Replaced app icon with the freeform **Studio Clapper** mark across SVGs, 7-layer `.ico`, and tray PNGs.
- Redesigned archival-slate GitHub README banner (`public/brand/readme-banner.png`).

## [1.2.4] - 2026-12-03
### Fixed
- Fixed Windows `workArea` clamping on opaque freeze-frame region overlays by calling `win.setBounds(target.bounds)` before and after `win.show()` with `hasShadow: false`.
- Expanded the 4-zone Floating Studio Recording Bar (`Ctrl+Shift+R`) to `1040×124` and fixed Tailwind v3 border opacity rendering (`border-white/15`).

## [1.2.3] - 2026-12-03
### Fixed
- Switched Area Resizer to an opaque freeze-frame real-screen backdrop so YouTube and hardware-accelerated video stay visible inside the selection box.

## [1.2.2] - 2026-12-03
### Fixed
- Shortened `package.json` `"description"` to `"Recordme"` so Windows Task Manager and Startup Apps display `Recordme` cleanly.

## [1.2.1] - 2026-12-03
### Added
- **Area Resizer → Instant Record (`Ctrl+Shift+A`):** DPI-independent physical crop with instant record trigger.
### Fixed
- Edge clamping, double-start guard, Reset Defaults preserving Groq API key, and folder picker sibling normalization.

## [1.2.0] - 2026-12-03
### Changed
- Full rebrand from `Recodme` to **Recordme**, with automatic migration from legacy `%APPDATA%\recodme\recodme-settings.json` and default folders under `Videos\Recordme\{Screenshots,Exports,Projects}`.
