import React from 'react';
import { HudWindow } from './windows/HudWindow';
import { EditorWindow } from './windows/EditorWindow';
import { RegionSelectorWindow } from './windows/RegionSelectorWindow';
import { SourceSelectorWindow } from './windows/SourceSelectorWindow';
import { TeleprompterWindow } from './windows/TeleprompterWindow';
import { CountdownWindow } from './windows/CountdownWindow';
import { SnipOverlayWindow } from './windows/SnipOverlayWindow';
import { ShotToastWindow } from './windows/ShotToastWindow';

export const App: React.FC = () => {
  const mode = window.recodme?.getWindowMode?.() || new URLSearchParams(window.location.search).get('window') || 'hud';

  if (mode === 'editor') return <EditorWindow />;
  if (mode === 'region') return <RegionSelectorWindow />;
  if (mode === 'source-selector') return <SourceSelectorWindow />;
  if (mode === 'teleprompter') return <TeleprompterWindow />;
  if (mode === 'countdown') return <CountdownWindow />;
  if (mode === 'snip') return <SnipOverlayWindow />;
  if (mode === 'shot-toast') return <ShotToastWindow />;
  return <HudWindow />;
};

export default App;
