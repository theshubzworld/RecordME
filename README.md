<div align="center">

<img src="public/icons/recodme-mark.svg" alt="Recodme Logo" width="84" height="84" />

# Recodme Studio

**All-in-one Windows Screen Recorder, ShareX-Instant Screenshot & Paint Studio, Offline WinRT OCR, and Motion Video Editor.**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078D6?style=for-the-badge&logo=windows&logoColor=white)](#quick-start)
[![Electron](https://img.shields.io/badge/Electron-33-47848F?style=for-the-badge&logo=electron&logoColor=white)](#tech-stack)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](#tech-stack)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](#tech-stack)
[![Groq Whisper](https://img.shields.io/badge/Subtitles-Groq%20Whisper%20v3-8B6EFF?style=for-the-badge)](#groq-whisper-subtitles--lyrics)
[![License](https://img.shields.io/badge/License-Apache%202.0-10B981?style=for-the-badge)](LICENSE)

[Features](#-features) •
[Shortcuts](#-keyboard-shortcuts) •
[Quick Start](#-quick-start) •
[Groq Lyrics Setup](#-groq-whisper-subtitles--lyrics) •
[Build Windows .exe](#-build-windows-exe) •
[Architecture](#-project-structure)

</div>

---

## Why Recodme?

Recodme replaces **ShareX**, **Screen Studio**, **OCR snip tools**, and **quick subtitle editors** with one fast, cohesive Windows desktop app that lives quietly in your **System Tray** until you summon it:

| Workflow | Trigger | Speed / Behavior |
|---|---|---|
| **Instant Area Screenshot** | `PrtSc` or `Ctrl+Shift+2` | Freeze-frame snip with 4× pixel loupe (`#HEX` + X/Y) → **`< 5 ms`** release-to-clipboard copy + floating corner toast |
| **Offline Screen Text OCR** | `Ctrl+Shift+T` | Resident Windows native **WinRT `OcrEngine`** → **`~65 ms`** warm extraction, 0 MB extra models, 100% offline |
| **13-Tool Paint & Redact Studio** | `Ctrl+Shift+4` or Toast **Edit** | Non-destructive vector pen, highlighter, curved arrows, step badges, blur/pixelate/blackout, spotlight, crop & 1-click Beautify |
| **On-Demand Screen Recording** | `Ctrl+Shift+R` | Cursor-free `gdigrab`, system audio + mic + webcam, smart auto-zoom, spring cursors, Keystroke HUD & batch MP4/GIF export |
| **AI Subtitles & Song Lyrics** | **AI & Audio** tab | **Groq Whisper v3 / v3-Turbo** word-level synced subtitles & lyrics (`~0.4s`), 9:16 Reels **Lyrics Pop**, Karaoke & `.SRT` export |

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 📸 ShareX-Instant Capture & Paint Studio
- **Freeze-frame Snip Overlay:** Instant display freeze, drag-and-release lossless crop, 4× pixel magnifier loupe with `#HEX` color & pixel dimensions, `Esc` to cancel.
- **Floating Corner Preview Toast:** Appears without stealing focus — 1-click **Edit / Paint**, **OCR**, **Copy**, **Reveal in Folder**, or **Delete**.
- **13 Non-Destructive Tools:** Select/Move, Freehand Pen, Translucent Highlighter, Curved & Straight Arrows, Line, Rectangle, Circle/Ellipse, Inline Text, Auto-Increment Step Badges (`1, 2, 3`), Hide/Redact (**Blur / Pixelate / Blackout**), Spotlight Focus, Non-Destructive Crop, and Eraser.
- **1-Click Beautify Frame:** Wrap raw captures in **15 curated Mesh, Editorial Light & Deep Studio palettes** or **8 solid studio backdrops**, with macOS / Browser / Violet Rim frames, padding, corner radius, and drop shadow.

</td>
<td width="50%" valign="top">

### 🎬 Studio Screen Recorder & Motion Editor
- **Flexible Capture:** Full screen, specific window, or drag-to-select custom region (`16:9`, `9:16`, `1:1`, freeform), multi-monitor support, countdown, pause/resume, separate mic & system audio, webcam, and capture-hidden **Teleprompter**.
- **Cinema Camera & Cursor Engine:** Auto-zoom from clicks/dwells, cursor-following gimbal pan, `Alt+Click` focus retargeting, velocity motion blur, 3D tilt, 6 custom vector cursors, click ripples/echo/spotlight, and a live **Keystroke HUD**.
- **Non-Destructive Multi-Track Timeline:** Split, delete & reorder clips; draggable/resizable Zoom, Trim/Cut, 2× Speed, Blur/Text/Arrow annotations, and dynamic Webcam scenes (`PiP`, `Split Screen`, `Full Screen Cam`, `Screen Only`) — plus attach any external facecam video to existing clips.
- **Batch MP4 & 2-Pass GIF Export:** Export `16:9`, `9:16`, `1:1`, or `Native` in `720p`–`4K` at `30/60 FPS` via bundled FFmpeg, with auto-copy to Windows Clipboard.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🔍 Instant Offline Windows WinRT OCR
- Powered by a pre-warmed resident Windows **WinRT `Windows.Media.Ocr.OcrEngine`** worker.
- Runs in **~65 ms** warm with **zero extra model downloads** and automatic 2× upscaling on small UI text crops.
- Available three ways:
  1. `Ctrl+Shift+T` global Area OCR snip from any app
  2. **OCR** button right on any floating screenshot toast
  3. **Copy Text** button inside Paint Studio

</td>
<td width="50%" valign="top">

### 🎙️ AI Audio, Subtitles & Song Lyrics
- **Groq Whisper API (`v3-turbo` & `v3-large`):** Extracts lightweight 16 kHz mono MP3 via FFmpeg and fetches word-level timestamps in ~0.4–2s.
- **Multi-Line 9:16 Lyrics & Karaoke:** Proper word wrapping for vertical reels, **Lyrics Pop** (bold outlined Reels style), **Karaoke Pill**, **Fade**, and **Classic** styles, plus `.SRT` export and click-to-seek transcript editing.
- **Audio Studio:** WebAudio automatic silence removal, FFmpeg mic denoise (`highpass + afftdn`) & normalization (`speechnorm`), background music mixing with **Auto-Duck Under Voice** (`sidechaincompress`), and optional offline `whisper.cpp` CLI fallback.

</td>
</tr>
</table>

### 🎨 Interface & Tray Experience
- **Obsidian Studio Dark & Alabaster Light Themes:** Full `Auto | Light | Dark` switcher across Studio, Paint, and modals.
- **Silent Windows System Tray Mode:** Keeps the floating Recording Bar hidden until called (`Ctrl+Shift+R`), hides cleanly to tray on `X` or `Alt+F4`, supports single-click tray capture, customizable global hotkeys, and **Launch at Windows Startup**.
- **Unified Project Library (`All | Videos | Shots`):** Non-destructive `.recodme` and `.recodme-shot` folders with Rename, Duplicate, Reveal in Explorer, and Windows-safe Delete.

---

## ⌨️ Keyboard Shortcuts

> All global hotkeys can be customized or disabled in **Settings (⚙️)** inside the Studio top bar. Press `?` anytime to open the in-app **How to Use & Shortcuts Guide**.

<details open>
<summary><strong>Global Windows Hotkeys (Work From Any App)</strong></summary>

| Shortcut | Alternate | Action |
|---|---|---|
| `Ctrl+Shift+2` | `PrintScreen` | Instant Area Screenshot → auto-copies PNG to clipboard + corner toast |
| `Ctrl+Shift+3` | `Ctrl+PrintScreen` | Instant Full-Screen Screenshot → auto-copies PNG to clipboard |
| `Ctrl+Shift+4` | `Shift+PrintScreen` | Area Screenshot → opens straight into Paint Studio |
| `Ctrl+Shift+T` | — | Area OCR → extracts on-screen text (~65 ms) & copies to clipboard |
| `Ctrl+Shift+R` | — | Show / hide floating Recording Bar (or stop active recording) |
| `Ctrl+Shift+E` | — | Open / focus Recodme Studio & Library from System Tray |
| `Esc` | — | Cancel active Snip or OCR overlay |

</details>

<details>
<summary><strong>Screenshot Paint Studio Shortcuts</strong></summary>

| Shortcut | Action |
|---|---|
| `V` / `P` / `H` | Select/Move · Freehand Pen · Highlighter |
| `A` / `L` / `R` / `O` | Arrow · Line · Rectangle · Circle / Ellipse |
| `T` / `N` | Write Text · Step Numbers (`1, 2, 3`) |
| `B` / `S` / `C` / `E` | Hide/Blur/Pixelate · Spotlight Focus · Crop · Eraser |
| `Ctrl+C` | Copy selected shape — or copy whole annotated image when nothing is selected |
| `Ctrl+Shift+C` | Always copy full annotated screenshot image to Clipboard |
| `Ctrl+V` / `Ctrl+D` | Paste / Duplicate shape (`Ctrl+V` on Home opens clipboard image in Paint Studio) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo (`Ctrl+Shift+Z` also redoes) |
| `Ctrl+S` | Force-save screenshot project |
| `Del` / `Esc` | Delete selected annotation · Deselect / exit Crop |

</details>

<details>
<summary><strong>Video Motion Editor Shortcuts</strong></summary>

| Shortcut | Action |
|---|---|
| `Space` | Play / Pause preview |
| `←` / `→` | Scrub ±0.25s (hold `Shift` for ±2s) |
| `Alt + Click` | Add or retarget Zoom focus directly on the preview |
| `C` / `Z` / `T` / `S` | Split clip · Add Zoom · Add Cut/Trim · Add 2× Speed at playhead |
| `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+D` | Cut · Copy · Paste at playhead · Duplicate selected timeline item |
| `Ctrl+Z` / `Ctrl+Y` / `Ctrl+S` | Undo · Redo · Force-save project |
| `Del` / `?` | Delete selected item · Toggle How to Use & Shortcuts Guide |

</details>

---

## 🚀 Quick Start

### Prerequisites
- **Windows 10 / 11** (x64)
- **Node.js 20+** (Node 22 recommended)

### Install & Launch
```bash
git clone https://github.com/theshubzworld/RecordME.git
cd RecordME
npm install
```

Run Recodme in your preferred mode:
```bash
npm start            # Build production bundle & open Recodme Studio
npm run start:tray   # Launch silently straight into Windows System Tray
npm run dev          # Development mode with Vite HMR + Electron
```

---

## 🎙️ Groq Whisper Subtitles & Lyrics

Recodme supports instant word-level subtitle & song-lyric generation using **Groq's Whisper API** (free tier available at [console.groq.com/keys](https://console.groq.com/keys)).

1. Copy `.env.example` to `.env` in the project root (or beside the packaged `.exe`):
   ```env
   GROQ_API_KEY=your_groq_api_key_here
   ```
   *(Or paste your key directly in **AI & Audio → Subtitles & Lyrics (Groq)** — it saves locally in `%APPDATA%\recodme\recodme-settings.json`.)*
2. Open any recorded or imported video → **AI & Audio** tab.
3. Choose **`v3 Turbo (Fast)`** for speech or **`v3 Large (Best Lyrics)`** for songs / Hindi / Urdu / multilingual vocals.
4. *(Optional)* Add a prompt hint like `Romanized Hinglish lyrics` to steer script style, then click **Generate Subtitles / Lyrics**.

> **Offline option:** Click `Local CLI` in the same panel to run a local `whisper-cli.exe` + GGML `.bin` model completely offline.

---

## 📦 Build Windows `.exe`

Package both a standard **Windows NSIS Installer** and a **Standalone Portable `.exe`** (with `ffmpeg.exe`, `ffprobe.exe`, and `uiohook-napi` unpacked automatically):

```bash
npm run package:win
```

Outputs are generated in `release/`:
- `release/Recodme Setup 1.0.0.exe` — Windows installer with custom install path, Desktop shortcut & Start Menu entry
- `release/Recodme 1.0.0.exe` — Single-file portable Windows executable

---

## 🗂️ Project Structure

```text
Recodme/
├── electron/                 # Electron main process, IPC & native Windows services
│   ├── main.ts               # Window lifecycle, tray daemon, global hotkeys, IPC
│   ├── preload.ts            # Typed contextBridge API
│   ├── screenshots.ts        # Freeze-frame display capture, lossless crop & toast
│   ├── ocr.ts                # Pre-warmed Windows WinRT OcrEngine worker (~65 ms)
│   ├── groqWhisper.ts        # FFmpeg MP3 extraction + Groq Whisper v3 word sync & SRT
│   ├── nativeRecorder.ts     # Cursor-free gdigrab + segment concatenation
│   ├── ffmpeg.ts             # H.264 MP4 / 2-pass GIF export, denoise & sidechain ducking
│   ├── telemetry.ts          # Cursor, click & keystroke capture (uiohook-napi)
│   ├── projects.ts           # .recodme project storage & Windows-safe cleanup
│   └── settings.ts           # Persistent hotkeys, tray config & .env loader
├── src/                      # React + TypeScript + Tailwind renderer
│   ├── windows/              # EditorWindow, HudWindow, SnipOverlay, ShotToast, etc.
│   ├── components/
│   │   ├── editor/           # PreviewStage, TimelineDock, InspectorSidebar, Modals
│   │   └── screenshot/       # 13-tool Paint & Redact Studio
│   ├── engine/               # Compositor, ScreenshotCompositor, AudioAI, Exporter
│   └── store/                # Zustand undo/redo stores (editor, screenshot, theme)
├── shared/                   # Shared TypeScript models & 15 curated Mesh palettes
└── public/icons/             # Custom Recodme SVG marks & multi-size Windows .ico
```

### Local Media & Settings Storage
- **Video Projects & Exports:** `%USERPROFILE%\Videos\Recodme\Projects\` & `Exports\`
- **Screenshots & Exports:** `%USERPROFILE%\Videos\Recodme\Screenshots\`
- **App Settings & Hotkeys:** `%APPDATA%\recodme\recodme-settings.json`

---

## 🛠️ Tech Stack

- **Desktop & Capture:** Electron 33, FFmpeg (`ffmpeg-static` / `ffprobe-static`), `uiohook-napi`, Windows WinRT OCR
- **Frontend & Rendering:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS 3, HTML5 Canvas 2D compositors, Zustand
- **AI & Transcription:** Groq Whisper API (`whisper-large-v3-turbo` / `whisper-large-v3`), WebAudio RMS VAD, optional `whisper.cpp`

---

## 📄 License

Distributed under the **Apache License 2.0**. See [LICENSE](LICENSE) for details.
