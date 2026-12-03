import { create } from 'zustand';

export type ThemeMode = 'auto' | 'light' | 'dark';

interface ThemeState {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (mode: ThemeMode) => void;
}

const STORAGE_KEY = 'recodme.themeMode';

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyThemeToDom(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(mode);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.classList.toggle('dark', resolved === 'dark');
  return resolved;
}

function readInitialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'auto' || saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

const initialMode = readInitialMode();
const initialResolved = typeof window !== 'undefined' ? applyThemeToDom(initialMode) : 'dark';

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode,
  resolved: initialResolved,
  setMode: (mode) => {
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // ignore
    }
    const resolved = applyThemeToDom(mode);
    set({ mode, resolved });
  },
}));

// Keep theme synchronized across OS changes and across multiple Electron windows (HUD, Editor, Source Selector)
if (typeof window !== 'undefined') {
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const curr = useThemeStore.getState().mode;
    if (curr === 'auto') {
      const resolved = applyThemeToDom('auto');
      useThemeStore.setState({ resolved });
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && (e.newValue === 'auto' || e.newValue === 'light' || e.newValue === 'dark')) {
      const resolved = applyThemeToDom(e.newValue);
      useThemeStore.setState({ mode: e.newValue, resolved });
    }
  });
}
