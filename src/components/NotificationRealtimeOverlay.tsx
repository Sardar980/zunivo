import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, PhoneCall, PhoneOff, Video, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  dispatchVerifiedNotification,
  getActiveConversationTracker,
  isQuietHoursActiveLocal,
  loadNotificationPreferences,
  playZunivoSound,
  stopZunivoRingtone,
} from '../lib/notifications';
import { dismissAndroidCallNotification } from '../lib/nativeBridge';
import { UserAvatar } from './StatusViews';
import type { NotificationItem, NotificationPreferences } from '../types/database';

/**
 * Global WhatsApp-style foreground real-time notification banner & incoming Voice/Video call overlay.
 * Suppresses active-conversation message banners, plays genuine ZUNIVO studio tones when allowed,
 * and offers Answer / Decline controls for incoming calls.
 */
export const NotificationRealtimeOverlay: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [toast, setToast] = useState<NotificationItem | null>(null);
  const [incomingCall, setIncomingCall] = useState<{
    notificationId: string;
    callId: string;
    roomCode: string;
    callerName: string;
    callerAvatar?: string;
    isVideo: boolean;
  } | null>(null);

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

          if (item.category === 'call' || eventType === 'call_incoming') {
            const isVideo = Boolean(meta.isVideo) || String(meta.callType ?? '').includes('video');
            if ((isVideo && !p.video_calls_enabled) || (!isVideo && !p.voice_calls_enabled)) return;

            const callId = String(meta.callId ?? '');
            const roomCode = String(meta.roomCode ?? '');
            setIncomingCall({
              notificationId: item.id,
              callId,
              roomCode,
              callerName: String(meta.callerName ?? item.title ?? 'ZUNIVO Caller'),
              callerAvatar: typeof meta.callerAvatar === 'string' ? meta.callerAvatar : undefined,
              isVideo,
            });
            if (p.sound_enabled) playZunivoSound('call', true);
            if (p.vibration_enabled && typeof navigator !== 'undefined' && navigator.vibrate) {
              navigator.vibrate([450, 250, 450, 250, 450]);
            }
            if (callTimerRef.current) clearTimeout(callTimerRef.current);
            callTimerRef.current = setTimeout(() => {
              stopZunivoRingtone();
              setIncomingCall(null);
            }, 42000);
            return;
          }

          setToast(item);
          if (p.sound_enabled) {
            playZunivoSound(item.category === 'message' ? 'message' : 'ping');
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

  const handleAnswerCall = async () => {
    if (!incomingCall) return;
    stopZunivoRingtone();
    const { callId, roomCode, notificationId } = incomingCall;
    setIncomingCall(null);
    await dismissAndroidCallNotification(callId);
    if (callId) {
      await supabase.rpc('update_call_status', { p_call_id: callId, p_status: 'active' });
    }
    await supabase.from('notifications').update({ is_read: true }).eq('id', notificationId);
    navigate(`/calls?room=${encodeURIComponent(roomCode)}&callId=${encodeURIComponent(callId)}&action=answer`);
  };

  const handleDeclineCall = async () => {
    if (!incomingCall) return;
    stopZunivoRingtone();
    const { callId, notificationId } = incomingCall;
    setIncomingCall(null);
    await dismissAndroidCallNotification(callId);
    if (callId) {
      await supabase.rpc('update_call_status', { p_call_id: callId, p_status: 'declined' });
      void dispatchVerifiedNotification({ eventType: 'call_declined', callId });
    }
    await supabase.from('notifications').update({ is_read: true }).eq('id', notificationId);
  };

  return (
    <>
      {/* WhatsApp-Style Incoming Voice/Video Call Overlay */}
      {incomingCall && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Incoming ZUNIVO Call"
          style={{
            position: 'fixed',
            top: 'calc(var(--safe-top) + 12px)',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'min(94vw, 400px)',
            zIndex: 180,
            background: 'linear-gradient(145deg, rgba(15,23,42,0.97), rgba(30,41,59,0.96))',
            color: '#f8fafc',
            border: '1px solid rgba(96, 165, 250, 0.45)',
            borderRadius: 'var(--radius-xl)',
            padding: 16,
            boxShadow: '0 22px 60px rgba(0, 0, 0, 0.65)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <UserAvatar name={incomingCall.callerName} src={incomingCall.callerAvatar} size={50} online />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#60a5fa', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
                {incomingCall.isVideo ? <Video size={13} /> : <PhoneCall size={13} />}
                Incoming ZUNIVO {incomingCall.isVideo ? 'Video' : 'Voice'} Call
              </div>
              <div className="font-display truncate" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                {incomingCall.callerName}
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <button
              type="button"
              className="z-btn"
              onClick={handleDeclineCall}
              style={{ background: '#dc2626', color: '#ffffff' }}
            >
              <PhoneOff size={15} /> Decline
            </button>
            <button
              type="button"
              className="z-btn"
              onClick={handleAnswerCall}
              style={{ background: '#10b981', color: '#ffffff' }}
            >
              {incomingCall.isVideo ? <Video size={15} /> : <PhoneCall size={15} />} Answer
            </button>
          </div>
        </div>
      )}

      {/* Floating Foreground Message / Social / Missed-Call Toast Banner */}
      {toast && !incomingCall && (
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
