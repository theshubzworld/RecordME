import type { RecodmeBridge } from '../../electron/preload';

declare global {
  interface Window {
    recodme: RecodmeBridge;
  }
}

export {};
