import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  MessageSquare,
  Moon,
  PhoneCall,
  PhoneMissed,
  Settings,
  Smartphone,
  Sparkles,
  UserPlus,
  Users,
  Vibrate,
  Video,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  checkFcmProviderStatus,
  DEFAULT_NOTIFICATION_PREFS,
  dispatchVerifiedNotification,
  loadNotificationPreferences,
  playZunivoSound,
  saveNotificationPreferences,
  type FcmProviderStatus,
} from '../lib/notifications';
import {
  getAndroidNotificationPermissionStatus,
  isNativeAndroid,
  openAndroidNotificationSettings,
} from '../lib/nativeBridge';
import type { NotificationPreferences } from '../types/database';

interface ToggleRowProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ icon, title, description, checked, disabled, onChange }) => (
  <label
    className="z-card-elevated"
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '11px 13px',
      opacity: disabled ? 0.55 : 1,
      cursor: disabled ? 'not-allowed' : 'pointer',
    }}
  >
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0, flex: 1 }}>
      <span style={{ color: checked && !disabled ? 'var(--brand-cobalt-bright)' : 'var(--text-muted)', marginTop: 2, flexShrink: 0 }}>
        {icon}
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 1 }}>{description}</div>
      </div>
    </div>
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      style={{ width: 18, height: 18, accentColor: 'var(--brand-cobalt)', flexShrink: 0 }}
    />
  </label>
);

export const NotificationSettingsPanel: React.FC<{ onStatusMessage?: (msg: string) => void }> = ({
  onStatusMessage,
}) => {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [fcmStatus, setFcmStatus] = useState<FcmProviderStatus | null>(null);
  const [sysPerm, setSysPerm] = useState<{
    platform: 'android' | 'web';
    systemEnabled: boolean;
    runtimeGranted: boolean;
    webPermission?: NotificationPermission | 'unsupported';
  } | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [localMsg, setLocalMsg] = useState<{ type: 'success' | 'info' | 'warning'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [loadedPrefs, status, perm] = await Promise.all([
      loadNotificationPreferences(user.id),
      checkFcmProviderStatus(),
      getAndroidNotificationPermissionStatus(),
    ]);
    setPrefs(loadedPrefs);
    setFcmStatus(status);
    setSysPerm(perm);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updatePref = async <K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ) => {
    if (!user?.id) return;
    const prev = prefs;
    const next: NotificationPreferences = { ...prefs, [key]: value };
    setPrefs(next);
    setSavingKey(String(key));
    const res = await saveNotificationPreferences(user.id, {
      [key]: value,
      timezone_offset_minutes: new Date().getTimezoneOffset(),
    });
    setSavingKey(null);
    if (!res.ok) {
      setPrefs(prev);
      setLocalMsg({ type: 'warning', text: res.error || 'Could not save notification preference.' });
      return;
    }
    const text = 'Notification preference saved and synced across your devices.';
    setLocalMsg({ type: 'success', text });
    onStatusMessage?.(text);
  };

  const handleOpenSystemSettings = async () => {
    if (isNativeAndroid()) {
      const opened = await openAndroidNotificationSettings();
      if (!opened) {
        setLocalMsg({
          type: 'info',
          text: 'Open Android Settings → Apps → ZUNIVO → Notifications to manage system-level channels.',
        });
      }
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const result = await Notification.requestPermission();
      const updated = await getAndroidNotificationPermissionStatus();
      setSysPerm(updated);
      setLocalMsg({
        type: result === 'granted' ? 'success' : 'warning',
        text:
          result === 'granted'
            ? 'Browser notification permission granted.'
            : 'Browser notifications are blocked or dismissed. Re-enable them in browser site settings.',
      });
    }
  };

  const handleSelfTest = async () => {
    if (!user?.id) return;
    setTestBusy(true);
    setLocalMsg(null);
    const res = await dispatchVerifiedNotification({ eventType: 'self_test', nonce: String(Date.now()) });
    setTestBusy(false);
    if (!res.ok) {
      setLocalMsg({ type: 'warning', text: res.error || 'Notification self-test failed.' });
      return;
    }
    if (prefs.sound_enabled && prefs.push_enabled) {
      playZunivoSound('message');
    }
    const skipped = (res.data?.skippedByPreference ?? 0) > 0;
    const fcmReady = Boolean(res.data?.fcmConfigured);
    setLocalMsg({
      type: skipped ? 'info' : 'success',
      text: skipped
        ? 'Backend honored your disabled notifications / Quiet Hours setting and suppressed delivery.'
        : fcmReady
          ? `Self-test delivered (in-app saved: ${res.data?.inAppSaved ?? 0}, FCM push delivered: ${res.data?.pushDelivered ?? 0}).`
          : 'In-app Realtime self-test delivered & logged. External Android FCM push awaits Firebase credentials (google-services.json + FCM_SERVICE_ACCOUNT_JSON).',
    });
  };

  const masterOff = !prefs.push_enabled;

  if (loading) {
    return (
      <div className="z-card" style={{ padding: 18, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
        Loading your synced notification preferences...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header & Master Switch */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bell size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Notification Settings
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Every switch is enforced server-side before push or alert dispatch, persisted across logout/login, and synced across devices.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => playZunivoSound('message')}
              title="Preview ZUNIVO message chime"
            >
              <Volume2 size={13} /> Preview Tone
            </button>
            <button
              type="button"
              className="z-btn z-btn-primary z-btn-sm"
              disabled={testBusy}
              onClick={handleSelfTest}
            >
              <Sparkles size={13} /> {testBusy ? 'Testing...' : 'Send Self-Test'}
            </button>
          </div>
        </div>

        {localMsg && (
          <div className={`z-alert ${localMsg.type}`} style={{ fontSize: 'var(--text-xs)' }}>
            {localMsg.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{localMsg.text}</span>
          </div>
        )}

        <ToggleRow
          icon={prefs.push_enabled ? <Bell size={17} /> : <BellOff size={17} />}
          title="All Notifications"
          description="Master control. Turning this off stops all ZUNIVO message, call, and social push deliveries on the server."
          checked={prefs.push_enabled}
          onChange={(v) => updatePref('push_enabled', v)}
        />
      </div>

      {/* Category Controls */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>
          Messaging &amp; Call Categories
        </h4>
        <div className="z-grid-2" style={{ gap: 10 }}>
          <ToggleRow
            icon={<MessageSquare size={16} />}
            title="Message Notifications"
            description="Private 1:1 messages, replies, and media."
            checked={prefs.messages_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('messages_enabled', v)}
          />
          <ToggleRow
            icon={<Users size={16} />}
            title="Group Notifications"
            description="Group conversation messages and updates."
            checked={prefs.group_messages_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('group_messages_enabled', v)}
          />
          <ToggleRow
            icon={<PhoneCall size={16} />}
            title="Voice Call Notifications"
            description="High-priority incoming voice call alerts & ringtone."
            checked={prefs.voice_calls_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('voice_calls_enabled', v)}
          />
          <ToggleRow
            icon={<Video size={16} />}
            title="Video Call Notifications"
            description="Incoming 1:1 and group video call invitations."
            checked={prefs.video_calls_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('video_calls_enabled', v)}
          />
          <ToggleRow
            icon={<PhoneMissed size={16} />}
            title="Missed Call Notifications"
            description="Instant alerts when you miss a voice or video call."
            checked={prefs.missed_calls_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('missed_calls_enabled', v)}
          />
          <ToggleRow
            icon={<UserPlus size={16} />}
            title="Friend Request Notifications"
            description="Incoming friend requests and accepted connections."
            checked={prefs.friend_requests_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('friend_requests_enabled', v)}
          />
        </div>
        <ToggleRow
          icon={<Sparkles size={16} />}
          title="Other Activity & System Alerts"
          description="Social interactions, community events, and account security notices."
          checked={prefs.other_activity_enabled}
          disabled={masterOff}
          onChange={(v) => updatePref('other_activity_enabled', v)}
        />
      </div>

      {/* Sound, Vibration & Privacy Previews */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>
          Sound, Vibration &amp; Preview Privacy
        </h4>
        <div className="z-grid-2" style={{ gap: 10 }}>
          <ToggleRow
            icon={<Volume2 size={16} />}
            title="Notification Sound"
            description="Play ZUNIVO studio chimes and ringtone."
            checked={prefs.sound_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('sound_enabled', v)}
          />
          <ToggleRow
            icon={<Vibrate size={16} />}
            title="Vibration"
            description="Vibrate device on incoming messages and calls."
            checked={prefs.vibration_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('vibration_enabled', v)}
          />
          <ToggleRow
            icon={<Eye size={16} />}
            title="Notification Previews"
            description="Show message text inside notifications. When off, only 'New message' is sent."
            checked={prefs.previews_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('previews_enabled', v)}
          />
          <ToggleRow
            icon={<Lock size={16} />}
            title="Lock-Screen Previews"
            description="Display notification body on locked Android screen (subject to Android lock-screen policy)."
            checked={prefs.lockscreen_previews_enabled}
            disabled={masterOff}
            onChange={(v) => updatePref('lockscreen_previews_enabled', v)}
          />
        </div>
      </div>

      {/* Quiet Hours / Do Not Disturb */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Moon size={16} style={{ color: 'var(--brand-cobalt-bright)' }} /> Quiet Hours / Do Not Disturb
          </h4>
          {savingKey && <span className="z-pill info">Syncing...</span>}
        </div>
        <ToggleRow
          icon={<Clock size={16} />}
          title="Schedule Quiet Hours"
          description="Automatically suppress non-urgent notifications on the server during your chosen sleep window."
          checked={prefs.quiet_hours_enabled}
          disabled={masterOff}
          onChange={(v) => updatePref('quiet_hours_enabled', v)}
        />
        {prefs.quiet_hours_enabled && !masterOff && (
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label">Quiet Hours Start</label>
              <input
                type="time"
                className="z-input"
                value={prefs.quiet_hours_start}
                onChange={(e) => updatePref('quiet_hours_start', e.target.value)}
              />
            </div>
            <div>
              <label className="z-label">Quiet Hours End</label>
              <input
                type="time"
                className="z-input"
                value={prefs.quiet_hours_end}
                onChange={(e) => updatePref('quiet_hours_end', e.target.value)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Android System Override & Firebase Push Status */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Smartphone size={16} style={{ color: 'var(--brand-cobalt-bright)' }} /> System Permission &amp; Delivery Status
          </h4>
          <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleOpenSystemSettings}>
            <Settings size={13} /> {isNativeAndroid() ? 'Open Android Notification Settings' : 'Enable Browser Notifications'}
          </button>
        </div>

        <div className="z-grid-2" style={{ gap: 10 }}>
          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <strong>Device Notification Permission</strong>
              <span className={`z-pill ${sysPerm?.systemEnabled ? 'success' : 'warning'}`}>
                {sysPerm?.systemEnabled ? 'Allowed' : 'Action Needed'}
              </span>
            </div>
            <p style={{ color: 'var(--text-secondary)' }}>
              Android system settings (Do Not Disturb, battery optimization, channel muting, or lock-screen redaction) always take precedence over in-app ZUNIVO settings.
            </p>
          </div>

          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <strong>Firebase Cloud Messaging (FCM v1)</strong>
              <span className={`z-pill ${fcmStatus?.configured ? 'success' : 'warning'}`}>
                {fcmStatus?.configured ? 'Configured' : 'Awaiting Firebase Key'}
              </span>
            </div>
            <p style={{ color: 'var(--text-secondary)' }}>
              {fcmStatus?.configured
                ? 'Server-side FCM HTTP v1 delivery is active for background, minimized, and terminated Android app states.'
                : 'In-app Realtime notifications & tones are active. Background/terminated Android push activates once google-services.json and FCM_SERVICE_ACCOUNT_JSON are provisioned.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
