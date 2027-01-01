import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Image as ImageIcon, Palette, RotateCcw, Sparkles, Upload, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { supabase } from '../lib/supabase';
import {
  ACCENT_THEMES,
  BUILTIN_WALLPAPERS,
  getWallpaperSurfaceStyle,
  optimizeWallpaperFile,
  type WallpaperCategory,
} from '../lib/wallpapers';
import type { AccentTheme } from '../types/database';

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
  const [accent, setAccent] = useState<AccentTheme>(appearance.accentTheme);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Sync modal state every time it opens or active conversation changes (prevents stale previous-chat state)
  useEffect(() => {
    if (!open) return;
    const effectiveScope: WallpaperTargetScope =
      initialScope === 'single_chat' && !conversationId ? 'all_chats' : initialScope;
    setScope(effectiveScope);
    setCategory('all');
    setErrorMsg(null);
    if (effectiveScope === 'single_chat') {
      setSelectedValue(currentConversationWallpaper || appearance.chatWallpaper);
    } else if (effectiveScope === 'dashboard') {
      setSelectedValue(appearance.dashboardWallpaper);
    } else {
      setSelectedValue(appearance.chatWallpaper);
    }
    setOpacity(appearance.chatWallpaperOpacity);
    setAccent(appearance.accentTheme);
  }, [
    open,
    initialScope,
    conversationId,
    currentConversationWallpaper,
    appearance.chatWallpaper,
    appearance.dashboardWallpaper,
    appearance.chatWallpaperOpacity,
    appearance.accentTheme,
  ]);

  // Close cleanly on Escape key or Android hardware Back dispatch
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
        : BUILTIN_WALLPAPERS.filter((w) => w.category === category || (category === 'dark' && w.tone === 'dark') || (category === 'light' && w.tone === 'light')),
    [category],
  );

  if (!open) return null;

  const previewStyle = getWallpaperSurfaceStyle(selectedValue, resolved, opacity);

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
        // Also persist opacity/accent if changed
        updateAppearance({ chatWallpaperOpacity: opacity, accentTheme: accent });
        if (user?.id) {
          await supabase
            .from('profiles')
            .update({ chat_wallpaper_opacity: opacity, accent_theme: accent, theme_preference: mode })
            .eq('id', user.id);
        }
        await onApplied?.(isDefault ? 'Restored conversation wallpaper to your default.' : 'Updated wallpaper for this conversation.');
        setSaving(false);
        onClose();
        return;
      }

      const patch: Record<string, unknown> = {
        chat_wallpaper_opacity: opacity,
        accent_theme: accent,
        theme_preference: mode,
      };
      if (scope === 'dashboard') {
        patch.dashboard_wallpaper = selectedValue;
        updateAppearance({ dashboardWallpaper: selectedValue, chatWallpaperOpacity: opacity, accentTheme: accent });
      } else {
        patch.chat_wallpaper = selectedValue;
        updateAppearance({ chatWallpaper: selectedValue, chatWallpaperOpacity: opacity, accentTheme: accent });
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
          ? 'Dashboard background & theme saved.'
          : 'Global chat wallpaper & theme saved for all chats.',
      );
      setSaving(false);
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to save wallpaper.');
      setSaving(false);
    }
  };

  return (
    <div className="z-modal-backdrop" onClick={() => !saving && onClose()} role="dialog" aria-modal="true" aria-label="ZUNIVO Wallpaper and Theme Studio">
      <div
        className="z-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 760,
          maxHeight: 'min(90dvh, 780px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          padding: 18,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Palette size={18} style={{ color: 'var(--brand-cobalt-bright)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h3 className="font-display truncate" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                ZUNIVO Appearance &amp; Wallpaper Studio
              </h3>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Preview before applying • Synced to your ZUNIVO account
              </div>
            </div>
          </div>
          <button type="button" className="z-btn-icon" onClick={onClose} disabled={saving} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Scope Selector */}
        <div className="z-hscroll" style={{ gap: 6 }}>
          {conversationId && (
            <button
              type="button"
              className={`z-btn z-btn-sm ${scope === 'single_chat' ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => {
                setScope('single_chat');
                setSelectedValue(currentConversationWallpaper || appearance.chatWallpaper);
              }}
            >
              This Chat{conversationTitle ? ` (${conversationTitle.slice(0, 14)})` : ''}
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
            All Chats Wallpaper
          </button>
          <button
            type="button"
            className={`z-btn z-btn-sm ${scope === 'dashboard' ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => {
              setScope('dashboard');
              setSelectedValue(appearance.dashboardWallpaper);
            }}
          >
            Dashboard Background
          </button>
        </div>

        {errorMsg && <div className="z-alert danger" style={{ fontSize: 'var(--text-xs)' }}>{errorMsg}</div>}

        {/* Live Preview Box */}
        <div
          style={{
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border-strong)',
            padding: 14,
            minHeight: 132,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10,
            backgroundColor: 'var(--bg-canvas)',
            ...previewStyle,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="z-pill info" style={{ backdropFilter: 'blur(10px)' }}>
              <Sparkles size={11} /> Live Preview ({resolved} mode)
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              {(['dark', 'light', 'system'] as const).map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => setMode(tm)}
                  className={`z-pill ${mode === tm ? 'info' : ''}`}
                  style={{ textTransform: 'capitalize', cursor: 'pointer', backdropFilter: 'blur(8px)' }}
                >
                  {tm}
                </button>
              ))}
            </div>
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
              <div>
                <div className="font-display" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                  ZUNIVO Dashboard Surface
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Glass cards remain crisp and legible over your chosen backdrop.
                </div>
              </div>
              <span className="z-pill success">Ready</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                style={{
                  alignSelf: 'flex-start',
                  padding: '7px 12px',
                  borderRadius: '14px 14px 14px 4px',
                  background: 'var(--bubble-peer)',
                  color: 'var(--bubble-peer-text)',
                  fontSize: 'var(--text-xs)',
                  maxWidth: '78%',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                Salam! How does this ZUNIVO wallpaper look?
              </div>
              <div
                style={{
                  alignSelf: 'flex-end',
                  padding: '7px 12px',
                  borderRadius: '14px 14px 4px 14px',
                  background:
                    resolved === 'dark'
                      ? (ACCENT_THEMES.find((a) => a.id === accent)?.bubbleDark ?? 'var(--bubble-own)')
                      : (ACCENT_THEMES.find((a) => a.id === accent)?.bubbleLight ?? 'var(--bubble-own)'),
                  color: '#ffffff',
                  fontSize: 'var(--text-xs)',
                  maxWidth: '78%',
                }}
              >
                Clean, ultra-legible, and synced across devices.
              </div>
            </div>
          )}
        </div>

        {/* Accent & Opacity Controls */}
        <div className="z-grid-2" style={{ gap: 10 }}>
          <div className="z-card-elevated" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>Accent Theme</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {ACCENT_THEMES.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAccent(a.id)}
                  title={a.label}
                  aria-label={a.label}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '999px',
                    background: a.primary,
                    border: accent === a.id ? '2px solid var(--text-primary)' : '2px solid transparent',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                  }}
                >
                  {accent === a.id && <Check size={13} />}
                </button>
              ))}
            </div>
          </div>

          <div className="z-card-elevated" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>
              <span>Wallpaper Visibility</span>
              <span className="font-mono">{Math.round(opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.15}
              max={0.85}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              style={{ width: '100%', accentColor: 'var(--brand-cobalt)' }}
            />
          </div>
        </div>

        {/* Category Filter + Custom Upload */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="z-hscroll" style={{ flex: 1, minWidth: 0, gap: 6 }}>
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`z-pill ${category === c.id ? 'info' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setCategory(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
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
          <button
            type="button"
            className="z-btn z-btn-secondary z-btn-sm"
            disabled={uploading || !user}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} /> {uploading ? 'Optimizing...' : 'Upload Own'}
          </button>
        </div>

        {/* Built-in Wallpaper Gallery */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))',
            gap: 10,
            overflowY: 'auto',
            paddingRight: 2,
            minHeight: 150,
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
                  border: active ? '2px solid var(--brand-cobalt-bright)' : '1px solid var(--border-subtle)',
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
                    padding: '4px 7px',
                    background: 'linear-gradient(180deg, transparent, rgba(5,8,14,0.82))',
                    color: '#f8fafc',
                    fontSize: 10.5,
                    fontWeight: 600,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span className="truncate">{wp.name}</span>
                  {active && <Check size={12} style={{ color: '#60a5fa', flexShrink: 0 }} />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer Actions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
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
              {saving ? 'Saving...' : 'Apply Wallpaper'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
