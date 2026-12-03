# Recodme Studio (Windows)

A fast, Windows-first desktop **Screen Recorder**, **ShareX-instant Screenshot & Paint Studio**, **Native Windows OCR**, and **Non-Destructive Motion Video Editor** built with Electron, React, TypeScript, Tailwind CSS, Zustand, and FFmpeg.

## Key Features

- **ShareX-Instant Screenshots & 13-Tool Paint Studio:** Freeze-frame area capture (`PrtSc` / `Ctrl+Shift+2`) with 4× pixel loupe (`#HEX` + coordinates), `< 5 ms` release-to-clipboard lossless PNG copy, floating corner preview toast (**Edit / Paint**, **OCR**, **Copy**, **Folder**, **Delete**), and a full non-destructive Paint Studio (Select, Pen, Highlighter, Curved/Straight Arrow, Line, Rectangle, Ellipse, Inline Text, Auto-Increment Step Badges, Hide/Blur/Pixelate/Blackout, Spotlight Focus, Non-Destructive Crop, Eraser, and 1-click Beautify Frame).
- **Offline Windows Native OCR (~65 ms):** Press `Ctrl+Shift+T` anywhere to drag over on-screen text (code, errors, PDFs, videos) and copy clean text straight to your clipboard via a resident Windows WinRT `OcrEngine` worker—zero extra models, 100% offline.
- **Silent Windows System Tray Mode & Customizable Hotkeys:** Runs quietly in your Windows tray (`npm run start:tray`), hides the Recording HUD until summoned (`Ctrl+Shift+R`), minimizes cleanly to tray on close (`X` / `Alt+F4`), and lets you customize every global hotkey in-app.
- **Screen Recording & Motion Video Editor:** Full screen, window, or custom region capture (`gdigrab -draw_mouse 0` + system audio loopback + mic + webcam), smooth auto-zoom & gimbal follow, 6 vector cursors, click effects, Keystroke HUD, **15 curated Mesh / Editorial Light / Deep Studio palettes** + 8 solid backdrops, macOS/Browser/Phone device frames, multi-track non-destructive timeline (Split, Trim, Speed, Blur, Annotations, Undo/Redo), and batch MP4 + 2-pass GIF export.
- **Groq Whisper API Subtitles & Song Lyrics + Audio Studio:** Generate word-level synced subtitles and song lyrics (`whisper-large-v3-turbo` / `whisper-large-v3`) with multi-line 9:16 Reels **Lyrics Pop** & **Karaoke** styles, `.SRT` export, WebAudio automatic silence removal, FFmpeg voice denoise/normalization, background music mixing with auto-ducking, and optional offline `whisper.cpp` CLI fallback.

## Quick Setup & Run

```bash
npm install
```

Optional: copy `.env.example` to `.env` and add your free Groq API key (from [console.groq.com/keys](https://console.groq.com/keys)) for 1-click Whisper subtitles & song lyrics:

```env
GROQ_API_KEY=your_groq_api_key_here
```

```bash
npm run dev          # Launch in development mode (Vite + Electron)
npm run build        # Typecheck + production bundle
npm start            # Launch production build
npm run start:tray   # Launch silently into Windows System Tray
npm run package:win  # Build Windows NSIS installer & portable .exe into release/
```

## Default Global Hotkeys

| Shortcut | Action |
|---|---|
| `PrtSc` or `Ctrl+Shift+2` | Instant Area Screenshot → auto-copies to clipboard + corner toast |
| `Ctrl+Shift+3` or `Ctrl+PrtSc` | Instant Full-Screen Screenshot → auto-copies to clipboard |
| `Ctrl+Shift+4` or `Shift+PrtSc` | Area Screenshot → open directly in Paint Studio |
| `Ctrl+Shift+T` | Area OCR → extract screen text (~65 ms) to clipboard |
| `Ctrl+Shift+R` | Show / hide floating Recording Bar (or stop active recording) |
| `Ctrl+Shift+E` | Open / focus Recodme Studio from tray |
