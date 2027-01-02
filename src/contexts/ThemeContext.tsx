import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ACCENT_THEMES } from '../lib/wallpapers';
import type { AccentTheme, BubbleStyle } from '../types/database';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppearancePreferences {
  dashboardWallpaper: string;
  chatWallpaper: string;
  chatWallpaperOpacity: number;
  accentTheme: AccentTheme;
  bubbleStyle: BubbleStyle;
  chatBgDim: number;
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolved: 'dark' | 'light';
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
  appearance: AppearancePreferences;
  updateAppearance: (patch: Partial<AppearancePreferences>) => void;
  hydrateFromProfile: (prefs: {
    theme_preference?: ThemeMode | null;
    dashboard_wallpaper?: string | null;
    chat_wallpaper?: string | null;
    chat_wallpaper_opacity?: number | null;
    accent_theme?: AccentTheme | null;
    bubble_style?: BubbleStyle | null;
    chat_bg_dim?: number | null;
  }) => void;
}

const VALID_BUBBLE_STYLES: BubbleStyle[] = ['modern', 'classic', 'minimal', 'glass'];

const DEFAULT_APPEARANCE: AppearancePreferences = {
  dashboardWallpaper: 'default',
  chatWallpaper: 'default',
  chatWallpaperOpacity: 0.35,
  accentTheme: 'cobalt',
  bubbleStyle: 'modern',
  chatBgDim: 0.25,
};

const STORAGE_APPEARANCE_KEY = 'zunivo.appearance.v1';

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  resolved: 'dark',
  setMode: () => {},
  toggle: () => {},
  appearance: DEFAULT_APPEARANCE,
  updateAppearance: () => {},
  hydrateFromProfile: () => {},
});

function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  }
  return mode;
}

function readStoredAppearance(): AppearancePreferences {
  try {
    const raw = localStorage.getItem(STORAGE_APPEARANCE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearancePreferences>;
    return {
      dashboardWallpaper: typeof parsed.dashboardWallpaper === 'string' && parsed.dashboardWallpaper ? parsed.dashboardWallpaper : 'default',
      chatWallpaper: typeof parsed.chatWallpaper === 'string' && parsed.chatWallpaper ? parsed.chatWallpaper : 'default',
      chatWallpaperOpacity:
        typeof parsed.chatWallpaperOpacity === 'number' && Number.isFinite(parsed.chatWallpaperOpacity)
          ? Math.min(0.9, Math.max(0.1, parsed.chatWallpaperOpacity))
          : 0.35,
      accentTheme: ACCENT_THEMES.some((a) => a.id === parsed.accentTheme)
        ? (parsed.accentTheme as AccentTheme)
        : 'cobalt',
      bubbleStyle: VALID_BUBBLE_STYLES.includes(parsed.bubbleStyle as BubbleStyle)
        ? (parsed.bubbleStyle as BubbleStyle)
        : 'modern',
      chatBgDim:
        typeof parsed.chatBgDim === 'number' && Number.isFinite(parsed.chatBgDim)
          ? Math.min(0.85, Math.max(0, parsed.chatBgDim))
          : 0.25,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('zunivo.theme') as ThemeMode | null;
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'dark';
  });

  const [resolved, setResolved] = useState<'dark' | 'light'>(() => resolveTheme(mode));
  const [appearance, setAppearance] = useState<AppearancePreferences>(() => readStoredAppearance());

  useEffect(() => {
    const next = resolveTheme(mode);
    setResolved(next);
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('zunivo.theme', mode);
  }, [mode]);

  useEffect(() => {
    const accent = ACCENT_THEMES.find((a) => a.id === appearance.accentTheme) ?? ACCENT_THEMES[0];
    const root = document.documentElement;
    root.style.setProperty('--brand-cobalt', accent.primary);
    root.style.setProperty('--brand-cobalt-bright', accent.bright);
    root.style.setProperty('--brand-cobalt-deep', accent.deep);
    root.style.setProperty('--bubble-own', resolved === 'dark' ? accent.bubbleDark : accent.bubbleLight);
    root.setAttribute('data-bubble-style', appearance.bubbleStyle);
    root.style.setProperty('--chat-bg-dim', String(appearance.chatBgDim));
    try {
      localStorage.setItem(STORAGE_APPEARANCE_KEY, JSON.stringify(appearance));
    } catch {
      // Ignore storage quota errors
    }
  }, [appearance, resolved]);

  useEffect(() => {
    if (mode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      const next = mq.matches ? 'light' : 'dark';
      setResolved(next);
      document.documentElement.setAttribute('data-theme', next);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => setModeState(next), []);
  const toggle = useCallback(() => setModeState((prev) => (resolveTheme(prev) === 'dark' ? 'light' : 'dark')), []);

  const updateAppearance = useCallback((patch: Partial<AppearancePreferences>) => {
    setAppearance((prev) => ({
      ...prev,
      ...patch,
      chatWallpaperOpacity:
        patch.chatWallpaperOpacity !== undefined
          ? Math.min(0.9, Math.max(0.1, patch.chatWallpaperOpacity))
          : prev.chatWallpaperOpacity,
      chatBgDim:
        patch.chatBgDim !== undefined
          ? Math.min(0.85, Math.max(0, patch.chatBgDim))
          : prev.chatBgDim,
    }));
  }, []);

  const hydrateFromProfile = useCallback(
    (prefs: {
      theme_preference?: ThemeMode | null;
      dashboard_wallpaper?: string | null;
      chat_wallpaper?: string | null;
      chat_wallpaper_opacity?: number | null;
      accent_theme?: AccentTheme | null;
      bubble_style?: BubbleStyle | null;
      chat_bg_dim?: number | null;
    }) => {
      if (prefs.theme_preference === 'dark' || prefs.theme_preference === 'light' || prefs.theme_preference === 'system') {
        setModeState(prefs.theme_preference);
      }
      setAppearance((prev) => ({
        dashboardWallpaper: prefs.dashboard_wallpaper || prev.dashboardWallpaper,
        chatWallpaper: prefs.chat_wallpaper || prev.chatWallpaper,
        chatWallpaperOpacity:
          typeof prefs.chat_wallpaper_opacity === 'number' && Number.isFinite(prefs.chat_wallpaper_opacity)
            ? Math.min(0.9, Math.max(0.1, Number(prefs.chat_wallpaper_opacity)))
            : prev.chatWallpaperOpacity,
        accentTheme:
          prefs.accent_theme && ACCENT_THEMES.some((a) => a.id === prefs.accent_theme)
            ? prefs.accent_theme
            : prev.accentTheme,
        bubbleStyle:
          prefs.bubble_style && VALID_BUBBLE_STYLES.includes(prefs.bubble_style)
            ? prefs.bubble_style
            : prev.bubbleStyle,
        chatBgDim:
          typeof prefs.chat_bg_dim === 'number' && Number.isFinite(prefs.chat_bg_dim)
            ? Math.min(0.85, Math.max(0, Number(prefs.chat_bg_dim)))
            : prev.chatBgDim,
      }));
    },
    [],
  );

  return (
    <ThemeContext.Provider value={{ mode, resolved, setMode, toggle, appearance, updateAppearance, hydrateFromProfile }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
