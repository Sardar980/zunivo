import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ACCENT_THEMES } from '../lib/wallpapers';
import type { AccentTheme } from '../types/database';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppearancePreferences {
  dashboardWallpaper: string;
  chatWallpaper: string;
  chatWallpaperOpacity: number;
  accentTheme: AccentTheme;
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
  }) => void;
}

const DEFAULT_APPEARANCE: AppearancePreferences = {
  dashboardWallpaper: 'default',
  chatWallpaper: 'default',
  chatWallpaperOpacity: 0.35,
  accentTheme: 'cobalt',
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
    }));
  }, []);

  const hydrateFromProfile = useCallback(
    (prefs: {
      theme_preference?: ThemeMode | null;
      dashboard_wallpaper?: string | null;
      chat_wallpaper?: string | null;
      chat_wallpaper_opacity?: number | null;
      accent_theme?: AccentTheme | null;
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
