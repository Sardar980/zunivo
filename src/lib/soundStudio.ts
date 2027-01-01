/**
 * ZUNIVO Sound & Ringtone Studio Catalog & Audio Engine
 * Original royalty-free synthesized studio WAV assets bundled in /public/sounds/
 * and mirrored in Android res/raw/ for native notification channels.
 */

export type SoundCategory = 'voice_ringtone' | 'video_ringtone' | 'message_tone' | 'group_tone';

export interface StudioSoundPreset {
  id: string;
  name: string;
  subtitle: string;
  category: SoundCategory;
  src: string;
  durationLabel: string;
  loopable: boolean;
}

export const STUDIO_SOUNDS: StudioSoundPreset[] = [
  // Voice Call Ringtones
  {
    id: 'zunivo_ring_horizon',
    name: 'ZUNIVO Horizon',
    subtitle: 'Signature warm metallic chime arpeggio',
    category: 'voice_ringtone',
    src: '/sounds/zunivo_ring_horizon.wav',
    durationLabel: '3.2s',
    loopable: true,
  },
  {
    id: 'zunivo_ring_titanium',
    name: 'Titanium Pulse',
    subtitle: 'Crisp modern harmonic synth bell',
    category: 'voice_ringtone',
    src: '/sounds/zunivo_ring_titanium.wav',
    durationLabel: '3.0s',
    loopable: true,
  },
  {
    id: 'zunivo_ring_celestial',
    name: 'Celestial Chime',
    subtitle: 'Airy ambient harp harmonic chord',
    category: 'voice_ringtone',
    src: '/sounds/zunivo_ring_celestial.wav',
    durationLabel: '3.1s',
    loopable: true,
  },
  {
    id: 'zunivo_ring_classic',
    name: 'Classic Crystal',
    subtitle: 'Refined dual-tone modern ring',
    category: 'voice_ringtone',
    src: '/sounds/zunivo_ring_classic.wav',
    durationLabel: '3.0s',
    loopable: true,
  },
  // Video Call Ringtones
  {
    id: 'zunivo_video_aurora',
    name: 'Aurora Rising',
    subtitle: 'Bright uplifting stereo chord progression',
    category: 'video_ringtone',
    src: '/sounds/zunivo_video_aurora.wav',
    durationLabel: '3.1s',
    loopable: true,
  },
  {
    id: 'zunivo_video_prism',
    name: 'Prism Glow',
    subtitle: 'Sparkling high-clarity pluck melody',
    category: 'video_ringtone',
    src: '/sounds/zunivo_video_prism.wav',
    durationLabel: '3.0s',
    loopable: true,
  },
  {
    id: 'zunivo_video_orbit',
    name: 'Orbit Wave',
    subtitle: 'Cinematic spatial ambient ringtone',
    category: 'video_ringtone',
    src: '/sounds/zunivo_video_orbit.wav',
    durationLabel: '3.2s',
    loopable: true,
  },
  // Message Notification Tones
  {
    id: 'zunivo_msg_crystal',
    name: 'Crystal Drop',
    subtitle: 'Clean signature two-note chime',
    category: 'message_tone',
    src: '/sounds/zunivo_msg_crystal.wav',
    durationLabel: '0.8s',
    loopable: false,
  },
  {
    id: 'zunivo_msg_feather',
    name: 'Soft Feather',
    subtitle: 'Gentle warm marimba tap',
    category: 'message_tone',
    src: '/sounds/zunivo_msg_feather.wav',
    durationLabel: '0.7s',
    loopable: false,
  },
  {
    id: 'zunivo_msg_spark',
    name: 'Cobalt Spark',
    subtitle: 'Crisp triple-harmonic alert',
    category: 'message_tone',
    src: '/sounds/zunivo_msg_spark.wav',
    durationLabel: '0.7s',
    loopable: false,
  },
  // Group Notification Tones
  {
    id: 'zunivo_grp_pulse',
    name: 'Ensemble Pulse',
    subtitle: 'Rich four-note group chord',
    category: 'group_tone',
    src: '/sounds/zunivo_grp_pulse.wav',
    durationLabel: '0.9s',
    loopable: false,
  },
  {
    id: 'zunivo_grp_ripple',
    name: 'Echo Ripple',
    subtitle: 'Layered soft harmonic ping',
    category: 'group_tone',
    src: '/sounds/zunivo_grp_ripple.wav',
    durationLabel: '0.9s',
    loopable: false,
  },
];

export const DEFAULT_SOUND_SELECTION = {
  voice_ringtone: 'zunivo_ring_horizon',
  video_ringtone: 'zunivo_video_aurora',
  message_tone: 'zunivo_msg_crystal',
  group_tone: 'zunivo_grp_pulse',
};

const CUSTOM_SOUND_DATA_KEY = 'zunivo_custom_sound_dataurl';
const CUSTOM_SOUND_NAME_KEY = 'zunivo_custom_sound_name';

export function getCustomLocalSound(): { name: string; dataUrl: string } | null {
  try {
    const dataUrl = localStorage.getItem(CUSTOM_SOUND_DATA_KEY);
    const name = localStorage.getItem(CUSTOM_SOUND_NAME_KEY);
    if (dataUrl && name) return { name, dataUrl };
    return null;
  } catch {
    return null;
  }
}

export async function saveCustomLocalSound(file: File): Promise<{ ok: boolean; name?: string; error?: string }> {
  if (!file.type.startsWith('audio/')) {
    return { ok: false, error: 'Please select an audio file (MP3, WAV, OGG, M4A).' };
  }
  if (file.size > 1_500_000) {
    return { ok: false, error: 'Custom sound must be 1.5 MB or smaller for fast mobile playback.' };
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const result = String(reader.result ?? '');
        localStorage.setItem(CUSTOM_SOUND_DATA_KEY, result);
        localStorage.setItem(CUSTOM_SOUND_NAME_KEY, file.name);
        resolve({ ok: true, name: file.name });
      } catch {
        resolve({ ok: false, error: 'Browser storage quota exceeded for custom audio.' });
      }
    };
    reader.onerror = () => resolve({ ok: false, error: 'Could not read audio file.' });
    reader.readAsDataURL(file);
  });
}

export function clearCustomLocalSound(): void {
  try {
    localStorage.removeItem(CUSTOM_SOUND_DATA_KEY);
    localStorage.removeItem(CUSTOM_SOUND_NAME_KEY);
  } catch {
    // ignore
  }
}

export function resolveSoundSrc(soundId: string | null | undefined, fallbackId: string): string {
  if (soundId === 'custom_local') {
    const custom = getCustomLocalSound();
    if (custom?.dataUrl) return custom.dataUrl;
  }
  const found = STUDIO_SOUNDS.find((s) => s.id === soundId);
  if (found) return found.src;
  const fallback = STUDIO_SOUNDS.find((s) => s.id === fallbackId);
  return fallback?.src ?? '/sounds/zunivo_msg_crystal.wav';
}

let previewAudio: HTMLAudioElement | null = null;
let previewPlayingId: string | null = null;

export function stopSoundPreview(): void {
  if (previewAudio) {
    try {
      previewAudio.pause();
      previewAudio.currentTime = 0;
    } catch {
      // ignore
    }
    previewAudio = null;
  }
  previewPlayingId = null;
}

export function playSoundPreview(
  soundId: string,
  fallbackId: string,
  onEnded?: () => void,
): { playing: boolean; id: string } {
  stopSoundPreview();
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    return { playing: false, id: soundId };
  }
  const src = resolveSoundSrc(soundId, fallbackId);
  try {
    const audio = new Audio(src);
    audio.volume = 0.82;
    audio.onended = () => {
      previewAudio = null;
      previewPlayingId = null;
      onEnded?.();
    };
    previewAudio = audio;
    previewPlayingId = soundId;
    void audio.play().catch(() => {
      previewAudio = null;
      previewPlayingId = null;
      onEnded?.();
    });
    return { playing: true, id: soundId };
  } catch {
    return { playing: false, id: soundId };
  }
}

export function getCurrentlyPlayingPreviewId(): string | null {
  return previewPlayingId;
}
