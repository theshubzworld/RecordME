import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { AppSettings } from '../shared/types';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  hotkeys: {
    areaScreenshot: 'CommandOrControl+Shift+2',
    fullScreenshot: 'CommandOrControl+Shift+3',
    areaPaintScreenshot: 'CommandOrControl+Shift+4',
    areaOcr: 'CommandOrControl+Shift+T',
    areaRecord: 'CommandOrControl+Shift+A',
    instantRecord: 'CommandOrControl+Shift+V',
    toggleRecordHud: 'CommandOrControl+Shift+R',
    openStudio: 'CommandOrControl+Shift+E',
  },
  usePrintScreenKey: true,
  hideHudOnStartup: true,
  minimizeToTrayOnClose: true,
  launchAtLogin: false,
  trayClickAction: 'area-screenshot',
  groqApiKey: '',
  groqWhisperModel: 'whisper-large-v3-turbo',
  storage: {
    screenshotsDir: '',
    exportsDir: '',
    projectsDir: '',
  },
};

function readEnvVar(name: string): string {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;

  const roots = Array.from(
    new Set([
      process.env.PORTABLE_EXECUTABLE_DIR || '',
      path.dirname(process.execPath),
      process.cwd(),
      (() => {
        try {
          return app.getAppPath();
        } catch {
          return '';
        }
      })(),
      path.resolve(__dirname, '..'),
    ].filter(Boolean))
  );

  for (const root of roots) {
    for (const fileName of ['.env.local', '.env']) {
      const envFile = path.join(root, fileName);
      if (!fs.existsSync(envFile)) continue;
      try {
        const lines = fs.readFileSync(envFile, 'utf-8').split(/\r?\n/);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          const eq = line.indexOf('=');
          if (eq <= 0) continue;
          const k = line.slice(0, eq).trim();
          if (k !== name) continue;
          const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2').trim();
          if (val) return val;
        }
      } catch {
        // ignore unreadable env file
      }
    }
  }
  return '';
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'recordme-settings.json');
}

function getLegacySettingsPath(): string {
  // Automatically migrate saved hotkeys, custom folders & Groq API key from earlier Recodme builds
  return path.join(app.getPath('appData'), 'recodme', 'recodme-settings.json');
}

export function loadAppSettings(): AppSettings {
  const envGroqKey = readEnvVar('GROQ_API_KEY');
  const file = getSettingsPath();
  const sourceFile = fs.existsSync(file)
    ? file
    : fs.existsSync(getLegacySettingsPath())
      ? getLegacySettingsPath()
      : null;
  if (!sourceFile) {
    return {
      ...DEFAULT_APP_SETTINGS,
      groqApiKey: envGroqKey,
      hotkeys: { ...DEFAULT_APP_SETTINGS.hotkeys },
      storage: { ...DEFAULT_APP_SETTINGS.storage },
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(sourceFile, 'utf-8')) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...raw,
      groqApiKey: (raw.groqApiKey || '').trim() || envGroqKey,
      hotkeys: {
        ...DEFAULT_APP_SETTINGS.hotkeys,
        ...(raw.hotkeys || {}),
      },
      storage: {
        ...DEFAULT_APP_SETTINGS.storage,
        ...(raw.storage || {}),
      },
    };
  } catch {
    return {
      ...DEFAULT_APP_SETTINGS,
      groqApiKey: envGroqKey,
      hotkeys: { ...DEFAULT_APP_SETTINGS.hotkeys },
      storage: { ...DEFAULT_APP_SETTINGS.storage },
    };
  }
}

export function saveAppSettings(next: AppSettings): AppSettings {
  const file = getSettingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}
