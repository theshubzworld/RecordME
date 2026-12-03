import type {
  AudioSettings,
  BeautificationSettings,
  CaptionSettings,
  CursorSettings,
  KeystrokeSettings,
  VisualPreset,
  WebcamSettings,
} from './types';

export interface GradientMeshOrb {
  x: number; // 0..1
  y: number; // 0..1
  r: number; // 0..1 relative to max(w, h)
  color: string;
  alpha: number;
}

export interface StudioGradient {
  id: string;
  name: string;
  group: 'vibrant' | 'pastel' | 'dark';
  stops: [string, string, string?];
  angle: number;
  css: string;
  meshOrbs: GradientMeshOrb[];
}

export const STUDIO_SOLID_SWATCHES: { name: string; color: string }[] = [
  { name: 'Pure White', color: '#FFFFFF' },
  { name: 'Apple Silver', color: '#F4F5F8' },
  { name: 'Warm Paper', color: '#FAF5EE' },
  { name: 'Cool Mist', color: '#E4EAF4' },
  { name: 'Recordme Violet', color: '#6D4AFF' },
  { name: 'Zinc Slate', color: '#27272A' },
  { name: 'Obsidian Dark', color: '#14151B' },
  { name: 'Pitch Black', color: '#09090B' },
];

export const STUDIO_GRADIENTS: StudioGradient[] = [
  // Row 1 — Vibrant Luminous Mesh (Apple Sequoia / Raycast / Screen Studio style)
  {
    id: 'macos-sequoia',
    name: 'Sequoia Sunset',
    group: 'vibrant',
    stops: ['#FF6B95', '#8B5CF6', '#3B82F6'],
    angle: 135,
    css: 'radial-gradient(at 15% 18%, rgba(253,186,116,0.72) 0%, transparent 55%), radial-gradient(at 88% 82%, rgba(56,189,248,0.62) 0%, transparent 58%), linear-gradient(135deg, #FF6B95 0%, #8B5CF6 52%, #3B82F6 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.56, color: '#FDBA74', alpha: 0.62 },
      { x: 0.55, y: 0.48, r: 0.50, color: '#EC4899', alpha: 0.34 },
      { x: 0.86, y: 0.84, r: 0.58, color: '#38BDF8', alpha: 0.52 },
    ],
  },
  {
    id: 'indigo-bloom',
    name: 'Indigo Bloom',
    group: 'vibrant',
    stops: ['#6366F1', '#8B5CF6', '#EC4899'],
    angle: 130,
    css: 'radial-gradient(at 18% 20%, rgba(196,181,253,0.68) 0%, transparent 54%), radial-gradient(at 85% 80%, rgba(244,114,182,0.58) 0%, transparent 56%), linear-gradient(130deg, #4F46E5 0%, #8B5CF6 52%, #EC4899 100%)',
    meshOrbs: [
      { x: 0.18, y: 0.20, r: 0.54, color: '#C4B5FD', alpha: 0.55 },
      { x: 0.84, y: 0.82, r: 0.55, color: '#F472B6', alpha: 0.48 },
      { x: 0.18, y: 0.85, r: 0.46, color: '#38BDF8', alpha: 0.36 },
    ],
  },
  {
    id: 'pacific-glass',
    name: 'Pacific Glass',
    group: 'vibrant',
    stops: ['#0EA5E9', '#2563EB', '#4F46E5'],
    angle: 135,
    css: 'radial-gradient(at 16% 18%, rgba(34,211,238,0.72) 0%, transparent 55%), radial-gradient(at 86% 84%, rgba(129,140,248,0.58) 0%, transparent 56%), linear-gradient(135deg, #0EA5E9 0%, #2563EB 52%, #4F46E5 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.56, color: '#22D3EE', alpha: 0.58 },
      { x: 0.54, y: 0.46, r: 0.48, color: '#38BDF8', alpha: 0.36 },
      { x: 0.86, y: 0.84, r: 0.54, color: '#818CF8', alpha: 0.48 },
    ],
  },
  {
    id: 'peach-aurora',
    name: 'Warm Peach',
    group: 'vibrant',
    stops: ['#FB923C', '#F43F5E', '#A855F7'],
    angle: 132,
    css: 'radial-gradient(at 14% 20%, rgba(253,224,71,0.58) 0%, transparent 52%), radial-gradient(at 86% 82%, rgba(192,132,252,0.58) 0%, transparent 55%), linear-gradient(132deg, #FB923C 0%, #F43F5E 52%, #A855F7 100%)',
    meshOrbs: [
      { x: 0.14, y: 0.18, r: 0.52, color: '#FDE047', alpha: 0.48 },
      { x: 0.54, y: 0.52, r: 0.48, color: '#FDA4AF', alpha: 0.36 },
      { x: 0.86, y: 0.82, r: 0.56, color: '#C084FC', alpha: 0.48 },
    ],
  },
  {
    id: 'emerald-lagoon',
    name: 'Emerald Lagoon',
    group: 'vibrant',
    stops: ['#10B981', '#0D9488', '#0284C7'],
    angle: 135,
    css: 'radial-gradient(at 18% 18%, rgba(110,231,183,0.68) 0%, transparent 54%), radial-gradient(at 84% 84%, rgba(56,189,248,0.60) 0%, transparent 56%), linear-gradient(135deg, #10B981 0%, #0D9488 52%, #0284C7 100%)',
    meshOrbs: [
      { x: 0.18, y: 0.18, r: 0.55, color: '#6EE7B7', alpha: 0.52 },
      { x: 0.52, y: 0.50, r: 0.45, color: '#2DD4BF', alpha: 0.34 },
      { x: 0.84, y: 0.84, r: 0.56, color: '#38BDF8', alpha: 0.50 },
    ],
  },

  // Row 2 — Clean Editorial & Pastel Light (ideal for dark terminals, VS Code & dark UI!)
  {
    id: 'alabaster-mist',
    name: 'Alabaster Mist',
    group: 'pastel',
    stops: ['#E0E7FF', '#F8FAFC', '#EDE9FE'],
    angle: 135,
    css: 'radial-gradient(at 15% 18%, rgba(199,210,254,0.78) 0%, transparent 56%), radial-gradient(at 85% 82%, rgba(221,214,254,0.72) 0%, transparent 58%), linear-gradient(135deg, #E0E7FF 0%, #F8FAFC 52%, #EDE9FE 100%)',
    meshOrbs: [
      { x: 0.15, y: 0.18, r: 0.56, color: '#C7D2FE', alpha: 0.65 },
      { x: 0.52, y: 0.48, r: 0.50, color: '#FFFFFF', alpha: 0.65 },
      { x: 0.86, y: 0.82, r: 0.56, color: '#DDD6FE', alpha: 0.58 },
    ],
  },
  {
    id: 'cotton-sky',
    name: 'Cotton Sky',
    group: 'pastel',
    stops: ['#FBCFE8', '#E9D5FF', '#BAE6FD'],
    angle: 130,
    css: 'radial-gradient(at 16% 18%, rgba(249,168,212,0.64) 0%, transparent 55%), radial-gradient(at 86% 84%, rgba(125,211,252,0.68) 0%, transparent 56%), linear-gradient(130deg, #FBCFE8 0%, #E9D5FF 52%, #BAE6FD 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.54, color: '#F9A8D4', alpha: 0.52 },
      { x: 0.50, y: 0.50, r: 0.48, color: '#FFFFFF', alpha: 0.42 },
      { x: 0.86, y: 0.84, r: 0.56, color: '#7DD3FC', alpha: 0.55 },
    ],
  },
  {
    id: 'warm-linen',
    name: 'Warm Linen',
    group: 'pastel',
    stops: ['#FFEDD5', '#FFF7ED', '#E7E5E4'],
    angle: 135,
    css: 'radial-gradient(at 16% 18%, rgba(254,215,170,0.72) 0%, transparent 55%), radial-gradient(at 85% 84%, rgba(214,211,209,0.62) 0%, transparent 56%), linear-gradient(135deg, #FFEDD5 0%, #FFF7ED 54%, #E7E5E4 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.54, color: '#FED7AA', alpha: 0.58 },
      { x: 0.52, y: 0.48, r: 0.48, color: '#FFFFFF', alpha: 0.62 },
      { x: 0.85, y: 0.84, r: 0.54, color: '#D6D3D1', alpha: 0.48 },
    ],
  },
  {
    id: 'nordic-frost',
    name: 'Nordic Frost',
    group: 'pastel',
    stops: ['#CFFAFE', '#F0F9FF', '#C7D2FE'],
    angle: 135,
    css: 'radial-gradient(at 16% 18%, rgba(165,243,252,0.72) 0%, transparent 54%), radial-gradient(at 86% 84%, rgba(165,180,252,0.64) 0%, transparent 56%), linear-gradient(135deg, #CFFAFE 0%, #F0F9FF 52%, #C7D2FE 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.54, color: '#A5F3FC', alpha: 0.58 },
      { x: 0.50, y: 0.50, r: 0.48, color: '#FFFFFF', alpha: 0.55 },
      { x: 0.86, y: 0.84, r: 0.54, color: '#A5B4FC', alpha: 0.52 },
    ],
  },
  {
    id: 'sage-porcelain',
    name: 'Sage Porcelain',
    group: 'pastel',
    stops: ['#D1FAE5', '#F0FDF4', '#CCFBF1'],
    angle: 135,
    css: 'radial-gradient(at 16% 18%, rgba(167,243,208,0.70) 0%, transparent 55%), radial-gradient(at 86% 84%, rgba(153,246,228,0.65) 0%, transparent 56%), linear-gradient(135deg, #D1FAE5 0%, #F0FDF4 54%, #CCFBF1 100%)',
    meshOrbs: [
      { x: 0.16, y: 0.18, r: 0.54, color: '#A7F3D0', alpha: 0.56 },
      { x: 0.50, y: 0.50, r: 0.48, color: '#FFFFFF', alpha: 0.58 },
      { x: 0.86, y: 0.84, r: 0.54, color: '#99F6E4', alpha: 0.52 },
    ],
  },

  // Row 3 — Deep Studio & Midnight (clean, luminous darks with zero muddy tones)
  {
    id: 'obsidian-violet',
    name: 'Obsidian Violet',
    group: 'dark',
    stops: ['#0F1021', '#23194F', '#5B21B6'],
    angle: 135,
    css: 'radial-gradient(at 82% 82%, rgba(139,92,246,0.58) 0%, transparent 58%), radial-gradient(at 18% 20%, rgba(59,130,246,0.34) 0%, transparent 52%), linear-gradient(135deg, #0F1021 0%, #23194F 54%, #5B21B6 100%)',
    meshOrbs: [
      { x: 0.82, y: 0.82, r: 0.58, color: '#8B5CF6', alpha: 0.46 },
      { x: 0.18, y: 0.20, r: 0.50, color: '#3B82F6', alpha: 0.30 },
    ],
  },
  {
    id: 'midnight-sapphire',
    name: 'Midnight Sapphire',
    group: 'dark',
    stops: ['#090E1E', '#132756', '#1D4ED8'],
    angle: 135,
    css: 'radial-gradient(at 84% 82%, rgba(56,189,248,0.48) 0%, transparent 56%), radial-gradient(at 18% 20%, rgba(99,102,241,0.34) 0%, transparent 52%), linear-gradient(135deg, #090E1E 0%, #132756 54%, #1D4ED8 100%)',
    meshOrbs: [
      { x: 0.84, y: 0.82, r: 0.56, color: '#38BDF8', alpha: 0.40 },
      { x: 0.18, y: 0.20, r: 0.48, color: '#6366F1', alpha: 0.30 },
    ],
  },
  {
    id: 'northern-lights',
    name: 'Northern Lights',
    group: 'dark',
    stops: ['#06151B', '#0B3B49', '#059669'],
    angle: 135,
    css: 'radial-gradient(at 84% 82%, rgba(52,211,153,0.48) 0%, transparent 56%), radial-gradient(at 18% 20%, rgba(14,165,233,0.34) 0%, transparent 52%), linear-gradient(135deg, #06151B 0%, #0B3B49 54%, #059669 100%)',
    meshOrbs: [
      { x: 0.84, y: 0.82, r: 0.56, color: '#34D399', alpha: 0.42 },
      { x: 0.18, y: 0.20, r: 0.48, color: '#0EA5E9', alpha: 0.30 },
    ],
  },
  {
    id: 'velvet-plum',
    name: 'Velvet Plum',
    group: 'dark',
    stops: ['#160B1E', '#4C1D57', '#BE185D'],
    angle: 135,
    css: 'radial-gradient(at 84% 82%, rgba(244,114,182,0.46) 0%, transparent 56%), radial-gradient(at 18% 20%, rgba(124,58,237,0.34) 0%, transparent 52%), linear-gradient(135deg, #160B1E 0%, #4C1D57 54%, #BE185D 100%)',
    meshOrbs: [
      { x: 0.84, y: 0.82, r: 0.56, color: '#F472B6', alpha: 0.38 },
      { x: 0.18, y: 0.20, r: 0.48, color: '#7C3AED', alpha: 0.30 },
    ],
  },
  {
    id: 'graphite-pro',
    name: 'Graphite Pro',
    group: 'dark',
    stops: ['#14161D', '#232734', '#33394A'],
    angle: 135,
    css: 'radial-gradient(at 22% 20%, rgba(148,163,184,0.28) 0%, transparent 54%), radial-gradient(at 84% 84%, rgba(100,116,139,0.24) 0%, transparent 55%), linear-gradient(135deg, #14161D 0%, #232734 54%, #33394A 100%)',
    meshOrbs: [
      { x: 0.22, y: 0.20, r: 0.52, color: '#94A3B8', alpha: 0.24 },
      { x: 0.84, y: 0.84, r: 0.52, color: '#64748B', alpha: 0.22 },
    ],
  },
];

const LEGACY_GRADIENT_MAP: Record<string, string> = {
  'owlio-obsidian': 'obsidian-violet',
  'solar-amber': 'peach-aurora',
  'midnight-slate': 'graphite-pro',
  'ember-dusk': 'velvet-plum',
  'arctic-aurora': 'northern-lights',
  'velvet-indigo': 'indigo-bloom',
  'champagne-noir': 'warm-linen',
  'cyber-cobalt': 'pacific-glass',
  'clean-ivory': 'alabaster-mist',
  'emerald-carbon': 'emerald-lagoon',
};

export function resolveStudioGradient(id?: string): StudioGradient {
  if (!id) return STUDIO_GRADIENTS[0];
  const direct = STUDIO_GRADIENTS.find((g) => g.id === id);
  if (direct) return direct;
  const mappedId = LEGACY_GRADIENT_MAP[id];
  if (mappedId) {
    const mapped = STUDIO_GRADIENTS.find((g) => g.id === mappedId);
    if (mapped) return mapped;
  }
  return STUDIO_GRADIENTS[0];
}

export const DEFAULT_BEAUTIFICATION: BeautificationSettings = {
  backgroundType: 'aurora',
  gradientId: 'obsidian-violet',
  solidColor: '#14151B',
  customImageDataUrl: null,
  backgroundBlur: 0,
  padding: 64,
  borderRadius: 20,
  shadowIntensity: 0.72,
  aspectRatio: '16:9',
  deviceFrame: 'macos-dark',
  deviceFrameTitle: 'Recordme Studio',
  perspectiveTilt3D: true,
  zoomMotionBlur: true,
};

export const DEFAULT_CURSOR: CursorSettings = {
  show: true,
  style: 'obsidian-gold',
  size: 1.25,
  smoothing: 0.72,
  sway: 0.45,
  hideIdleMs: 3000,
  clickEffect: 'ripple',
  clickEffectColor: '#F5C518',
  clickBounce: true,
  spotlightHalo: false,
  clickSfx: false,
};

export const DEFAULT_KEYSTROKES: KeystrokeSettings = {
  mode: 'shortcuts',
  position: 'bottom-center',
  scale: 1,
  displayDurationMs: 1450,
};

export const DEFAULT_WEBCAM: WebcamSettings = {
  enabled: true,
  defaultLayout: 'pip',
  corner: 'bottom-right',
  size: 0.21,
  roundness: 1,
  mirror: true,
  shadow: 0.65,
  reactToZoom: true,
  backgroundBlur: false,
  borderColor: 'rgba(255, 255, 255, 0.32)',
};

export const DEFAULT_CAPTIONS: CaptionSettings = {
  enabled: true,
  fontSize: 38,
  animation: 'karaoke',
  textColor: '#F8FAFC',
  highlightColor: '#F5C518',
  backgroundColor: 'rgba(10, 12, 18, 0.78)',
  bottomOffset: 0.08,
};

export const DEFAULT_AUDIO: AudioSettings = {
  systemVolume: 1,
  micVolume: 1,
  systemMuted: false,
  micMuted: false,
  noiseReduction: true,
  voiceNormalize: true,
  musicPath: null,
  musicName: null,
  musicVolume: 0.25,
  autoDuckMusic: true,
};

export const VISUAL_PRESETS: VisualPreset[] = [
  {
    id: 'owlio-signature',
    name: 'Obsidian Violet',
    tagline: 'Deep violet mesh + sleek macOS chrome',
    previewGradient: 'linear-gradient(135deg, #0F1021 0%, #23194F 54%, #8B5CF6 100%)',
    beautification: {
      backgroundType: 'aurora',
      gradientId: 'obsidian-violet',
      padding: 64,
      borderRadius: 20,
      shadowIntensity: 0.75,
      deviceFrame: 'macos-dark',
      aspectRatio: '16:9',
      perspectiveTilt3D: true,
      zoomMotionBlur: true,
    },
    cursor: { style: 'obsidian-gold', clickEffect: 'ripple', clickEffectColor: '#8B6EFF' },
  },
  {
    id: 'solar-keynote',
    name: 'Sequoia Keynote',
    tagline: 'Luminous sunset mesh + 3D zoom tilt',
    previewGradient: 'linear-gradient(135deg, #FF6B95 0%, #8B5CF6 52%, #3B82F6 100%)',
    beautification: {
      backgroundType: 'aurora',
      gradientId: 'macos-sequoia',
      padding: 72,
      borderRadius: 22,
      shadowIntensity: 0.82,
      deviceFrame: 'macos-dark',
      aspectRatio: '16:9',
      perspectiveTilt3D: true,
      zoomMotionBlur: true,
    },
    cursor: { style: 'studio-classic', clickEffect: 'echo', clickEffectColor: '#8B6EFF' },
  },
  {
    id: 'saas-browser',
    name: 'Clean SaaS Demo',
    tagline: 'Airy alabaster mist + browser chrome',
    previewGradient: 'linear-gradient(135deg, #E0E7FF 0%, #F8FAFC 52%, #EDE9FE 100%)',
    beautification: {
      backgroundType: 'aurora',
      gradientId: 'alabaster-mist',
      padding: 58,
      borderRadius: 16,
      shadowIntensity: 0.58,
      deviceFrame: 'browser-minimal',
      aspectRatio: '16:9',
      perspectiveTilt3D: false,
      zoomMotionBlur: true,
    },
    cursor: { style: 'studio-classic', clickEffect: 'spotlight', clickEffectColor: '#38BDF8' },
  },
  {
    id: 'vertical-reels',
    name: 'Creator 9:16',
    tagline: 'Vertical Shorts / Reels framing',
    previewGradient: 'linear-gradient(135deg, #4F46E5 0%, #8B5CF6 52%, #EC4899 100%)',
    beautification: {
      backgroundType: 'aurora',
      gradientId: 'indigo-bloom',
      padding: 40,
      borderRadius: 26,
      shadowIntensity: 0.8,
      deviceFrame: 'studio-phone',
      aspectRatio: '9:16',
      perspectiveTilt3D: true,
      zoomMotionBlur: true,
    },
    cursor: { style: 'glass-halo', clickEffect: 'ripple', clickEffectColor: '#A78BFA' },
  },
  {
    id: 'square-social',
    name: 'LinkedIn 1:1',
    tagline: 'Crisp Pacific glass square showcase',
    previewGradient: 'linear-gradient(135deg, #0EA5E9 0%, #2563EB 52%, #4F46E5 100%)',
    beautification: {
      backgroundType: 'aurora',
      gradientId: 'pacific-glass',
      padding: 54,
      borderRadius: 18,
      shadowIntensity: 0.7,
      deviceFrame: 'macos-dark',
      aspectRatio: '1:1',
      perspectiveTilt3D: false,
      zoomMotionBlur: true,
    },
  },
  {
    id: 'raw-minimal',
    name: 'Raw Clean',
    tagline: 'Full bleed zero-padding capture',
    previewGradient: 'linear-gradient(135deg, #14161D 0%, #232734 100%)',
    beautification: {
      backgroundType: 'solid',
      solidColor: '#14151B',
      padding: 0,
      borderRadius: 0,
      shadowIntensity: 0,
      deviceFrame: 'none',
      aspectRatio: 'native',
      perspectiveTilt3D: false,
      zoomMotionBlur: false,
    },
  },
];
