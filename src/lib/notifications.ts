import { callEdgeFunction, supabase } from './supabase';
import type { NotificationPreferences } from '../types/database';

import { DEFAULT_SOUND_SELECTION, resolveSoundSrc } from './soundStudio';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  push_enabled: true,
  messages_enabled: true,
  group_messages_enabled: true,
  calls_enabled: true,
  voice_calls_enabled: true,
  video_calls_enabled: true,
  missed_calls_enabled: true,
  friend_requests_enabled: true,
  other_activity_enabled: true,
  social_enabled: true,
  stories_enabled: true,
  live_enabled: true,
  communities_enabled: true,
  sound_enabled: true,
  vibration_enabled: true,
  previews_enabled: true,
  lockscreen_previews_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '07:00',
  timezone_offset_minutes: typeof Date !== 'undefined' ? new Date().getTimezoneOffset() : 0,
  voice_ringtone: DEFAULT_SOUND_SELECTION.voice_ringtone,
  video_ringtone: DEFAULT_SOUND_SELECTION.video_ringtone,
  message_tone: DEFAULT_SOUND_SELECTION.message_tone,
  group_tone: DEFAULT_SOUND_SELECTION.group_tone,
  custom_sound_name: null,
};

export interface FcmProviderStatus {
  configured: boolean;
  protocol?: string;
  requiredSecret?: string;
  requiredAndroidFile?: string;
  channels?: string[];
}

export function normalizeNotificationPrefs(
  row?: Partial<NotificationPreferences> | null,
): NotificationPreferences {
  const tz = typeof Date !== 'undefined' ? new Date().getTimezoneOffset() : 0;
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    ...(row ?? {}),
    quiet_hours_start: String(row?.quiet_hours_start ?? '22:00').slice(0, 5),
    quiet_hours_end: String(row?.quiet_hours_end ?? '07:00').slice(0, 5),
    timezone_offset_minutes:
      typeof row?.timezone_offset_minutes === 'number' ? row.timezone_offset_minutes : tz,
    voice_ringtone: row?.voice_ringtone || DEFAULT_SOUND_SELECTION.voice_ringtone,
    video_ringtone: row?.video_ringtone || DEFAULT_SOUND_SELECTION.video_ringtone,
    message_tone: row?.message_tone || DEFAULT_SOUND_SELECTION.message_tone,
    group_tone: row?.group_tone || DEFAULT_SOUND_SELECTION.group_tone,
  };
}

export async function loadNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const { data } = await supabase
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  return normalizeNotificationPrefs(data as Partial<NotificationPreferences> | null);
}

export async function saveNotificationPreferences(
  userId: string,
  patch: Partial<NotificationPreferences>,
): Promise<{ ok: boolean; error?: string }> {
  const tz = typeof Date !== 'undefined' ? new Date().getTimezoneOffset() : 0;
  const payload = {
    user_id: userId,
    ...patch,
    timezone_offset_minutes: patch.timezone_offset_minutes ?? tz,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('notification_preferences').upsert(payload, { onConflict: 'user_id' });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export function isQuietHoursActiveLocal(prefs: NotificationPreferences, now = new Date()): boolean {
  if (!prefs.quiet_hours_enabled) return false;
  const parseMin = (hhmm: string, fallback: number) => {
    const m = hhmm.match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = parseMin(prefs.quiet_hours_start, 22 * 60);
  const end = parseMin(prefs.quiet_hours_end, 7 * 60);
  if (start === end) return false;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

export async function checkFcmProviderStatus(): Promise<FcmProviderStatus> {
  const res = await callEdgeFunction<FcmProviderStatus>('fcm-notify', { action: 'status' }, true);
  if (!res.ok || !res.data) {
    return {
      configured: false,
      protocol: 'FCM HTTP v1 (RS256 OAuth2)',
      requiredSecret: 'FCM_SERVICE_ACCOUNT_JSON',
      requiredAndroidFile: 'android/app/google-services.json',
    };
  }
  return res.data;
}

export type VerifiedNotificationPayload =
  | { eventType: 'message'; messageId: string }
  | { eventType: 'call_incoming' | 'call_missed' | 'call_ended' | 'call_declined'; callId: string }
  | { eventType: 'friend_request' | 'friend_accepted'; requestId: string }
  | { eventType: 'self_test'; nonce?: string };

/**
 * Triggers server-verified in-app + FCM HTTP v1 notification dispatch.
 * Server validates event ownership, blocks, conversation mute, user preferences, quiet hours, and deduplication.
 */
export async function dispatchVerifiedNotification(payload: VerifiedNotificationPayload) {
  return callEdgeFunction<{
    ok?: boolean;
    fcmConfigured?: boolean;
    inAppSaved?: number;
    pushDelivered?: number;
    duplicatesSkipped?: number;
    skippedByPreference?: number;
  }>('fcm-notify', payload, true);
}

// Active conversation tracker (shared by ChatsPage & NotificationRealtimeOverlay to suppress active-chat popups)
let currentActiveConversationId = '';

export function setActiveConversationTracker(conversationId: string): void {
  currentActiveConversationId = conversationId || '';
}

export function getActiveConversationTracker(): string {
  return currentActiveConversationId;
}

// Play genuine ZUNIVO Sound Studio audio assets respecting user selection
let activeRingtoneAudio: HTMLAudioElement | null = null;

export function playZunivoSound(
  kind: 'message' | 'group' | 'ping' | 'call' | 'video_call',
  loop = false,
  selectedSoundId?: string | null,
): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  try {
    const fallbackId =
      kind === 'video_call'
        ? DEFAULT_SOUND_SELECTION.video_ringtone
        : kind === 'call'
          ? DEFAULT_SOUND_SELECTION.voice_ringtone
          : kind === 'group'
            ? DEFAULT_SOUND_SELECTION.group_tone
            : DEFAULT_SOUND_SELECTION.message_tone;

    const src =
      kind === 'ping' && !selectedSoundId
        ? '/sounds/zunivo_notification_ping.wav'
        : resolveSoundSrc(selectedSoundId, fallbackId);

    const isRing = kind === 'call' || kind === 'video_call';
    if (isRing) stopZunivoRingtone();
    const audio = new Audio(src);
    audio.loop = loop;
    audio.volume = isRing ? 0.85 : 0.72;
    if (isRing) activeRingtoneAudio = audio;
    void audio.play().catch(() => {
      // Browser autoplay policy may require prior user interaction
    });
  } catch {
    // ignore audio errors in headless environments
  }
}

export function stopZunivoRingtone(): void {
  if (activeRingtoneAudio) {
    try {
      activeRingtoneAudio.pause();
      activeRingtoneAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeRingtoneAudio = null;
  }
}
