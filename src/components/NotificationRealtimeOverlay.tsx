import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  getActiveConversationTracker,
  isQuietHoursActiveLocal,
  loadNotificationPreferences,
  playZunivoSound,
  stopZunivoRingtone,
} from '../lib/notifications';
import type { NotificationItem, NotificationPreferences } from '../types/database';

/**
 * Global WhatsApp-style foreground real-time notification banner for messages & social activity.
 * Suppresses active-conversation message banners and plays user-selected ZUNIVO Sound Studio tones.
 * Incoming Voice/Video calls are presented full-screen by GlobalCallOverlay via CallProvider.
 */
export const NotificationRealtimeOverlay: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [toast, setToast] = useState<NotificationItem | null>(null);

  const prefsRef = useRef<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    void loadNotificationPreferences(user.id).then((loaded) => {
      setPrefs(loaded);
      prefsRef.current = loaded;
    });

    const prefCh = supabase
      .channel(`notif-prefs-live:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notification_preferences', filter: `user_id=eq.${user.id}` },
        async () => {
          const refreshed = await loadNotificationPreferences(user.id);
          setPrefs(refreshed);
          prefsRef.current = refreshed;
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(prefCh);
    };
  }, [user?.id]);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    if (!user?.id) return;

    const ch = supabase
      .channel(`notif-overlay:${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` },
        (payload) => {
          const item = payload.new as NotificationItem;
          if (!item?.id || seenIdsRef.current.has(item.id)) return;
          seenIdsRef.current.add(item.id);

          const p = prefsRef.current;
          if (!p.push_enabled) return;
          if (item.category !== 'system' && isQuietHoursActiveLocal(p)) return;

          const meta = (item.metadata ?? {}) as Record<string, unknown>;
          const convId = String(meta.conversationId ?? '');
          const eventType = String(meta.eventType ?? item.category ?? '');

          // Suppress foreground message toast if user is already viewing this exact chat
          if (item.category === 'message' && convId && convId === getActiveConversationTracker()) {
            return;
          }

          // Incoming calls are presented by the full-screen GlobalCallOverlay via CallProvider
          if (item.category === 'call' || eventType === 'call_incoming') {
            return;
          }

          setToast(item);
          if (p.sound_enabled) {
            const isGroupMsg = Boolean(meta.isGroup);
            if (item.category === 'message') {
              playZunivoSound(
                isGroupMsg ? 'group' : 'message',
                false,
                isGroupMsg ? p.group_tone : p.message_tone,
              );
            } else {
              playZunivoSound('ping');
            }
          }
          if (p.vibration_enabled && typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([120, 60, 120]);
          }
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
          toastTimerRef.current = setTimeout(() => setToast(null), 5500);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
      stopZunivoRingtone();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (callTimerRef.current) clearTimeout(callTimerRef.current);
    };
  }, [user?.id]);

  return (
    <>
      {/* Floating Foreground Message / Social / Missed-Call Toast Banner */}
      {toast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            top: 'calc(var(--safe-top) + 12px)',
            right: 12,
            width: 'min(92vw, 360px)',
            zIndex: 170,
            background: 'var(--bg-surface)',
            border: '1px solid var(--brand-cobalt)',
            borderRadius: 'var(--radius-lg)',
            padding: 12,
            boxShadow: 'var(--shadow-lg)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 'var(--radius-md)',
              background: 'rgba(59,130,246,0.16)',
              color: 'var(--brand-cobalt-bright)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Bell size={16} />
          </div>
          <button
            type="button"
            onClick={async () => {
              const target = toast.deep_link || '/notifications';
              setToast(null);
              await supabase.from('notifications').update({ is_read: true }).eq('id', toast.id);
              navigate(target);
            }}
            style={{ textAlign: 'left', flex: 1, minWidth: 0 }}
          >
            <div className="truncate" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--text-primary)' }}>
              {toast.title}
            </div>
            <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              {toast.body}
            </div>
          </button>
          <button type="button" className="z-btn-icon" style={{ width: 28, height: 28 }} onClick={() => setToast(null)} aria-label="Dismiss notification">
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
};
