(() => {
  const REPO = 'theshubzworld/RecordME';
  const FALLBACK_VERSION = 'v1.3.1';
  const FALLBACK_DOWNLOAD = `https://github.com/${REPO}/releases/latest`;

  // 1. 4-Theme Studio Switcher (Warm Paper, Matcha Cream, Carbon Dark, Midnight Espresso)
  const THEMES = [
    { id: 'paper', name: 'Warm Paper', dot: '#fbf7ee' },
    { id: 'matcha', name: 'Matcha Cream', dot: '#dcecd5' },
    { id: 'dark', name: 'Carbon Dark', dot: '#14151e' },
    { id: 'espresso', name: 'Midnight Espresso', dot: '#3b2618' },
  ];

  const root = document.documentElement;
  function setTheme(themeId) {
    const valid = THEMES.some((t) => t.id === themeId);
    const chosen = valid ? themeId : 'paper';
    root.dataset.theme = chosen;
    try {
      localStorage.setItem('recordme-site-theme', chosen);
    } catch {}
    document.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setTheme === chosen);
    });
    document.querySelectorAll('[data-swatch-theme]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.swatchTheme === chosen);
    });
  }

  let savedTheme = 'paper';
  try {
    const raw = localStorage.getItem('recordme-site-theme');
    if (raw === 'light') savedTheme = 'paper';
    else if (raw) savedTheme = raw;
  } catch {}

  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.dataset.setTheme));
  });

  const themeGrid = document.getElementById('theme-grid');
  if (themeGrid) {
    themeGrid.innerHTML = THEMES.map(
      (t) =>
        `<button type="button" class="swatch-btn" data-swatch-theme="${t.id}">` +
        `<span class="swatch-dot" style="background:${t.dot}"></span>` +
        `<span>${t.name}</span></button>`
    ).join('');
    themeGrid.querySelectorAll('[data-swatch-theme]').forEach((btn) => {
      btn.addEventListener('click', () => setTheme(btn.dataset.swatchTheme));
    });
  }
  setTheme(savedTheme);

  // 2. Interactive Hero Studio Monitor Modes
  const HERO_MODES = {
    snip: {
      title: 'Recordme_Snip · DWM Auto-Snap',
      bg: 'linear-gradient(135deg, #2d234a 0%, #5a2748 48%, #a6542b 100%)',
      badgeTop: 'Window Snapped · 1280 × 720 px',
      pillDark: '● Instant Freeze-Frame',
      pillAmber: '4× #HEX Loupe',
      headline: 'Hover any app window. Click once to snap.',
      desc: 'Win32 DWM bounds highlight open windows in 0 ms with zero shadow halo — PNG lands on your clipboard in under 5 ms.',
      footerLeft: '13 Paint Tools · Flat PNGs',
      pillGreen: 'Copied < 5 ms ✓',
      status: 'PrtSc · Ready',
      scale: 'scale(1)',
      border: '#e5483f',
    },
    area: {
      title: 'Recordme_Capture · 60 FPS CFR',
      bg: 'linear-gradient(135deg, #1b2845 0%, #274060 55%, #5c374c 100%)',
      badgeTop: '1920 × 1080 · CFR Zero-Drift',
      pillDark: '● Recording Area',
      pillAmber: 'WASAPI + Mic Synced',
      headline: 'Record any exact region — even over YouTube.',
      desc: '1:1 opaque freeze-frame resizer with W-key Window Snap, cursor-free FFmpeg capture, and locked A/V timestamps.',
      footerLeft: 'MP4 + 2-Pass GIF Export',
      pillGreen: 'CFR 60/1 Locked ✓',
      status: 'Ctrl+Shift+A · Live',
      scale: 'scale(1.02)',
      border: '#e5483f',
    },
    ocr: {
      title: 'Recordme_OCR · Offline WinRT',
      bg: 'linear-gradient(135deg, #0f3d3e 0%, #1d5b5e 52%, #2c3e50 100%)',
      badgeTop: 'OcrEngine · 100% Local',
      pillDark: '● Text Extracted',
      pillAmber: 'Zero Cloud Upload',
      headline: 'Copy text from videos, PDFs, or error dialogs.',
      desc: 'A pre-warmed Windows WinRT OcrEngine worker extracts clean text directly to your clipboard in ~65 ms — completely offline.',
      footerLeft: 'No AI model download needed',
      pillGreen: 'OCR 65 ms ✓',
      status: 'Ctrl+Shift+T · Local',
      scale: 'scale(1)',
      border: '#10b981',
    },
    studio: {
      title: 'Recordme_Studio · Motion Editor',
      bg: 'linear-gradient(135deg, #2b1d4e 0%, #4b2a78 48%, #b23a5a 100%)',
      badgeTop: 'Smart Auto-Zoom · 2.2× Glide',
      pillDark: '● Master-Clock Preview',
      pillAmber: '15 Studio Backdrops',
      headline: 'Auto-zoom, spring cursors, and synced lyrics.',
      desc: 'Clicks and dwells automatically build smooth camera zooms, paired with keystroke HUD, blur redaction, and multi-aspect export.',
      footerLeft: '16:9 · 9:16 · 1:1 Batch',
      pillGreen: 'Zero Flicker ✓',
      status: 'Ctrl+Shift+E · Studio',
      scale: 'scale(1.04)',
      border: '#f59e0b',
    },
  };

  function setHeroMode(key) {
    const m = HERO_MODES[key];
    if (!m) return;
    document.querySelectorAll('.dock-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === key);
    });
    const el = (id) => document.getElementById(id);
    if (el('monitor-title')) el('monitor-title').textContent = m.title;
    if (el('monitor-stage')) el('monitor-stage').style.background = m.bg;
    if (el('stage-frame')) {
      el('stage-frame').style.transform = m.scale;
      el('stage-frame').style.borderColor = m.border;
    }
    if (el('stage-badge-top')) el('stage-badge-top').textContent = m.badgeTop;
    if (el('stage-pill-dark')) el('stage-pill-dark').textContent = m.pillDark;
    if (el('stage-pill-amber')) el('stage-pill-amber').textContent = m.pillAmber;
    if (el('stage-headline')) el('stage-headline').textContent = m.headline;
    if (el('stage-desc')) el('stage-desc').textContent = m.desc;
    if (el('stage-footer-left')) el('stage-footer-left').textContent = m.footerLeft;
    if (el('stage-pill-green')) el('stage-pill-green').textContent = m.pillGreen;
    if (el('dock-status')) el('dock-status').textContent = m.status;
  }

  document.querySelectorAll('.dock-tab').forEach((btn) => {
    btn.addEventListener('click', () => setHeroMode(btn.dataset.mode));
  });
  setHeroMode('snip');

  // 3. Interactive Studio Backdrop Swatches
  const BACKDROPS = [
    { name: 'Sequoia Sunset', collection: 'Vibrant Mesh', css: 'linear-gradient(135deg, #f97316 0%, #e11d48 52%, #4c1d95 100%)' },
    { name: 'Indigo Bloom', collection: 'Vibrant Mesh', css: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #ec4899 100%)' },
    { name: 'Emerald Lagoon', collection: 'Vibrant Mesh', css: 'linear-gradient(135deg, #059669 0%, #0d9488 52%, #1e3a8a 100%)' },
    { name: 'Obsidian Violet', collection: 'Deep Studio', css: 'linear-gradient(135deg, #0f172a 0%, #312e81 55%, #581c87 100%)' },
    { name: 'Alabaster Mist', collection: 'Editorial Light', css: 'linear-gradient(135deg, #f8fafc 0%, #e2e8f0 52%, #cbd5e1 100%)' },
    { name: 'Warm Peach', collection: 'Vibrant Mesh', css: 'linear-gradient(135deg, #fde68a 0%, #fb923c 50%, #e5483f 100%)' },
  ];

  const swatchGrid = document.getElementById('swatch-grid');
  const backdropCanvas = document.getElementById('backdrop-canvas');
  const backdropNameLabel = document.getElementById('backdrop-active-name');

  if (swatchGrid && backdropCanvas) {
    BACKDROPS.forEach((b, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch-btn${idx === 0 ? ' active' : ''}`;
      btn.innerHTML = `<span class="swatch-dot" style="background:${b.css}"></span><span>${b.name}</span>`;
      btn.addEventListener('click', () => {
        swatchGrid.querySelectorAll('.swatch-btn').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
        backdropCanvas.style.background = b.css;
        if (backdropNameLabel) backdropNameLabel.textContent = `${b.name} · ${b.collection}`;
      });
      swatchGrid.appendChild(btn);
    });
    backdropCanvas.style.background = BACKDROPS[0].css;
  }

  // 4. Tabbed Keyboard Shortcuts
  const SHORTCUTS = {
    global: [
      { action: 'Area screenshot + corner toast', sub: 'Hover any window to 1-click snap, or drag freely', keys: ['PrtSc'] },
      { action: 'Offline WinRT OCR to clipboard', sub: 'Extract text from videos, dialogs & PDFs (~65 ms)', keys: ['Ctrl', 'Shift', 'T'] },
      { action: 'Area Resizer → Instant Record', sub: '1:1 freeze-frame resizer + W-key Window Snap', keys: ['Ctrl', 'Shift', 'A'] },
      { action: 'Instant Full-Screen Record', sub: 'Starts & stops silently with zero bar or countdown', keys: ['Ctrl', 'Shift', 'V'] },
      { action: 'Toggle Floating Recording Bar', sub: '4-zone studio dock for Mic, System, Cam & Teleprompter', keys: ['Ctrl', 'Shift', 'R'] },
      { action: 'Area Screenshot → Paint Studio', sub: 'Jump straight into 13 annotation & redaction tools', keys: ['Ctrl', 'Shift', '4'] },
      { action: 'Full-Screen Screenshot', sub: 'Instant full-display PNG to clipboard & folder', keys: ['Ctrl', 'Shift', '3'] },
      { action: 'Open Recordme Studio & Library', sub: 'Browse visual previews, hover-play videos & edit', keys: ['Ctrl', 'Shift', 'E'] },
    ],
    paint: [
      { action: 'Select · Pen · Highlighter', sub: 'Switch drawing tools immediately', keys: ['V', 'P', 'H'] },
      { action: 'Arrow · Line · Rectangle · Ellipse', sub: 'Crisp vector callouts & shapes', keys: ['A', 'L', 'R', 'O'] },
      { action: 'Text · Step Badges · Redact/Blur', sub: 'Auto-numbered badges + blur/pixelate/blackout', keys: ['T', 'N', 'B'] },
      { action: 'Spotlight · Crop · Eraser', sub: 'Dim surroundings or trim frame cleanly', keys: ['S', 'C', 'E'] },
      { action: 'Copy full annotated PNG', sub: 'Always copies full flattened canvas to clipboard', keys: ['Ctrl', 'Shift', 'C'] },
      { action: 'Undo · Redo · Save PNG', sub: 'Non-destructive sidecar preserves every layer', keys: ['Ctrl', 'Z', 'S'] },
    ],
    editor: [
      { action: 'Play / Pause Master-Clock Preview', sub: 'Flicker-free hardware video clock', keys: ['Space'] },
      { action: 'Scrub ±0.25 s (Shift for ±2 s)', sub: 'Instant frame seeking on 2-sec keyframes', keys: ['←', '→'] },
      { action: 'Add or retarget Zoom on Preview', sub: 'Click exact focal point right on stage', keys: ['Alt', 'Click'] },
      { action: 'Split · Zoom · Trim · 2× Speed', sub: 'Single-key multi-track timeline editing', keys: ['C', 'Z', 'T', 'S'] },
      { action: 'Cut · Copy · Paste at Playhead', sub: 'Move zoom, blur, or clips cleanly across timeline', keys: ['Ctrl', 'X', 'V'] },
      { action: 'Open Built-In Shortcut Guide', sub: 'Quick reference overlay inside Studio', keys: ['?'] },
    ],
  };

  const shortcutList = document.getElementById('shortcut-list');
  function renderShortcuts(tabKey) {
    if (!shortcutList) return;
    document.querySelectorAll('.shortcut-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.tab === tabKey);
    });
    const rows = SHORTCUTS[tabKey] || [];
    shortcutList.innerHTML = rows
      .map(
        (r) => `
      <div class="shortcut-row">
        <div>
          <div class="shortcut-action">${r.action}</div>
          <div class="shortcut-sub">${r.sub}</div>
        </div>
        <div class="kbd-group">${r.keys.map((k) => `<kbd class="key">${k}</kbd>`).join('')}</div>
      </div>`
      )
      .join('');
  }

  document.querySelectorAll('.shortcut-tab').forEach((btn) => {
    btn.addEventListener('click', () => renderShortcuts(btn.dataset.tab));
  });
  renderShortcuts('global');

  // 5. Live GitHub Releases API hydration (always points to latest Windows .exe installer!)
  async function loadLatestRelease() {
    try {
      const [latestRes, allRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json' },
        }),
        fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
          headers: { Accept: 'application/vnd.github+json' },
        }),
      ]);

      if (latestRes.ok) {
        const latest = await latestRes.json();
        const tag = latest.tag_name || FALLBACK_VERSION;
        const exe = (latest.assets || []).find((a) => /\.exe$/i.test(a.name || ''));
        const downloadUrl = exe?.browser_download_url || latest.html_url || FALLBACK_DOWNLOAD;
        const sizeMb = exe?.size ? `${(exe.size / (1024 * 1024)).toFixed(1)} MB` : '~188 MB';

        document.querySelectorAll('[data-download-exe]').forEach((a) => {
          a.setAttribute('href', downloadUrl);
        });
        document.querySelectorAll('[data-latest-version]').forEach((el) => {
          el.textContent = tag;
        });
        const sizeEl = document.getElementById('latest-size');
        if (sizeEl) sizeEl.textContent = sizeMb;

        const dateEl = document.getElementById('latest-date');
        if (dateEl && latest.published_at) {
          const dt = new Date(latest.published_at);
          dateEl.textContent = dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
        }

        const notesList = document.getElementById('latest-notes-list');
        if (notesList && latest.body) {
          const bullets = latest.body
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => /^[-*]\s+/.test(l))
            .slice(0, 4)
            .map((l) => l.replace(/^[-*]\s+/, '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>'));
          if (bullets.length > 0) {
            notesList.innerHTML = bullets.map((b) => `<li>${b}</li>`).join('');
          }
        }
      }

      if (allRes.ok) {
        const releases = await allRes.json();
        let totalDownloads = 0;
        for (const r of releases) {
          for (const a of r.assets || []) {
            totalDownloads += a.download_count || 0;
          }
        }
        const dlEl = document.getElementById('total-downloads');
        if (dlEl && totalDownloads > 0) {
          dlEl.textContent = totalDownloads.toLocaleString();
        }
      }
    } catch {
      // Keep crisp static fallback values silently
    }
  }

  loadLatestRelease();
})();
