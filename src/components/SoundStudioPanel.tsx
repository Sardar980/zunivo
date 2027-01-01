import React, { useEffect, useState } from 'react';
import { Check, Music, PhoneCall, Play, Square, Trash2, Upload, Users, Video, Volume2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  DEFAULT_NOTIFICATION_PREFS,
  loadNotificationPreferences,
  saveNotificationPreferences,
} from '../lib/notifications';
import {
  STUDIO_SOUNDS,
  clearCustomLocalSound,
  getCustomLocalSound,
  playSoundPreview,
  saveCustomLocalSound,
  stopSoundPreview,
  type SoundCategory,
} from '../lib/soundStudio';
import type { NotificationPreferences } from '../types/database';

const CATEGORY_META: Array<{
  key: SoundCategory;
  title: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    key: 'voice_ringtone',
    title: 'Voice Call Ringtones',
    description: 'Played when friends place a direct or group ZUNIVO voice call.',
    icon: <PhoneCall size={15} />,
  },
  {
    key: 'video_ringtone',
    title: 'Video Call Ringtones',
    description: 'Distinct uplifting melody for incoming ZUNIVO video calls.',
    icon: <Video size={15} />,
  },
  {
    key: 'message_tone',
    title: 'Message Notification Tones',
    description: 'Crisp studio chime for direct encrypted messages.',
    icon: <Volume2 size={15} />,
  },
  {
    key: 'group_tone',
    title: 'Group Notification Tones',
    description: 'Ensemble alert tone for group conversations.',
    icon: <Users size={15} />,
  },
];

export const SoundStudioPanel: React.FC<{ onStatusMessage?: (msg: string) => void }> = ({ onStatusMessage }) => {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [customSound, setCustomSound] = useState<{ name: string; dataUrl: string } | null>(() => getCustomLocalSound());

  useEffect(() => {
    if (!user?.id) return;
    void loadNotificationPreferences(user.id).then(setPrefs);
    return () => stopSoundPreview();
  }, [user?.id]);

  const handlePreviewToggle = (soundId: string, fallbackId: string) => {
    if (playingId === soundId) {
      stopSoundPreview();
      setPlayingId(null);
      return;
    }
    const res = playSoundPreview(soundId, fallbackId, () => setPlayingId(null));
    setPlayingId(res.playing ? soundId : null);
  };

  const handleSelectSound = async (category: SoundCategory, soundId: string, label: string) => {
    if (!user?.id) return;
    setSaving(true);
    const updated: NotificationPreferences = { ...prefs, [category]: soundId };
    setPrefs(updated);
    const res = await saveNotificationPreferences(user.id, { [category]: soundId });
    setSaving(false);
    if (res.ok) {
      onStatusMessage?.(`Saved "${label}" for ${category.replace('_', ' ')} (cloud synced).`);
    } else {
      onStatusMessage?.(`Could not save sound preference: ${res.error}`);
    }
  };

  const handleCustomUpload = async (file: File | null) => {
    if (!file || !user?.id) return;
    const res = await saveCustomLocalSound(file);
    if (!res.ok) {
      onStatusMessage?.(res.error ?? 'Could not load custom audio file.');
      return;
    }
    const loaded = getCustomLocalSound();
    setCustomSound(loaded);
    await saveNotificationPreferences(user.id, {
      voice_ringtone: 'custom_local',
      custom_sound_name: res.name ?? file.name,
    });
    setPrefs((prev) => ({ ...prev, voice_ringtone: 'custom_local', custom_sound_name: res.name ?? file.name }));
    onStatusMessage?.(`Custom audio "${file.name}" saved on this device and selected for Voice Calls.`);
  };

  const handleClearCustom = async () => {
    clearCustomLocalSound();
    setCustomSound(null);
    if (!user?.id) return;
    const patch: Partial<NotificationPreferences> = {
      custom_sound_name: null,
      ...(prefs.voice_ringtone === 'custom_local' ? { voice_ringtone: 'zunivo_ring_horizon' } : {}),
      ...(prefs.video_ringtone === 'custom_local' ? { video_ringtone: 'zunivo_video_aurora' } : {}),
      ...(prefs.message_tone === 'custom_local' ? { message_tone: 'zunivo_msg_crystal' } : {}),
      ...(prefs.group_tone === 'custom_local' ? { group_tone: 'zunivo_grp_pulse' } : {}),
    };
    await saveNotificationPreferences(user.id, patch);
    setPrefs((prev) => ({ ...prev, ...patch }));
    onStatusMessage?.('Removed custom device audio and restored studio default.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Music size={17} style={{ color: 'var(--brand-cobalt-bright)' }} /> ZUNIVO Sound &amp; Ringtone Studio
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Original royalty-free studio chimes &amp; ringtones. Preview, stop, and save selections persistently across your account.
            </p>
          </div>
          {playingId && (
            <button
              type="button"
              className="z-btn z-btn-danger z-btn-sm"
              onClick={() => {
                stopSoundPreview();
                setPlayingId(null);
              }}
            >
              <Square size={12} /> Stop Preview
            </button>
          )}
        </div>

        {/* Custom Local Sound Upload */}
        <div
          className="z-card-elevated"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>Custom Sound (Device Audio)</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {customSound
                ? `Loaded: ${customSound.name}`
                : 'Upload your own short MP3/WAV/OGG clip (max 1.5 MB) to use as a ringtone or alert.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {customSound && (
              <>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => handlePreviewToggle('custom_local', 'zunivo_ring_horizon')}
                >
                  {playingId === 'custom_local' ? <><Square size={12} /> Stop</> : <><Play size={12} /> Preview</>}
                </button>
                <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={handleClearCustom}>
                  <Trash2 size={12} /> Remove
                </button>
              </>
            )}
            <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={13} /> Upload Audio
              <input
                type="file"
                accept="audio/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  void handleCustomUpload(f);
                }}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Category Grids */}
      {CATEGORY_META.map((cat) => {
        const sounds = STUDIO_SOUNDS.filter((s) => s.category === cat.key);
        const currentSelected = (prefs[cat.key] as string | undefined) || sounds[0]?.id;
        return (
          <div key={cat.key} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                <span style={{ color: 'var(--brand-cobalt-bright)' }}>{cat.icon}</span> {cat.title}
              </h4>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 2 }}>{cat.description}</p>
            </div>

            <div className="z-grid-2" style={{ gap: 8 }}>
              {sounds.map((s) => {
                const selected = currentSelected === s.id;
                const isPlaying = playingId === s.id;
                return (
                  <div
                    key={s.id}
                    className="z-card-elevated"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      borderColor: selected ? 'var(--brand-cobalt)' : undefined,
                      background: selected ? 'rgba(59,130,246,0.10)' : undefined,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong className="truncate" style={{ fontSize: 'var(--text-xs)' }}>{s.name}</strong>
                        <span className="z-pill" style={{ fontSize: 10, padding: '1px 6px' }}>{s.durationLabel}</span>
                      </div>
                      <div className="truncate" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {s.subtitle}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="z-btn z-btn-secondary z-btn-sm"
                        onClick={() => handlePreviewToggle(s.id, sounds[0].id)}
                        aria-label={`${isPlaying ? 'Stop' : 'Preview'} ${s.name}`}
                      >
                        {isPlaying ? <Square size={12} /> : <Play size={12} />}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        className={`z-btn z-btn-sm ${selected ? 'z-btn-primary' : 'z-btn-secondary'}`}
                        onClick={() => void handleSelectSound(cat.key, s.id, s.name)}
                      >
                        {selected ? <><Check size={12} /> Active</> : 'Select'}
                      </button>
                    </div>
                  </div>
                );
              })}

              {customSound && (
                <div
                  className="z-card-elevated"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    borderColor: currentSelected === 'custom_local' ? 'var(--brand-cobalt)' : undefined,
                    background: currentSelected === 'custom_local' ? 'rgba(59,130,246,0.10)' : undefined,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong className="truncate" style={{ fontSize: 'var(--text-xs)' }}>Custom: {customSound.name}</strong>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Device uploaded audio</div>
                  </div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      onClick={() => handlePreviewToggle('custom_local', sounds[0].id)}
                    >
                      {playingId === 'custom_local' ? <Square size={12} /> : <Play size={12} />}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      className={`z-btn z-btn-sm ${currentSelected === 'custom_local' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                      onClick={() => void handleSelectSound(cat.key, 'custom_local', customSound.name)}
                    >
                      {currentSelected === 'custom_local' ? <><Check size={12} /> Active</> : 'Select'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
