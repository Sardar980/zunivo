import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { supabase } from '../lib/supabase';
import {
  ACCENT_THEMES,
  BUILTIN_WALLPAPERS,
  encodeCustomGradientWallpaper,
  getWallpaperSurfaceStyle,
  isCustomGradientValue,
  optimizeWallpaperFile,
  parseCustomGradientWallpaper,
  resolveWallpaperPreset,
  type WallpaperCategory,
} from '../lib/wallpapers';
import type { AccentTheme, BubbleStyle, FontScale } from '../types/database';

export type WallpaperTargetScope = 'dashboard' | 'all_chats' | 'single_chat';

interface WallpaperPickerModalProps {
  open: boolean;
  initialScope: WallpaperTargetScope;
  conversationId?: string | null;
  conversationTitle?: string | null;
  currentConversationWallpaper?: string | null;
  onClose: () => void;
  onApplied?: (summary: string) => void | Promise<void>;
}

const CATEGORIES: Array<{ id: WallpaperCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'nature', label: 'Nature' },
  { id: 'abstract', label: 'Abstract' },
  { id: 'gradients', label: 'Gradients' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
];

const BUBBLE_STYLES: Array<{ id: BubbleStyle; label: string; radius: string }> = [
  { id: 'modern', label: 'Modern', radius: '16px 16px 4px 16px' },
  { id: 'classic', label: 'Classic', radius: '10px 10px 2px 10px' },
  { id: 'minimal', label: 'Minimal', radius: '8px' },
  { id: 'glass', label: 'Glass', radius: '18px 18px 6px 18px' },
];

const FONT_SCALES: Array<{ id: FontScale; label: string }> = [
  { id: 'sm', label: 'Compact' },
  { id: 'md', label: 'Standard' },
  { id: 'lg', label: 'Large' },
];

export const WallpaperPickerModal: React.FC<WallpaperPickerModalProps> = ({
  open,
  initialScope,
  conversationId,
  conversationTitle,
  currentConversationWallpaper,
  onClose,
  onApplied,
}) => {
  const { user, refreshProfile } = useAuth();
  const { resolved, mode, setMode, appearance, updateAppearance } = useTheme();

  const [scope, setScope] = useState<WallpaperTargetScope>(initialScope);
  const [category, setCategory] = useState<WallpaperCategory>('all');
  const [selectedValue, setSelectedValue] = useState<string>(() => {
    if (initialScope === 'single_chat') return currentConversationWallpaper || appearance.chatWallpaper;
    if (initialScope === 'dashboard') return appearance.dashboardWallpaper;
    return appearance.chatWallpaper;
  });
  const [opacity, setOpacity] = useState<number>(appearance.chatWallpaperOpacity);
  const [bgDim, setBgDim] = useState<number>(appearance.chatBgDim);
  const [bubbleStyle, setBubbleStyle] = useState<BubbleStyle>(appearance.bubbleStyle);
  const [accent, setAccent] = useState<AccentTheme>(appearance.accentTheme);
  const [fontScale, setFontScale] = useState<FontScale>(appearance.fontScale);
  const [gradStart, setGradStart] = useState('#0f172a');
  const [gradEnd, setGradEnd] = useState('#1d4ed8');
  const [gradAngle, setGradAngle] = useState(135);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const gallerySectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const effectiveScope: WallpaperTargetScope =
      initialScope === 'single_chat' && !conversationId ? 'all_chats' : initialScope;
    setScope(effectiveScope);
    setCategory('all');
    setErrorMsg(null);
    const nextVal =
      effectiveScope === 'single_chat'
        ? currentConversationWallpaper || appearance.chatWallpaper
        : effectiveScope === 'dashboard'
          ? appearance.dashboardWallpaper
          : appearance.chatWallpaper;
    setSelectedValue(nextVal);
    const parsedGrad = parseCustomGradientWallpaper(nextVal);
    if (parsedGrad) {
      setGradAngle(parsedGrad.angle);
      setGradStart(parsedGrad.start);
      setGradEnd(parsedGrad.end);
    }
    setOpacity(appearance.chatWallpaperOpacity);
    setBgDim(appearance.chatBgDim);
    setBubbleStyle(appearance.bubbleStyle);
    setAccent(appearance.accentTheme);
    setFontScale(appearance.fontScale);
  }, [
    open,
    initialScope,
    conversationId,
    currentConversationWallpaper,
    appearance.chatWallpaper,
    appearance.dashboardWallpaper,
    appearance.chatWallpaperOpacity,
    appearance.chatBgDim,
    appearance.bubbleStyle,
    appearance.accentTheme,
    appearance.fontScale,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  const visiblePresets = useMemo(
    () =>
      category === 'all'
        ? BUILTIN_WALLPAPERS
        : BUILTIN_WALLPAPERS.filter(
            (w) =>
              w.category === category ||
              (category === 'dark' && w.tone === 'dark') ||
              (category === 'light' && w.tone === 'light'),
          ),
    [category],
  );

  if (!open) return null;

  const previewStyle = getWallpaperSurfaceStyle(selectedValue, resolved, opacity);
  const selectedPreset = resolveWallpaperPreset(selectedValue);
  const isCustomGrad = isCustomGradientValue(selectedValue);
  const selectedTitle = selectedPreset
    ? selectedPreset.name
    : isCustomGrad
      ? 'Custom Gradient Studio'
      : 'Custom Uploaded Wallpaper';
  const selectedDesc = selectedPreset
    ? selectedPreset.description
    : isCustomGrad
      ? `Your bespoke ${gradAngle}° color gradient (${gradStart} → ${gradEnd}).`
      : 'Your personal uploaded image stored securely in ZUNIVO Cloud Storage.';
  const activeAccentObj = ACCENT_THEMES.find((a) => a.id === accent) ?? ACCENT_THEMES[0];

  const handleUploadCustom = async (file: File | null) => {
    if (!file) return;
    if (!user?.id) {
      setErrorMsg('Sign in to upload a custom wallpaper.');
      return;
    }
    const hasImageMime = Boolean(file.type && file.type.startsWith('image/'));
    const hasImageExt = /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
    if (!hasImageMime && !hasImageExt) {
      setErrorMsg('Please select a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Image must be under 10 MB.');
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    const optimized = await optimizeWallpaperFile(file);
    const path = `${user.id}/wp_${Date.now()}.${optimized.ext}`;
    const { error: upErr } = await supabase.storage
      .from('wallpapers')
      .upload(path, optimized.blob, { contentType: optimized.mime, upsert: true });
    setUploading(false);

    if (upErr) {
      setErrorMsg(`Upload failed: ${upErr.message}`);
      return;
    }

    const { data: pub } = supabase.storage.from('wallpapers').getPublicUrl(path);
    if (pub?.publicUrl) {
      setSelectedValue(pub.publicUrl);
    }
  };

  const handleApply = async () => {
    setSaving(true);
    setErrorMsg(null);

    try {
      if (scope === 'single_chat' && conversationId) {
        const isDefault = selectedValue === 'default';
        const { error } = await supabase.rpc('update_conversation_preferences', {
          p_conversation_id: conversationId,
          p_chat_wallpaper: isDefault ? null : selectedValue,
          p_clear_wallpaper: isDefault,
        });
        if (error) {
          setErrorMsg(error.message);
          setSaving(false);
          return;
        }
        updateAppearance({ chatWallpaperOpacity: opacity, chatBgDim: bgDim, bubbleStyle, accentTheme: accent, fontScale });
        if (user?.id) {
          await supabase
            .from('profiles')
            .update({
              chat_wallpaper_opacity: opacity,
              chat_bg_dim: bgDim,
              bubble_style: bubbleStyle,
              accent_theme: accent,
              theme_preference: mode,
              font_scale: fontScale,
            })
            .eq('id', user.id);
        }
        await onApplied?.(
          isDefault ? 'Restored this chat to your default wallpaper.' : `Applied "${selectedTitle}" to this chat.`,
        );
        setSaving(false);
        onClose();
        return;
      }

      const patch: Record<string, unknown> = {
        chat_wallpaper_opacity: opacity,
        chat_bg_dim: bgDim,
        bubble_style: bubbleStyle,
        accent_theme: accent,
        theme_preference: mode,
        font_scale: fontScale,
      };
      if (scope === 'dashboard') {
        patch.dashboard_wallpaper = selectedValue;
        updateAppearance({
          dashboardWallpaper: selectedValue,
          chatWallpaperOpacity: opacity,
          chatBgDim: bgDim,
          bubbleStyle,
          accentTheme: accent,
          fontScale,
        });
      } else {
        patch.chat_wallpaper = selectedValue;
        updateAppearance({
          chatWallpaper: selectedValue,
          chatWallpaperOpacity: opacity,
          chatBgDim: bgDim,
          bubbleStyle,
          accentTheme: accent,
          fontScale,
        });
      }

      if (user?.id) {
        const { error } = await supabase.from('profiles').update(patch).eq('id', user.id);
        if (error) {
          setErrorMsg(error.message);
          setSaving(false);
          return;
        }
        await refreshProfile();
      }

      await onApplied?.(
        scope === 'dashboard'
          ? `Dashboard background "${selectedTitle}" & theme saved.`
          : `Global chat wallpaper "${selectedTitle}" & theme saved for all chats.`,
      );
      setSaving(false);
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to save wallpaper.');
      setSaving(false);
    }
  };

  return (
    <div
      className="z-modal-backdrop"
      onClick={() => !saving && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="ZUNIVO Wallpaper Studio and Themes"
    >
      <div
        className="z-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 800,
          maxHeight: 'min(92dvh, 840px)',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Fixed Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexShrink: 0,
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Palette size={19} style={{ color: 'var(--brand-cobalt-bright)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h3 className="font-display truncate" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                Wallpaper Studio &amp; Themes
              </h3>
              <div className="truncate" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                ZUNIVO Appearance • Synced across sessions &amp; devices
              </div>
            </div>
          </div>
          <button type="button" className="z-btn-icon" onClick={onClose} disabled={saving} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Structured Body (zero floating/overlapping controls) */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          {errorMsg && (
            <div className="z-alert danger" style={{ fontSize: 'var(--text-xs)' }}>
              {errorMsg}
            </div>
          )}

          {/* 1. Target Scope (Clearly separates Per-Chat vs Global Chat vs Dashboard) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="z-label" style={{ marginBottom: 0 }}>Apply Wallpaper To</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {conversationId && (
                <button
                  type="button"
                  className={`z-btn z-btn-sm ${scope === 'single_chat' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => {
                    setScope('single_chat');
                    setSelectedValue(currentConversationWallpaper || appearance.chatWallpaper);
                  }}
                >
                  This Chat{conversationTitle ? ` (${conversationTitle.slice(0, 16)})` : ''}
                </button>
              )}
              <button
                type="button"
                className={`z-btn z-btn-sm ${scope === 'all_chats' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                onClick={() => {
                  setScope('all_chats');
                  setSelectedValue(appearance.chatWallpaper);
                }}
              >
                Global All Chats
              </button>
              <button
                type="button"
                className={`z-btn z-btn-sm ${scope === 'dashboard' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                onClick={() => {
                  setScope('dashboard');
                  setSelectedValue(appearance.dashboardWallpaper);
                }}
              >
                Global Dashboard Background
              </button>
            </div>
          </div>

          {/* 2. Top Preview Card + Current Wallpaper Info + Primary Change/Upload Actions */}
          <div
            className="z-card-elevated"
            style={{
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--brand-cobalt-bright)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Current Preview
                </div>
                <div className="font-display truncate" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                  {selectedTitle}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{selectedDesc}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => gallerySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  <ImageIcon size={13} /> Change Wallpaper
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  disabled={uploading || !user}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={13} /> {uploading ? 'Optimizing...' : 'Upload Your Own Wallpaper'}
                </button>
              </div>
            </div>

            {/* Clean Preview Stage */}
            <div
              style={{
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--border-strong)',
                padding: 16,
                minHeight: 144,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
                backgroundColor: 'var(--bg-canvas)',
                ...previewStyle,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span className="z-pill info" style={{ backdropFilter: 'blur(10px)' }}>
                  <Sparkles size={11} /> Live Preview • {resolved === 'dark' ? 'Dark' : 'Light'} Mode
                </span>
                <span className="z-pill" style={{ backdropFilter: 'blur(10px)' }}>
                  Intensity {Math.round(opacity * 100)}%
                </span>
              </div>

              {scope === 'dashboard' ? (
                <div
                  className="z-card"
                  style={{
                    background: 'var(--bg-glass)',
                    backdropFilter: 'blur(16px)',
                    padding: 12,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="font-display truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                      ZUNIVO Dashboard Glass Surface
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                      Cards stay readable and crisp over your background.
                    </div>
                  </div>
                  <span className="z-pill success">Ready</span>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div
                    style={{
                      alignSelf: 'flex-start',
                      padding: '8px 12px',
                      borderRadius: '14px 14px 14px 4px',
                      background: 'var(--bubble-peer)',
                      color: 'var(--bubble-peer-text)',
                      fontSize: 'var(--text-xs)',
                      maxWidth: '82%',
                    }}
                  >
                    Salam! How does the new ZUNIVO wallpaper look?
                  </div>
                  <div
                    style={{
                      alignSelf: 'flex-end',
                      padding: '8px 12px',
                      borderRadius: '14px 14px 4px 14px',
                      background: resolved === 'dark' ? activeAccentObj.bubbleDark : activeAccentObj.bubbleLight,
                      color: '#ffffff',
                      fontSize: 'var(--text-xs)',
                      maxWidth: '82%',
                    }}
                  >
                    Clean, sharp, and perfectly readable on every screen.
                  </div>
                </div>
              )}
            </div>

            {/* Opacity & Background Dimming Sliders */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label htmlFor="z-wp-opacity" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Wallpaper Intensity ({Math.round(opacity * 100)}%)
                </label>
                <input
                  id="z-wp-opacity"
                  type="range"
                  min={0.12}
                  max={0.85}
                  step={0.03}
                  value={opacity}
                  onChange={(e) => setOpacity(Number(e.target.value))}
                  style={{ width: '100%', accentColor: activeAccentObj.primary }}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label htmlFor="z-wp-dim" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Background Dimming ({Math.round(bgDim * 100)}%)
                </label>
                <input
                  id="z-wp-dim"
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={bgDim}
                  onChange={(e) => setBgDim(Number(e.target.value))}
                  style={{ width: '100%', accentColor: activeAccentObj.primary }}
                />
              </div>
            </div>

            {/* Chat Bubble Style & Font Scale Selectors */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Chat Bubble Style
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {BUBBLE_STYLES.map((bs) => (
                  <button
                    key={bs.id}
                    type="button"
                    className={`z-btn z-btn-sm ${bubbleStyle === bs.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                    onClick={() => setBubbleStyle(bs.id)}
                  >
                    {bs.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Text Size
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {FONT_SCALES.map((fs) => (
                  <button
                    key={fs.id}
                    type="button"
                    className={`z-btn z-btn-sm ${fontScale === fs.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                    onClick={() => setFontScale(fs.id)}
                  >
                    {fs.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Clearly Separated Themes (Light / Dark / AMOLED / System) & Accent Color Section */}
          <div className="z-grid-2" style={{ gap: 12 }}>
            <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Theme Mode
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className={`z-btn z-btn-sm ${mode === 'light' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => setMode('light')}
                  style={{ flex: '1 1 92px' }}
                >
                  <Sun size={13} /> Light
                </button>
                <button
                  type="button"
                  className={`z-btn z-btn-sm ${mode === 'dark' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => setMode('dark')}
                  style={{ flex: '1 1 92px' }}
                >
                  <Moon size={13} /> Dark
                </button>
                <button
                  type="button"
                  className={`z-btn z-btn-sm ${mode === 'amoled' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => setMode('amoled')}
                  style={{ flex: '1 1 98px' }}
                >
                  <Sparkles size={13} /> AMOLED
                </button>
                <button
                  type="button"
                  className={`z-btn z-btn-sm ${mode === 'system' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => setMode('system')}
                  style={{ flex: '1 1 98px' }}
                >
                  <Monitor size={13} /> System
                </button>
              </div>
            </div>

            <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Accent Color — {activeAccentObj.label}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {ACCENT_THEMES.map((a) => {
                  const selected = accent === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setAccent(a.id)}
                      aria-label={a.label}
                      title={a.label}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 9px',
                        borderRadius: 'var(--radius-full)',
                        border: selected ? `2px solid ${a.bright}` : '1px solid var(--border-subtle)',
                        background: selected ? 'var(--bg-hover)' : 'var(--bg-surface)',
                        fontSize: 11,
                        fontWeight: 600,
                      }}
                    >
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: '50%',
                          background: a.primary,
                          display: 'inline-block',
                          flexShrink: 0,
                        }}
                      />
                      <span>{a.label.split(' ')[1] || a.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 3B. Custom Gradient & Color Wallpaper Creator */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Custom Gradient Wallpaper Creator
              </div>
              <button
                type="button"
                className={`z-btn z-btn-sm ${isCustomGrad ? 'z-btn-primary' : 'z-btn-secondary'}`}
                onClick={() => setSelectedValue(encodeCustomGradientWallpaper(gradAngle, gradStart, gradEnd))}
              >
                <Palette size={13} /> Use Custom Gradient
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
                Start
                <input
                  type="color"
                  value={gradStart}
                  onChange={(e) => {
                    setGradStart(e.target.value);
                    setSelectedValue(encodeCustomGradientWallpaper(gradAngle, e.target.value, gradEnd));
                  }}
                  style={{ width: 32, height: 28, borderRadius: 6, border: '1px solid var(--border-strong)', background: 'transparent' }}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
                End
                <input
                  type="color"
                  value={gradEnd}
                  onChange={(e) => {
                    setGradEnd(e.target.value);
                    setSelectedValue(encodeCustomGradientWallpaper(gradAngle, gradStart, e.target.value));
                  }}
                  style={{ width: 32, height: 28, borderRadius: 6, border: '1px solid var(--border-strong)', background: 'transparent' }}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', flex: '1 1 150px' }}>
                Angle ({gradAngle}°)
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={15}
                  value={gradAngle}
                  onChange={(e) => {
                    const nextAng = Number(e.target.value);
                    setGradAngle(nextAng);
                    setSelectedValue(encodeCustomGradientWallpaper(nextAng, gradStart, gradEnd));
                  }}
                  style={{ flex: 1, accentColor: activeAccentObj.primary }}
                />
              </label>
            </div>
          </div>

          {/* 4. Built-in Wallpapers Section (Clean Header + Category Strip + Responsive Grid) */}
          <div ref={gallerySectionRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>
                Built-in Wallpapers ({visiblePresets.length})
              </h4>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  void handleUploadCustom(picked);
                }}
              />
              {!user && (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Sign in to upload custom wallpapers</span>
              )}
            </div>

            <div className="z-hscroll" style={{ gap: 6, paddingBottom: 2 }}>
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`z-pill ${category === c.id ? 'info' : ''}`}
                  style={{ cursor: 'pointer', flexShrink: 0 }}
                  onClick={() => setCategory(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))',
                gap: 10,
              }}
            >
              {visiblePresets.map((wp) => {
                const active = selectedValue === wp.id;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => setSelectedValue(wp.id)}
                    style={{
                      position: 'relative',
                      borderRadius: 'var(--radius-md)',
                      overflow: 'hidden',
                      border: active ? `2px solid ${activeAccentObj.bright}` : '1px solid var(--border-subtle)',
                      aspectRatio: '16 / 10',
                      background: wp.kind === 'gradient' ? wp.cssBackground : 'var(--bg-elevated)',
                      padding: 0,
                      textAlign: 'left',
                    }}
                  >
                    {wp.kind === 'image' && wp.imageUrl && (
                      <img
                        src={wp.imageUrl}
                        alt={wp.name}
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    )}
                    {wp.kind === 'default' && (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                        <ImageIcon size={20} />
                      </div>
                    )}
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        padding: '5px 8px',
                        background: 'linear-gradient(180deg, transparent, rgba(5,8,14,0.86))',
                        color: '#f8fafc',
                        fontSize: 11,
                        fontWeight: 600,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span className="truncate">{wp.name}</span>
                      {active && <Check size={13} style={{ color: '#60a5fa', flexShrink: 0 }} />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sticky Footer Bar (Always visible, never overlapped) */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            className="z-btn z-btn-ghost z-btn-sm"
            onClick={() => {
              setSelectedValue('default');
              setOpacity(0.35);
            }}
          >
            <RotateCcw size={13} /> Restore Default
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={handleApply} disabled={saving}>
              {saving ? 'Saving...' : 'Apply'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
