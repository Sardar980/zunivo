import type { AccentTheme } from '../types/database';

export type WallpaperCategory = 'all' | 'nature' | 'abstract' | 'gradients' | 'architecture' | 'minimal' | 'dark' | 'light';

export interface WallpaperPreset {
  id: string;
  name: string;
  category: Exclude<WallpaperCategory, 'all'>;
  tone: 'dark' | 'light' | 'adaptive';
  kind: 'image' | 'gradient' | 'default';
  imageUrl?: string;
  cssBackground?: string;
  description: string;
}

export const ACCENT_THEMES: Array<{
  id: AccentTheme;
  label: string;
  primary: string;
  bright: string;
  deep: string;
  bubbleDark: string;
  bubbleLight: string;
}> = [
  { id: 'cobalt', label: 'ZUNIVO Cobalt', primary: '#3b82f6', bright: '#60a5fa', deep: '#2563eb', bubbleDark: '#1e3a8a', bubbleLight: '#2563eb' },
  { id: 'emerald', label: 'Emerald Pulse', primary: '#10b981', bright: '#34d399', deep: '#059669', bubbleDark: '#065f46', bubbleLight: '#059669' },
  { id: 'violet', label: 'Royal Violet', primary: '#8b5cf6', bright: '#a78bfa', deep: '#7c3aed', bubbleDark: '#4c1d95', bubbleLight: '#7c3aed' },
  { id: 'amber', label: 'Champagne Gold', primary: '#f59e0b', bright: '#fbbf24', deep: '#d97706', bubbleDark: '#78350f', bubbleLight: '#b45309' },
  { id: 'rose', label: 'Crimson Rose', primary: '#f43f5e', bright: '#fb7185', deep: '#e11d48', bubbleDark: '#881337', bubbleLight: '#e11d48' },
  { id: 'titanium', label: 'Brushed Titanium', primary: '#64748b', bright: '#94a3b8', deep: '#475569', bubbleDark: '#334155', bubbleLight: '#334155' },
];

export const BUILTIN_WALLPAPERS: WallpaperPreset[] = [
  {
    id: 'default',
    name: 'ZUNIVO Default',
    category: 'minimal',
    tone: 'adaptive',
    kind: 'default',
    cssBackground: 'var(--bg-canvas)',
    description: 'Clean adaptive obsidian / pearl surface.',
  },
  // High-Res Original ZUNIVO Artworks (bundled locally in public/wallpapers)
  {
    id: 'obsidian-silk',
    name: 'Obsidian Silk',
    category: 'abstract',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/obsidian-silk.jpg',
    description: 'Brushed titanium ribbons with electric cobalt & violet rim light.',
  },
  {
    id: 'aurora-fjord',
    name: 'Aurora Fjord',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/aurora-fjord.jpg',
    description: 'Emerald & violet northern lights over calm glacial fjord.',
  },
  {
    id: 'karakoram-dusk',
    name: 'Karakoram Dusk',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/karakoram-dusk.jpg',
    description: 'Alpenglow over northern Pakistan granite peaks at twilight.',
  },
  {
    id: 'emerald-glass',
    name: 'Emerald Glass',
    category: 'minimal',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/emerald-glass.jpg',
    description: 'Fluted dark emerald architectural glass panes with soft aqua glow.',
  },
  {
    id: 'geometric-slate',
    name: 'Geometric Slate',
    category: 'architecture',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/geometric-slate.jpg',
    description: 'Engraved dark matte slate tessellation with champagne gold accents.',
  },
  {
    id: 'glass-architecture',
    name: 'Glass Atrium',
    category: 'architecture',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/glass-architecture.jpg',
    description: 'Curved smoked glass & brushed aluminum atrium shafts.',
  },
  {
    id: 'celestial-mesh',
    name: 'Celestial Mesh',
    category: 'abstract',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/celestial-mesh.jpg',
    description: 'Deep sapphire & amethyst constellation network gradient.',
  },
  {
    id: 'midnight-botanical',
    name: 'Midnight Botanical',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/midnight-botanical.jpg',
    description: 'Low-contrast emerald foliage with gentle studio dewdrops.',
  },
  {
    id: 'desert-starlight',
    name: 'Desert Starlight',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/desert-starlight.jpg',
    description: 'Moonlit indigo desert dunes under a clear starry sky.',
  },
  {
    id: 'ocean-horizon',
    name: 'Ocean Horizon',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/ocean-horizon.jpg',
    description: 'Glassy twilight ocean reflections in violet & cobalt.',
  },
  {
    id: 'pearl-dune',
    name: 'Pearl Dune',
    category: 'light',
    tone: 'light',
    kind: 'image',
    imageUrl: '/wallpapers/pearl-dune.jpg',
    description: 'Bright alabaster & silver sand curves in morning mist.',
  },
  {
    id: 'alabaster-prism',
    name: 'Alabaster Prism',
    category: 'light',
    tone: 'light',
    kind: 'image',
    imageUrl: '/wallpapers/alabaster-prism.jpg',
    description: 'Frosted white marble & prism glass waves for light mode.',
  },
  {
    id: 'sapphire-waves',
    name: 'Sapphire Silk',
    category: 'abstract',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/sapphire-waves.jpg',
    description: 'Brushed titanium ribbons over deep sapphire wave contours.',
  },
  {
    id: 'hunza-dawn',
    name: 'Hunza Dawn',
    category: 'nature',
    tone: 'light',
    kind: 'image',
    imageUrl: '/wallpapers/hunza-dawn.jpg',
    description: 'Mirror-still alpine lake in Hunza Valley at serene golden dawn.',
  },
  {
    id: 'carbon-lattice',
    name: 'Carbon Lattice',
    category: 'dark',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/carbon-lattice.jpg',
    description: 'Precision dark carbon micro-lattice engineered for high contrast.',
  },
  {
    id: 'zen-bamboo',
    name: 'Zen Bamboo',
    category: 'nature',
    tone: 'dark',
    kind: 'image',
    imageUrl: '/wallpapers/zen-bamboo.jpg',
    description: 'Misty emerald twilight bamboo silhouette with calm negative space.',
  },
  {
    id: 'ivory-marble',
    name: 'Ivory Marble',
    category: 'light',
    tone: 'light',
    kind: 'image',
    imageUrl: '/wallpapers/ivory-marble.jpg',
    description: 'Luminous alabaster architectural marble crafted for Light Theme.',
  },
  {
    id: 'nordic-frost',
    name: 'Nordic Frost',
    category: 'architecture',
    tone: 'light',
    kind: 'image',
    imageUrl: '/wallpapers/nordic-frost.jpg',
    description: 'Frosted architectural glass atrium bathed in crisp morning light.',
  },
  // Pure-CSS Ultra-Fast Gradient & Dark Themes
  {
    id: 'grad-midnight-cobalt',
    name: 'Midnight Cobalt',
    category: 'gradients',
    tone: 'dark',
    kind: 'gradient',
    cssBackground: 'radial-gradient(circle at 18% 12%, rgba(59,130,246,0.34), transparent 52%), radial-gradient(circle at 82% 85%, rgba(99,102,241,0.28), transparent 55%), linear-gradient(160deg, #070b14 0%, #0d1528 55%, #090d18 100%)',
    description: 'Signature ZUNIVO deep electric-cobalt aura.',
  },
  {
    id: 'grad-emerald-noir',
    name: 'Emerald Noir',
    category: 'dark',
    tone: 'dark',
    kind: 'gradient',
    cssBackground: 'radial-gradient(circle at 80% 18%, rgba(16,185,129,0.24), transparent 50%), linear-gradient(155deg, #061210 0%, #0a1d1a 52%, #070d0f 100%)',
    description: 'WhatsApp-inspired refined dark emerald surface.',
  },
  {
    id: 'grad-royal-amethyst',
    name: 'Royal Amethyst',
    category: 'gradients',
    tone: 'dark',
    kind: 'gradient',
    cssBackground: 'radial-gradient(circle at 22% 20%, rgba(139,92,246,0.30), transparent 52%), radial-gradient(circle at 80% 80%, rgba(56,189,248,0.20), transparent 50%), linear-gradient(145deg, #0d0a1a 0%, #15102b 60%, #090b14 100%)',
    description: 'Velvet indigo with subtle violet luminescence.',
  },
  {
    id: 'grad-carbon-weave',
    name: 'Carbon Minimal',
    category: 'dark',
    tone: 'dark',
    kind: 'gradient',
    cssBackground: 'repeating-linear-gradient(45deg, rgba(148,163,184,0.03) 0px, rgba(148,163,184,0.03) 2px, transparent 2px, transparent 14px), linear-gradient(180deg, #0a0d14 0%, #111622 100%)',
    description: 'Crisp matte obsidian weave for maximum readability.',
  },
  {
    id: 'grad-pearl-mist',
    name: 'Pearl Mist',
    category: 'light',
    tone: 'light',
    kind: 'gradient',
    cssBackground: 'radial-gradient(circle at 15% 15%, rgba(59,130,246,0.12), transparent 50%), radial-gradient(circle at 85% 85%, rgba(16,185,129,0.10), transparent 50%), linear-gradient(160deg, #f8fafc 0%, #eef2f7 60%, #f1f5f9 100%)',
    description: 'Airy pearl-white gradient for bright daytime clarity.',
  },
];

export function isCustomWallpaperValue(val?: string | null): boolean {
  return Boolean(val && (val.startsWith('https://') || val.startsWith('http://') || val.startsWith('data:image/')));
}

export function isCustomGradientValue(val?: string | null): boolean {
  return Boolean(val && /^gradient:\d{1,3}:#[0-9a-fA-F]{6}:#[0-9a-fA-F]{6}$/.test(val));
}

export function encodeCustomGradientWallpaper(angleDeg: number, colorStart: string, colorEnd: string): string {
  const safeAngle = Math.max(0, Math.min(360, Math.round(angleDeg)));
  const c1 = /^#[0-9a-fA-F]{6}$/.test(colorStart) ? colorStart : '#0f172a';
  const c2 = /^#[0-9a-fA-F]{6}$/.test(colorEnd) ? colorEnd : '#1e3a8a';
  return `gradient:${safeAngle}:${c1}:${c2}`;
}

export function parseCustomGradientWallpaper(val?: string | null): { angle: number; start: string; end: string } | null {
  if (!val || !isCustomGradientValue(val)) return null;
  const parts = val.split(':');
  return { angle: Number(parts[1]) || 135, start: parts[2], end: parts[3] };
}

export function resolveWallpaperPreset(val?: string | null): WallpaperPreset | null {
  if (!val || val === 'default') return BUILTIN_WALLPAPERS[0];
  return BUILTIN_WALLPAPERS.find((w) => w.id === val) ?? null;
}

export function getWallpaperSurfaceStyle(
  wallpaperIdOrUrl: string | null | undefined,
  resolvedTheme: 'dark' | 'light',
  opacity = 0.35,
): React.CSSProperties {
  if (!wallpaperIdOrUrl || wallpaperIdOrUrl === 'default') {
    return {};
  }

  const customGrad = parseCustomGradientWallpaper(wallpaperIdOrUrl);
  if (customGrad) {
    return {
      backgroundImage: `linear-gradient(${customGrad.angle}deg, ${customGrad.start} 0%, ${customGrad.end} 100%)`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }

  const clampedOpacity = Math.min(0.9, Math.max(0.1, Number.isFinite(opacity) ? opacity : 0.35));
  const overlayAlpha = Math.max(0.12, Math.min(0.88, 1 - clampedOpacity));
  const scrim =
    resolvedTheme === 'dark'
      ? `linear-gradient(180deg, rgba(8,10,15,${overlayAlpha.toFixed(2)}) 0%, rgba(11,15,24,${Math.min(0.92, overlayAlpha + 0.08).toFixed(2)}) 100%)`
      : `linear-gradient(180deg, rgba(244,246,250,${overlayAlpha.toFixed(2)}) 0%, rgba(255,255,255,${Math.min(0.92, overlayAlpha + 0.06).toFixed(2)}) 100%)`;

  if (isCustomWallpaperValue(wallpaperIdOrUrl)) {
    return {
      backgroundImage: `${scrim}, url("${wallpaperIdOrUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    };
  }

  const preset = resolveWallpaperPreset(wallpaperIdOrUrl);
  if (!preset || preset.kind === 'default') return {};

  if (preset.kind === 'image' && preset.imageUrl) {
    return {
      backgroundImage: `${scrim}, url("${preset.imageUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    };
  }

  return {
    backgroundImage: preset.cssBackground,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };
}

/**
 * Client-side image optimization for custom uploaded wallpapers (max 1920px wide, WebP/JPEG compressed).
 */
export async function optimizeWallpaperFile(file: File): Promise<{ blob: Blob; ext: string; mime: string }> {
  const maxDim = 1920;
  if (typeof window === 'undefined' || !('createImageBitmap' in window)) {
    return { blob: file, ext: file.name.split('.').pop()?.toLowerCase() || 'jpg', mime: file.type || 'image/jpeg' };
  }
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return { blob: file, ext: 'jpg', mime: file.type || 'image/jpeg' };
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.84),
    );
    if (blob && blob.size > 0) {
      return { blob, ext: 'webp', mime: 'image/webp' };
    }
    const jpgBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86),
    );
    if (jpgBlob && jpgBlob.size > 0) {
      return { blob: jpgBlob, ext: 'jpg', mime: 'image/jpeg' };
    }
  } catch {
    // Fall back to original file
  }
  return { blob: file, ext: file.name.split('.').pop()?.toLowerCase() || 'jpg', mime: file.type || 'image/jpeg' };
}
