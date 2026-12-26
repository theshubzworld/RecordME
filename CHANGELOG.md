# Changelog

All notable changes to **Recordme Studio** are documented in this file.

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
