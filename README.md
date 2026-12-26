<div align="center">

<img src="public/brand/readme-banner.png" alt="Recordme — Screen recorder, instant snip, paint studio and offline OCR for Windows" width="100%">

<br>

### Record. Snap. Annotate. Extract text.
**A free, Windows-first capture studio that lives in your system tray, with no account and no subscription.**

<br>

<a href="https://github.com/theshubzworld/RecordME/releases/latest"><img src="https://img.shields.io/badge/%E2%AC%87%20Download-Windows%2010%20%2F%2011-e5483f?style=for-the-badge" alt="Download for Windows"></a>&nbsp;
<a href="https://theshubzworld.github.io/RecordME/"><img src="https://img.shields.io/badge/%F0%9F%8C%90%20Website-theshubzworld.github.io%2FRecordME-1c1b22?style=for-the-badge" alt="Recordme Website"></a>&nbsp;
<a href="https://buymeacoffee.com/shubzworld"><img src="https://img.shields.io/badge/%E2%98%95%20Buy%20Me%20a%20Coffee-Support%20Recordme-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=181920" alt="Buy Me a Coffee"></a>

<br>

[![Latest release](https://img.shields.io/github/v/release/theshubzworld/RecordME?style=flat-square&color=1c1b22&label=release)](https://github.com/theshubzworld/RecordME/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/theshubzworld/RecordME/total?style=flat-square&color=f59e0b)](https://github.com/theshubzworld/RecordME/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-e5483f?style=flat-square)](https://github.com/theshubzworld/RecordME/releases)
[![Built with](https://img.shields.io/badge/Electron%20%2B%20React%20%2B%20FFmpeg-1c1b22?style=flat-square)](#-building-from-source)
[![License](https://img.shields.io/badge/license-Apache%202.0-10b981?style=flat-square)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-f59e0b?style=flat-square)](#-contributing)

<br>

[**Why Recordme**](#-why-recordme) ·
[**Quick start**](#-quick-start) ·
[**Features**](#-features) ·
[**Shortcuts**](#-keyboard-shortcuts) ·
[**Folders**](#-where-your-files-go) ·
[**Lyrics & subtitles**](#-subtitles--lyrics-with-groq-whisper) ·
[**Privacy**](#-privacy-by-design) ·
[**Build**](#-building-from-source)

</div>

<sub>

> Unsigned Windows builds may show a SmartScreen prompt the first time you run the installer. Click **More info → Run anyway**, or build it yourself with `npm run package:win`.

</sub>

---

## ✨ Why Recordme

Recordme sits quietly in your **Windows system tray** until you need it. One keypress takes a screenshot, copies on-screen text, or starts a polished screen recording. Then a full editor opens when you want to refine the result.

| You want to… | Press | What happens |
| :-- | :-: | :-- |
| 📸 Grab part of the screen | `PrtSc` | Freeze-frame, drag, release. The PNG is on your clipboard in under 5 ms. |
| 🔍 Copy text from anywhere | `Ctrl+Shift+T` | Drag over text and it lands on your clipboard in about 65 ms, fully offline. |
| 🎯 Record just one area | `Ctrl+Shift+A` | A 1:1 freeze-frame resizer opens (works over YouTube & fullscreen video). Press `Enter` to record. |
| ⚡ Record the whole screen | `Ctrl+Shift+V` | Skips countdown and shows the compact recording timer. Press again to stop. |
| 🎬 Preview & edit captures | `Ctrl+Shift+E` | Browse visual previews & hover-play videos on Studio Home, or jump straight into editing. |

### Recordme at a glance

| | **Recordme** | Screen Studio | ShareX |
| :-- | :-: | :-: | :-: |
| Price | **Free, open source** | Paid license | Free, open source |
| Platform | Windows 10 / 11 | macOS only | Windows |
| Instant snip, corner toast and paint tools | ✅ (13 tools) | ❌ | ✅ |
| Offline native Windows OCR | ✅ (~65 ms) | ❌ | via Windows OCR |
| Auto-zoom, spring cursors and motion editor | ✅ | ✅ | ❌ |
| Word-synced lyrics and subtitles | ✅ (Groq Whisper) | captions | ❌ |
| Account required | **No** | License key | No |

---

## 🚀 Quick start

1. **Download** `Recordme Setup 1.3.2.exe` from the [latest release](https://github.com/theshubzworld/RecordME/releases/latest).
   - **SHA256 (`Recordme Setup 1.3.2.exe`):** `BC7F9854427D9990E1710F622040AAFA34D68C94BF934E9D88232AAA311ABB16`
2. **Run the installer.** You can pick the install folder, and it adds Desktop and Start Menu shortcuts.
3. **Close the window.** Recordme keeps running in the system tray, so your hotkeys stay ready.
4. Press `PrtSc`, `Ctrl+Shift+A` or `Ctrl+Shift+V` from any app.

> 💡 Press **`?`** inside Studio any time for the built-in **How to Use & Shortcuts** guide. Every hotkey can be rebound in **Settings ⚙️**.

---

## 🧰 Features

### 📸 Screenshots and Paint Studio

- **Freeze-frame capture + auto window snap.** The screen freezes so menus stay put, hovering highlights any open app window (exact Win32 DWM bounds, zero shadow halo) for 1-click capture, or drag freely with a 4× pixel loupe (`#HEX` + coordinates).
- **Corner toast.** A preview appears bottom-right with **Edit**, **OCR**, **Copy**, **Folder** and **Delete**.
- **Flat PNG files.** Every screenshot is a normal `.png` in your folder. Annotation data lives in a hidden sidecar, so edits stay non-destructive.
- **13 annotation tools:** Select, Pen, Highlighter, Arrow, Line, Rectangle, Ellipse, Text, numbered Step Badges, Hide/Redact (blur, pixelate or blackout), Spotlight, Crop and Eraser.
- **Clipboard to canvas.** Press `Ctrl+V` on the Home screen to annotate any copied image.

### ✨ Beautify and backdrops

Wrap screenshots or recordings in a backdrop with rounded corners and a soft shadow.

| Collection | Palettes |
| :-- | :-- |
| **Vibrant Mesh** | Sequoia Sunset · Indigo Bloom · Pacific Glass · Warm Peach · Emerald Lagoon |
| **Editorial Light** | Alabaster Mist · Cotton Sky · Warm Linen · Nordic Frost · Sage Porcelain |
| **Deep Studio** | Obsidian Violet · Midnight Sapphire · Northern Lights · Velvet Plum · Graphite Pro |
| **Solid** | 8 studio swatches |

Pair any backdrop with a macOS, Browser, Phone or Violet-rim device frame.

### 🔍 Offline OCR

Press `Ctrl+Shift+T` and drag over code, error dialogs, PDFs or video frames. Recognition runs on a resident Windows `OcrEngine` worker, so nothing is uploaded and no model is downloaded.

### 🎬 Screen recording

- **Three ways to start:**
  - **Area Resizer (`Ctrl+Shift+A`)** — captures a 1:1 full-display freeze-frame (stays crystal-clear over YouTube, hardware-accelerated video, and fullscreen apps), supports **Snap Window (`W` / `Alt`+hover)** + presets (`16:9`, `9:16`, `1:1`, `Full`), remembers your last frame, and starts recording the instant you press `Enter`.
  - **Instant full-screen (`Ctrl+Shift+V`)** — skips the countdown and shows a compact timer with audio levels.
  - **Floating Studio Recording Bar (`Ctrl+Shift+R`)** — redesigned 4-zone floating dock for choosing Screen, Window, or Area along with input controls for Mic, System Audio, Webcam, Countdown (`0s / 3s / 5s`), Teleprompter, and Capture-Hide Shield.
- **Cursor-free capture.** FFmpeg `gdigrab -draw_mouse 0` records without the OS cursor. Recordme draws its own smooth vector cursor instead, so you never get a doubled pointer.
- **Everything in one take:** system audio loopback, microphone, webcam, and a capture-hidden teleprompter.
- **Telemetry.** New recordings retain clicks, cursor movement and keyboard shortcuts. Ordinary typed characters are discarded.

### 🖼️ Visual Studio previews & Quick Peek

- **Recent Captures gallery on Home.** See visual thumbnails of your latest screenshots and recordings the moment you open Studio, with `All`, `Videos`, and `Shots` filters.
- **Visual Library drawer.** Every recording and screenshot shows a crisp 16:9 thumbnail with resolution or duration pills, plus Rename, Duplicate, Reveal, and Delete.
- **Hover-to-play video previews.** Move your mouse over any video card on Home or in the Library to preview it silently in place.
- **Quick Peek lightbox.** Click the eye icon on any card to inspect a full-resolution screenshot or watch a video with audio right inside Studio—with 1-click **Copy PNG**, **Show in Folder**, or **Open in Paint Studio / Video Editor**.

### 🎞️ Motion editor

- **Smart auto-zoom** from clicks and dwells, with cursor-following pan and 6 vector cursors.
- **Keystroke HUD**, spring cursor effects and dynamic webcam scenes (or attach any external facecam video).
- **Multi-track timeline.** Split, trim, speed-ramp, blur regions, annotations, cut, copy, paste, undo and redo.
- **Export** to MP4 or a 2-pass GIF, in several aspect ratios at once (16:9, 9:16, 1:1).

### 🎙️ Audio and AI polish

- **Subtitles and lyrics** through Groq Whisper (see [below](#-subtitles--lyrics-with-groq-whisper)).
- **Silence removal**, mic noise reduction (`highpass + afftdn`) and voice normalisation (`speechnorm`).
- **Background music** with `sidechaincompress` auto-duck under your voice.

### 🪟 Tray, themes and settings

- Runs silently in the tray (`npm run start:tray`) with a freeform **Studio Clapper** icon, plus an optional start-with-Windows toggle.
- Choose what a tray left-click does: Area Shot, Area Record, Instant Record, Record Bar or Studio.
- **Obsidian Dark** and **Alabaster Light** themes across Studio and the floating Recording Bar.
- Pick any base folder and Recordme creates `Recordme\Screenshots`, `Exports` and `Projects` for you.
- **Windows updates.** Right-click the tray icon and choose **Check for Updates**, or use the arrow in Studio or the button in Settings. Studio checks for stable releases on startup. Choose **Download update** to download in the background, then **Install and Close** to launch Windows Setup. Finish recordings and exports first. The installed Windows app verifies the size and SHA-256 digest of the matching Recordme Setup executable from `theshubzworld/RecordME`. If verification metadata is missing, open **Releases** to review the release manually.

---

## ⌨️ Keyboard shortcuts

Global hotkeys work from any app and are all rebindable in **Settings ⚙️**.

| Shortcut | Alternate | Action |
| :-- | :-: | :-- |
| `Ctrl+Shift+2` | `PrtSc` | Area screenshot, copied to clipboard with a corner toast |
| `Ctrl+Shift+3` | `Ctrl+PrtSc` | Full-screen screenshot, copied to clipboard |
| `Ctrl+Shift+4` | `Shift+PrtSc` | Area screenshot opened straight in Paint Studio |
| `Ctrl+Shift+T` | — | Area OCR: extract on-screen text to clipboard |
| `Ctrl+Shift+A` | — | **Area Resizer.** Adjust the box, press `Enter`, recording starts. Press again for controls. |
| `Ctrl+Shift+V` | — | **Instant record** with timer and meters. Press again to stop. |
| `Ctrl+Shift+R` | — | Show or hide setup, or expand and collapse the active recording bar |
| `Ctrl+Shift+E` | — | Open Recordme Studio and Library |
| `Esc` | — | Cancel any snip, OCR or resizer overlay |

<details>
<summary><b>🎨 Paint Studio shortcuts</b></summary>

<br>

| Keys | Action |
| :-- | :-- |
| `V` `P` `H` | Select · Pen · Highlighter |
| `A` `L` `R` `O` | Arrow · Line · Rectangle · Ellipse |
| `T` `N` `B` `S` `C` `E` | Text · Step badges · Hide/Blur · Spotlight · Crop · Eraser |
| `Ctrl+C` | Copy the selected shape, or the whole image if nothing is selected |
| `Ctrl+Shift+C` | Always copy the full annotated image |
| `Ctrl+V` · `Ctrl+D` | Paste · Duplicate |
| `Ctrl+Z` · `Ctrl+Y` | Undo · Redo |
| `Ctrl+S` · `Del` | Save · Delete selected |

</details>

<details>
<summary><b>🎬 Video editor shortcuts</b></summary>

<br>

| Keys | Action |
| :-- | :-- |
| `Space` | Play / pause |
| `←` `→` | Scrub ±0.25 s (`Shift` for ±2 s) |
| `Alt+Click` | Add or retarget a zoom on the preview |
| `C` `Z` `T` `S` | Split clip · Add zoom · Add trim cut · Add 2× speed |
| `Ctrl+X` `Ctrl+C` `Ctrl+V` `Ctrl+D` | Cut · Copy · Paste at playhead · Duplicate |
| `Ctrl+Z` `Ctrl+Y` `Ctrl+S` | Undo · Redo · Save |
| `Del` | Delete the selected item |
| `?` | Toggle the How to Use guide |

</details>

---

## 📁 Where your files go

By default everything lives under `%USERPROFILE%\Videos\Recordme\`:

```text
Videos\Recordme\
├── Screenshots\    ← flat, visible .png files (annotation data in a hidden .recodme-meta\)
├── Exports\        ← MP4, GIF, snapshots and .SRT files
└── Projects\       ← editable video projects (*.recodme)
```

Open **Settings ⚙️ → Output & Storage Folders** to:

- **Pick Base Folder…** to move all three at once. Recordme creates `Recordme\Screenshots`, `Exports` and `Projects` inside whatever you choose.
- **Browse…** to change a single folder, or **Reset** to go back to the default.
- **Flatten Old Shot Folders → PNGs** to convert screenshots from older versions into plain PNG files.

Settings are stored in `%APPDATA%\recordme\recordme-settings.json`. If you used an earlier build, your hotkeys, folders and API key are migrated automatically on first launch.

---

## 🎙️ Subtitles & lyrics with Groq Whisper

Generate word-synced subtitles and song lyrics in roughly 0.4 to 2 seconds. You'll need a free API key from [console.groq.com/keys](https://console.groq.com/keys).

1. Add your key. Either copy `.env.example` to `.env` (project root, or next to the packaged `.exe`):
   ```env
   GROQ_API_KEY=your_groq_api_key_here
   ```
   or paste it once under **AI & Audio → Subtitles & Lyrics (Groq)**.
2. Open a recorded or imported video and go to the **AI & Audio** tab.
3. Choose a model:

   | Model | Best for |
   | :-- | :-- |
   | `whisper-large-v3-turbo` | Fast speech transcription |
   | `whisper-large-v3` | Songs, Hindi, Urdu, Punjabi, Hinglish and multilingual vocals |

4. Optionally add a style hint such as `Romanized Hinglish lyrics`, then click **Generate Subtitles / Lyrics**.
5. Pick a style: **Lyrics Pop**, **Karaoke Pill**, **Fade** or **Classic**. Edit any line, or export an `.SRT`.

> Prefer fully offline? Choose **Local CLI** in the same card to use your own `whisper-cli.exe` and a GGML model.

---

## 🛡️ Privacy by design

- **Local by default.** Recordings, screenshots, projects and exports stay on your drive.
- **Offline OCR.** Text extraction uses the built-in Windows `OcrEngine`. Nothing is uploaded.
- **Cloud only when you ask.** Audio goes to Groq only when you click **Generate Subtitles / Lyrics**, using your own key.
- **No account, no telemetry.** Recordme never asks you to sign in and sends no analytics.
- **Keys stay out of git.** `.env` is git-ignored.

---

## 💻 Building from source

**Requirements:** Windows 10 / 11 (x64) and [Node.js](https://nodejs.org/) 20+ (22 recommended).

```powershell
# 1. Clone
git clone https://github.com/theshubzworld/RecordME.git
cd RecordME

# 2. Install
npm install

# 3. Build and launch
npm start

# Launch silently into the system tray
npm run start:tray

# Dev mode with Vite hot reload
npm run dev
```

| Script | What it does |
| :-- | :-- |
| `npm start` | Type-check, build and launch the app |
| `npm run start:tray` | Same, but starts hidden in the tray |
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Type-check and production build (`tsc`, Vite, esbuild) |
| `npm run package:win` | Build the Windows NSIS installer into `release/` |

### Packaging

```powershell
npm run package:win
```

The installer is written to `release/Recordme Setup <version>.exe`. It lets you choose the install directory and adds Desktop and Start Menu shortcuts.

<details>
<summary><b>🗂️ Project layout</b></summary>

<br>

```text
electron/    Main process: tray, hotkeys, capture, FFmpeg, OCR, Groq, storage
shared/      Types and presets used by both processes
src/
├── windows/     HUD, editor, region resizer, snip overlay, toast, countdown
├── components/  Editor UI: timeline, inspector, previews, settings, export, shortcuts
├── engine/      Canvas compositor and exporter
└── store/       Editor state
public/      Icons and brand assets
```

</details>

---

## 🤝 Contributing

Contributions are very welcome, whether that's new Paint tools, motion presets, capture performance, or edge-case fixes.

1. Fork the repo and branch from `main`:
   ```bash
   git checkout -b feature/my-improvement
   ```
2. Make your change, then confirm it builds cleanly:
   ```bash
   npm run build
   ```
3. Commit and open a Pull Request.

Found a bug or have an idea? [Open an issue](https://github.com/theshubzworld/RecordME/issues).

---

## 🧩 More apps by Shubz World

<table>
  <tr>
    <td align="center" width="52">
      <a href="https://theshubzworld.github.io/InstaGrab-iOS/">
        <img src="docs/assets/instagrab-icon-128.png" width="36" height="36" alt="InstaGrab" />
      </a>
    </td>
    <td>
      <strong><a href="https://theshubzworld.github.io/InstaGrab-iOS/">InstaGrab</a></strong> &nbsp;·&nbsp; <a href="https://theshubzworld.github.io/InstaGrab-iOS/">Website</a> &nbsp;·&nbsp; <a href="https://github.com/theshubzworld/InstaGrab-iOS">GitHub</a><br />
      <sub>Native SwiftUI iPhone app &amp; Share Extension — Quick Grab authorized Instagram Reels, photos &amp; carousels straight to an offline Library and add-only Photos.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="52">
      <a href="https://theshubzworld.github.io/Reword-iOS/">
        <img src="docs/assets/reword-icon-128.png" width="36" height="36" alt="Reword" />
      </a>
    </td>
    <td>
      <strong><a href="https://theshubzworld.github.io/Reword-iOS/">Reword</a></strong> &nbsp;·&nbsp; <a href="https://theshubzworld.github.io/Reword-iOS/">Website</a> &nbsp;·&nbsp; <a href="https://github.com/theshubzworld/Reword-iOS">GitHub</a><br />
      <sub>Type. Fix. Humanize. Reply. Full daily QWERTY iPhone AI keyboard with 20 writing actions, 4 studio themes, voice notes &amp; 9 BYOK AI providers.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="52">
      <a href="https://theshubzworld.github.io/ShutDaCut/">
        <img src="docs/assets/shutdacut-icon-128.png" width="36" height="36" alt="ShutDaCut" />
      </a>
    </td>
    <td>
      <strong><a href="https://theshubzworld.github.io/ShutDaCut/">ShutDaCut</a></strong> &nbsp;·&nbsp; <a href="https://theshubzworld.github.io/ShutDaCut/">Website</a> &nbsp;·&nbsp; <a href="https://github.com/theshubzworld/ShutDaCut">GitHub</a><br />
      <sub>Free, local-first AI video editor for Windows — 60fps multi-track timeline, Groq Whisper word-synced lyrics, Premiere Color &amp; WebAudio EQ, 4 Studio Themes &amp; NVIDIA NVENC + optional RTX NGX 4K upscaling.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="52">
      <a href="https://theshubzworld.github.io/SliceRing/">
        <img src="docs/assets/slicering-icon-128.png" width="36" height="36" alt="SliceRing" />
      </a>
    </td>
    <td>
      <strong><a href="https://theshubzworld.github.io/SliceRing/">SliceRing</a></strong> &nbsp;·&nbsp; <a href="https://theshubzworld.github.io/SliceRing/">Website</a> &nbsp;·&nbsp; <a href="https://github.com/theshubzworld/SliceRing">GitHub</a><br />
      <sub>Hold <code>Space</code> on any file in Windows Explorer or Desktop for 35+ instant local actions — live exact-KB compression, visual trimmer, 600 DPI PDF to PNG &amp; one-click Undo.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="52">
      <a href="https://theshubzworld.github.io/OwliO/">
        <img src="docs/assets/owlio-icon-128.png" width="36" height="36" alt="Owlio" />
      </a>
    </td>
    <td>
      <strong><a href="https://theshubzworld.github.io/OwliO/">Owlio</a></strong> &nbsp;·&nbsp; <a href="https://theshubzworld.github.io/OwliO/">Website</a> &nbsp;·&nbsp; <a href="https://github.com/theshubzworld/OwliO">GitHub</a><br />
      <sub>Free, 100% offline Windows voice typing across 100+ languages, 27 Indian languages &amp; Hinglish powered by local Whisper, Bodhan Flex &amp; Parakeet TDT.</sub>
    </td>
  </tr>
</table>

---

## 📄 License

Released under the **Apache License 2.0**. See [LICENSE](LICENSE) for the full terms.

<br>

<div align="center">

<img src="public/icons/recodme-48.png" width="44" height="44" alt="Recordme icon">

**Recordme** · *Your screen. Your story.*

<sub>Crafted for Windows with ❤️ by <a href="https://github.com/theshubzworld">Shubz World (@theshubzworld)</a> · <a href="https://theinstadna.com">theinstadna.com</a> · Instagram: <a href="https://instagram.com/theinstadna">@theinstadna</a> · <a href="https://instagram.com/shubz.ai.labs">@shubz.ai.labs</a></sub>

<br><br>

<a href="https://buymeacoffee.com/shubzworld"><img src="https://img.shields.io/badge/%E2%98%95%20Buy%20Me%20a%20Coffee-Support%20Shubz%20World-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=181920" alt="Buy Me a Coffee"></a>

</div>
