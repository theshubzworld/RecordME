<p align="center">
  <img src="public/brand/readme-banner.png" alt="Recordme — Screen recorder, instant snip, paint studio & WinRT OCR for Windows" width="100%">
</p>

<h3 align="center">Free, Windows-first screen recorder, ShareX-instant screenshot &amp; paint studio, offline WinRT OCR, and motion video editor. No account, no subscription.</h3>

<p align="center">
  <a href="https://github.com/theshubzworld/RecordME/releases/latest"><strong>⬇ Download for Windows 10 / 11</strong></a><br>
  <sub>Unsigned Windows builds may show a SmartScreen prompt: click <em>More info</em> → <em>Run anyway</em>, or build locally with <code>npm run package:win</code>.</sub>
</p>

---

## ✨ Overview

**Recordme** is an open-source desktop capture and studio companion for Windows 10 and 11. It lives quietly in your **Windows System Tray** until you call on it—press `PrtSc` to snap and copy an area in under 5 ms, press `Ctrl+Shift+T` to extract on-screen text offline in ~65 ms via native Windows WinRT OCR, press `Ctrl+Shift+V` for instant silent screen recording (no bar popup), or press `Ctrl+Shift+R` whenever you need the floating screen-recording bar.

Record crisp cursor-free videos with **smart auto-zoom, spring cursor effects, Keystroke HUD, 15 curated Mesh/Editorial Light/Deep Studio frames, multi-track non-destructive editing, and Groq Whisper word-synced lyrics & subtitles**—all in one local app with zero account required.

### Recordme vs Screen Studio & ShareX

| | Recordme | Screen Studio | ShareX |
| --- | --- | --- | --- |
| Price | Free & open source | Paid subscription / license | Free & open source |
| Platform | Windows 10 / 11 | macOS only | Windows |
| Instant Snip + Corner Toast + Paint | Yes (`< 5 ms` crop + 13 tools) | No | Yes |
| Offline Native WinRT OCR | Yes (`~65 ms`, 0 MB models) | No | Via external/Windows OCR |
| Auto-Zoom, Spring Cursors & Motion Editor | Yes (full timeline + 15 Mesh frames) | Yes | No |
| Word-Synced Lyrics / Subtitles (Groq Whisper) | Yes (`v3-turbo` / `v3-large` + `.SRT`) | Captions | No |
| Account required | No | License key | No |

<p align="center">
  <a href="https://github.com/theshubzworld/RecordME/releases"><img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-6d4aff?style=flat-square" alt="Windows 10 / 11"></a>
  <a href="#-building-from-source"><img src="https://img.shields.io/badge/Built%20With-Electron%20%2B%20React%20%2B%20FFmpeg-8b6eff?style=flat-square" alt="Tech Stack"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-10b981?style=flat-square" alt="Apache 2.0 License"></a>
  <a href="#-contributing"><img src="https://img.shields.io/badge/PRs-Welcome-38bdf8?style=flat-square" alt="PRs Welcome"></a>
</p>

<p align="center">
  <a href="#-key-features">Features</a> &nbsp;•&nbsp;
  <a href="#-keyboard-shortcuts">Shortcuts</a> &nbsp;•&nbsp;
  <a href="#-groq-whisper-subtitles--lyrics">Groq Lyrics</a> &nbsp;•&nbsp;
  <a href="#-privacy-by-architecture">Privacy</a> &nbsp;•&nbsp;
  <a href="#-building-from-source">Build &amp; .exe</a> &nbsp;•&nbsp;
  <a href="#-contributing">Contributing</a>
</p>

---

## ⚡ Key Features

- 📸 **ShareX-Instant Freeze-Frame Screenshots (Flat PNGs)**: Press `PrtSc` or `Ctrl+Shift+2` from any app to freeze your display, aim with a 4× pixel loupe (`#HEX` + coordinates), and release—your lossless PNG saves directly into `Recordme\Screenshots` as a visible flat `.png` file, copies to the Windows clipboard in `< 5 ms`, and pops a bottom-right preview toast (**Edit / Paint**, **OCR**, **Copy**, **Folder**, **Delete**).
- 🎨 **13-Tool Non-Destructive Paint & Redact Studio**: Annotate any capture or clipboard image (`Ctrl+V` on Home) with Select, Freehand Pen, Translucent Highlighter, Curved/Straight Arrows, Line, Rectangle, Circle/Ellipse, Inline Text, Auto-Numbered Step Badges (`1, 2, 3`), **Hide/Redact** (Blur, Pixelate, Blackout), Spotlight Focus, Non-Destructive Crop, and Eraser.
- ✨ **15 Curated Studio Backdrops & 1-Click Beautify**: Wrap raw screenshots or screen recordings in **Vibrant Mesh** (*Sequoia Sunset, Indigo Bloom, Pacific Glass, Warm Peach, Emerald Lagoon*), **Editorial Light** (*Alabaster Mist, Cotton Sky, Warm Linen, Nordic Frost, Sage Porcelain*), **Deep Studio** (*Obsidian Violet, Midnight Sapphire, Northern Lights, Velvet Plum, Graphite Pro*), or **8 Solid Studio Swatches**, paired with macOS, Browser, Phone, or Violet Rim frames.
- 🔍 **~65 ms Offline Windows Native WinRT OCR**: Press `Ctrl+Shift+T` anywhere to drag over code, error dialogs, PDFs, or video frames and copy clean text straight to your clipboard via a resident Windows `OcrEngine` worker—100% offline, zero extra model downloads.
- 🎬 **Studio Screen Recorder & Motion Video Editor**: Capture full screen, window, or custom region (`gdigrab -draw_mouse 0` + system audio loopback + mic + webcam + capture-hidden Teleprompter) with instant zero-bar recording (`Ctrl+Shift+V`), automatic click/dwell zooms, cursor-following gimbal pan, 6 custom vector cursors, Keystroke HUD, dynamic webcam scenes (or attach any external facecam video), and batch MP4 + 2-pass GIF export.
- 🎙️ **Groq Whisper Subtitles & Song Lyrics**: Generate word-level synced subtitles and song lyrics in ~0.4–2s with **`whisper-large-v3-turbo`** or **`whisper-large-v3`** (great for English, Hindi, Urdu, Punjabi, and Hinglish lyrics), rendered with multi-line 9:16 **Lyrics Pop**, **Karaoke Pill**, **Fade**, or **Classic** styles plus `.SRT` export and optional offline `whisper.cpp` CLI fallback.
- 🔇 **AI Audio Polish & Silence Removal**: Automatic WebAudio silence cutting, FFmpeg mic noise reduction (`highpass + afftdn`) and voice normalization (`speechnorm`), plus background music mixing with FFmpeg `sidechaincompress` **Auto-Duck Under Voice**.
- 🪟 **Silent Tray Mode, Custom Output Folders & Dual Themes**: Stays cleanly in the Windows System Tray (`npm run start:tray`), lets you pick any drive/base folder while auto-organizing `Recordme\Screenshots`, `Recordme\Exports`, and `Recordme\Projects`, offers customizable global hotkeys + an in-app **How to Use Guide (`?`)**, and includes **Obsidian Dark** & **Alabaster Light** themes.

---

## ⌨️ Keyboard Shortcuts

All global hotkeys can be customized or disabled in **Settings (⚙️)**. Press **`?`** anywhere inside Studio to open the interactive **How to Use & Shortcuts Guide**.

### Global Windows Hotkeys (Work From Any App)

| Shortcut | Alternate | Action |
| --- | --- | --- |
| `Ctrl+Shift+2` | `PrtSc` | Instant Area Screenshot → auto-copies PNG to clipboard + corner toast |
| `Ctrl+Shift+3` | `Ctrl+PrtSc` | Instant Full-Screen Screenshot → auto-copies PNG to clipboard |
| `Ctrl+Shift+4` | `Shift+PrtSc` | Area Screenshot → open straight into Paint Studio |
| `Ctrl+Shift+T` | — | Area OCR → extract on-screen text (`~65 ms`) & copy to clipboard |
| `Ctrl+Shift+A` | — | **Area Resizer → Start Recording** (adjust capture box, hit `Enter` to record; press again to stop) |
| `Ctrl+Shift+V` | — | **Instant Start / Stop Screen Recording** (silent — no Recording Bar popup) |
| `Ctrl+Shift+R` | — | Show / hide floating Recording Bar (or stop active recording) |
| `Ctrl+Shift+E` | — | Open / focus Recordme Studio & Library from System Tray |
| `Esc` | — | Cancel active Snip or OCR overlay |

<details>
<summary><strong>Paint Studio &amp; Video Editor Shortcuts</strong></summary>

**Paint Studio**
- `V` / `P` / `H` — Select · Freehand Pen · Highlighter
- `A` / `L` / `R` / `O` — Arrow · Line · Rectangle · Circle / Ellipse
- `T` / `N` / `B` / `S` / `C` / `E` — Text · Step Numbers · Hide/Blur · Spotlight · Crop · Eraser
- `Ctrl+C` — Copy selected shape (or copy whole annotated screenshot if none selected)
- `Ctrl+Shift+C` — Always copy full annotated image to clipboard
- `Ctrl+V` / `Ctrl+D` / `Ctrl+Z` / `Ctrl+Y` / `Ctrl+S` / `Del`

**Video Motion Editor**
- `Space` — Play / Pause · `←` / `→` — Scrub ±0.25s (`Shift` for ±2s)
- `Alt + Click` — Add or retarget Zoom focus directly on the preview
- `C` / `Z` / `T` / `S` — Split clip · Add Zoom · Add Trim Cut · Add 2× Speed
- `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+D` / `Ctrl+Z` / `Ctrl+Y` / `Ctrl+S` / `Del` / `?`

</details>

---

## 🎙️ Groq Whisper Subtitles & Lyrics

Recordme includes fast cloud transcription for **subtitles and song lyrics** using **Groq Whisper** (free API key at [console.groq.com/keys](https://console.groq.com/keys)).

1. Copy `.env.example` to `.env` in the project root (or next to the packaged `.exe`):
   ```env
   GROQ_API_KEY=your_groq_api_key_here
   ```
   *(Or paste your key once inside **AI & Audio → Subtitles & Lyrics (Groq)** — it saves locally in `%APPDATA%\recordme\recordme-settings.json`.)*
2. Open any recorded or imported video and go to the **AI & Audio** tab.
3. Choose **`v3 Turbo (Fast)`** for speech or **`v3 Large (Best Lyrics)`** for songs, Hindi/Urdu/Punjabi, or multilingual vocals.
4. *(Optional)* Add a style hint like `Romanized Hinglish lyrics`, then click **Generate Subtitles / Lyrics**.

> Prefer 100% offline transcription? Click **`Local CLI`** in the same card to point at a local `whisper-cli.exe` and GGML `.bin` model.

---

## 🛡️ Privacy by Architecture

- **100% Local Capture & Storage**: All screen recordings, flat PNG screenshots, editable `.recodme` projects, and exports stay on your drive under `%USERPROFILE%\Videos\Recordme\` (or your custom base folder in **Settings**).
- **Offline Native OCR**: Screen text extraction uses the built-in Windows WinRT `OcrEngine` directly on your machine—nothing is uploaded.
- **Strictly Opt-In Cloud Subtitles**: Audio is only sent to Groq's Whisper API when you explicitly click **Generate Subtitles / Lyrics** using your own API key.
- **No Account, No Telemetry**: Recordme requires no sign-in and sends zero analytics or usage tracking.

---

## 💻 Building from Source

### Prerequisites
- **Windows 10 / 11** (x64)
- [Node.js](https://nodejs.org/) 20+ (Node 22 recommended)

### Clone & Run

```powershell
# 1. Clone the repository
git clone https://github.com/theshubzworld/RecordME.git
cd RecordME

# 2. Install dependencies
npm install

# 3. Build and launch Recordme Studio
npm start

# Optional: launch silently straight into Windows System Tray
npm run start:tray

# Optional: run in dev mode with Vite HMR
npm run dev
```

### Packaging the Windows `.exe`

```powershell
npm run package:win
```

Output is generated in `release/`:
- `release/Recordme Setup 1.2.1.exe` — Windows NSIS installer (custom install directory, Desktop & Start Menu shortcuts)

---

## 🤝 Contributing

**Contributions are warmly welcome!** Whether you want to add new Paint tools, refine motion presets, improve Windows capture performance, or fix edge cases:

1. Fork the repository and create a branch from `main`:
   ```bash
   git checkout -b feature/my-improvement
   ```
2. Run typecheck and production build to verify:
   ```bash
   npm run build
   ```
3. Commit your changes and open a Pull Request.

---

## 📄 License

Distributed under the **Apache License 2.0**. See [LICENSE](LICENSE) for full terms.

---

<p align="center">
  <img src="public/icons/recodme-48.png" width="40" height="40" alt="Recordme icon">
  <br>
  <strong>Recordme</strong> · <em>Your screen. Your story.</em><br>
  <sub>Crafted for Windows with ❤️ by <a href="https://github.com/theshubzworld">theshubzworld</a>.</sub>
</p>
