import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Music,
  Palette,
  RotateCcw,
  Share2,
  Shield,
  ShieldOff,
  Sun,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../contexts/ThemeContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { getAuthRedirectUrl, validatePassword } from '../lib/authValidation';
import { getUsernameCooldownInfo, validateHandleStrict } from '../lib/identity';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { ACCENT_THEMES, getWallpaperSurfaceStyle, resolveWallpaperPreset } from '../lib/wallpapers';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { LinkedDevicesPanel } from '../components/LinkedDevicesPanel';
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel';
import { PhoneVerificationCard } from '../components/PhoneVerificationCard';
import { SoundStudioPanel } from '../components/SoundStudioPanel';
import { WallpaperPickerModal, type WallpaperTargetScope } from '../components/WallpaperPickerModal';
import { EmptyState, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { AccentTheme, NotificationItem, StorageSummary } from '../types/database';

type SettingsTab = 'profile' | 'devices' | 'settings' | 'sounds' | 'notifications' | 'storage' | 'legal';
const VALID_SETTINGS_TABS: SettingsTab[] = ['profile', 'devices', 'settings', 'sounds', 'notifications', 'storage', 'legal'];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ProfileSettingsPage: React.FC<{ initialTab?: SettingsTab }> = ({
  initialTab = 'profile',
}) => {
  const { user, profile, refreshProfile, signOutCurrent, signOutAllDevices } = useAuth();
  const { mode, resolved, setMode, appearance, updateAppearance } = useTheme();
  const navigate = useNavigate();
  const [tab, setTab] = useState<SettingsTab>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('tab') as SettingsTab | null;
      if (q && VALID_SETTINGS_TABS.includes(q)) return q;
    }
    return initialTab;
  });

  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [isPrivate, setIsPrivate] = useState(profile?.is_private ?? false);
  const [readReceipts, setReadReceipts] = useState(profile?.read_receipts_enabled ?? true);
  const [onlineStatusVisibility, setOnlineStatusVisibility] = useState<'everyone' | 'contacts' | 'nobody'>(
    profile?.online_status_visibility ?? 'everyone',
  );
  const [lastSeenVisibility, setLastSeenVisibility] = useState<'everyone' | 'contacts' | 'nobody'>(
    profile?.last_seen_visibility ?? 'everyone',
  );
  const [messagePrivacy, setMessagePrivacy] = useState(profile?.message_privacy ?? 'everyone');
  const [callPrivacy, setCallPrivacy] = useState(profile?.call_privacy ?? 'everyone');
  const [wallpaperScope, setWallpaperScope] = useState<WallpaperTargetScope | null>(null);

  // Avatar & Cover upload + username change (14-day cooldown)
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [desiredUsername, setDesiredUsername] = useState(profile?.username ?? '');
  const [usernameStatus, setUsernameStatus] = useState<{ state: 'idle' | 'checking' | 'ok' | 'err'; text: string }>({
    state: 'idle',
    text: '',
  });
  const [claimingUsername, setClaimingUsername] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const [devices, setDevices] = useState<Array<{ id: string; device_name: string; platform: string; e2ee_key_fingerprint: string | null; last_active_at: string }>>([]);
  const [activeSessions, setActiveSessions] = useState<Array<{ id: string; user_agent: string | null; is_current: boolean; last_seen_at: string }>>([]);
  const [identities, setIdentities] = useState<Array<{ id: string; provider: string; identity_data?: Record<string, unknown> }>>([]);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');

  const usernameCooldown = getUsernameCooldownInfo(profile?.username_confirmed, profile?.username_updated_at);

  useEffect(() => {
    const q = typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('tab') as SettingsTab | null) : null;
    setTab(q && VALID_SETTINGS_TABS.includes(q) ? q : initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.display_name);
      setBio(profile.bio ?? '');
      setIsPrivate(profile.is_private);
      setReadReceipts(profile.read_receipts_enabled);
      setOnlineStatusVisibility(profile.online_status_visibility);
      setLastSeenVisibility(profile.last_seen_visibility);
      setMessagePrivacy(profile.message_privacy);
      setCallPrivacy(profile.call_privacy);
      setDesiredUsername(profile.username);
    }
  }, [profile]);

  const loadAccountMeta = useCallback(async () => {
    if (!user?.id) return;
    const [{ data: devData }, { data: sessData }, { data: notifData }, idRes, { data: storData }] = await Promise.all([
      supabase.from('user_devices').select('id,device_name,platform,e2ee_key_fingerprint,last_active_at').eq('user_id', user.id).is('revoked_at', null),
      supabase.from('user_sessions').select('id,user_agent,is_current,last_seen_at').eq('user_id', user.id).is('revoked_at', null).order('last_seen_at', { ascending: false }).limit(20),
      supabase.from('notifications').select('*').eq('recipient_id', user.id).order('created_at', { ascending: false }).limit(40),
      supabase.auth.getUserIdentities(),
      supabase.rpc('get_my_storage_summary'),
    ]);
    setDevices((devData ?? []) as Array<{ id: string; device_name: string; platform: string; e2ee_key_fingerprint: string | null; last_active_at: string }>);
    setActiveSessions((sessData ?? []) as Array<{ id: string; user_agent: string | null; is_current: boolean; last_seen_at: string }>);
    setNotifications((notifData ?? []) as NotificationItem[]);
    setIdentities((idRes.data?.identities ?? []) as Array<{ id: string; provider: string; identity_data?: Record<string, unknown> }>);
    if (storData) setStorageSummary(storData as StorageSummary);
  }, [user?.id]);

  useEffect(() => {
    loadAccountMeta();
  }, [loadAccountMeta]);

  // Real-time notifications feed refresh
  useEffect(() => {
    if (!user?.id || tab !== 'notifications') return;
    const ch = supabase
      .channel(`notifs-page:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` }, loadAccountMeta)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, tab, loadAccountMeta]);

  // Debounced live check when user edits desiredUsername
  useEffect(() => {
    if (!profile) return;
    const clean = desiredUsername.trim().replace(/^@+/, '').toLowerCase();
    if (!clean || clean === profile.username.toLowerCase()) {
      setUsernameStatus({ state: 'idle', text: '' });
      return;
    }
    const local = validateHandleStrict(clean);
    if (!local.valid) {
      setUsernameStatus({ state: 'err', text: local.error ?? 'Invalid username.' });
      return;
    }
    let cancelled = false;
    setUsernameStatus({ state: 'checking', text: `Checking @${local.normalized}...` });
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('check_username_availability', { p_username: local.normalized });
      if (cancelled) return;
      const res = data as { available?: boolean; reason?: string | null } | null;
      if (res?.available) setUsernameStatus({ state: 'ok', text: `@${local.normalized} is available!` });
      else setUsernameStatus({ state: 'err', text: res?.reason || `@${local.normalized} is unavailable.` });
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [desiredUsername, profile]);

  const handleAvatarUpload = async (file: File | null) => {
    if (!file || !user?.id) return;
    if (!file.type.startsWith('image/')) {
      setStatusMsg('Avatar must be an image file (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setStatusMsg('Avatar file must be 5 MB or smaller.');
      return;
    }
    setUploadingAvatar(true);
    const ext = (file.name.split('.').pop() || 'png').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'png';
    const path = `${user.id}/avatar_${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (upErr) {
      setUploadingAvatar(false);
      setStatusMsg(`Avatar upload failed: ${upErr.message}`);
      return;
    }
    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
    if (pub?.publicUrl) {
      const { error: updErr } = await supabase.from('profiles').update({ avatar_url: pub.publicUrl }).eq('id', user.id);
      if (updErr) {
        setStatusMsg(`Avatar save error: ${updErr.message}`);
      } else {
        await refreshProfile();
        setStatusMsg('Profile avatar updated.');
      }
    }
    setUploadingAvatar(false);
  };

  const handleCoverUpload = async (file: File | null) => {
    if (!file || !user?.id) return;
    if (!file.type.startsWith('image/')) {
      setStatusMsg('Cover banner must be an image file (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setStatusMsg('Cover image must be 8 MB or smaller.');
      return;
    }
    setUploadingCover(true);
    const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'jpg';
    const path = `${user.id}/cover_${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (upErr) {
      setUploadingCover(false);
      setStatusMsg(`Cover upload failed: ${upErr.message}`);
      return;
    }
    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
    if (pub?.publicUrl) {
      const { error: updErr } = await supabase.from('profiles').update({ cover_url: pub.publicUrl }).eq('id', user.id);
      if (updErr) setStatusMsg(`Cover save error: ${updErr.message}`);
      else {
        await refreshProfile();
        setStatusMsg('Profile cover image updated.');
      }
    }
    setUploadingCover(false);
  };

  const handleClaimNewUsername = async () => {
    if (!profile) return;
    const local = validateHandleStrict(desiredUsername);
    if (!local.valid) {
      setStatusMsg(local.error ?? 'Choose a valid username.');
      return;
    }
    setClaimingUsername(true);
    const { error } = await supabase.rpc('claim_username', {
      p_username: local.normalized,
      p_display_name: displayName.trim() || profile.display_name,
      p_bio: bio.trim(),
    });
    setClaimingUsername(false);
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    await refreshProfile();
    setUsernameStatus({ state: 'idle', text: '' });
    setStatusMsg(`Username updated to @${local.normalized}. Next change available in 14 days.`);
  };

  const handleUpdatePassword = async () => {
    const check = validatePassword(newPassword);
    if (!check.valid) {
      setStatusMsg(check.error ?? 'Choose a stronger password.');
      return;
    }
    if (confirmNewPassword && newPassword !== confirmNewPassword) {
      setStatusMsg('New password and confirmation do not match.');
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) setStatusMsg(`Password update failed: ${error.message}`);
    else {
      setNewPassword('');
      setConfirmNewPassword('');
      setStatusMsg('Password updated successfully.');
    }
  };

  const handleRevokeDevice = async (devId: string) => {
    if (!user?.id) return;
    const { error } = await supabase.rpc('revoke_linked_device', { p_target_device_id: devId });
    if (error) {
      setStatusMsg(`Could not revoke device: ${error.message}`);
      return;
    }
    setStatusMsg('Device revoked from trusted E2EE registry, sessions & push notifications.');
    loadAccountMeta();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    const { error } = await supabase
      .from('profiles')
      .update({
        display_name: displayName.trim(),
        bio: bio.trim(),
        is_private: isPrivate,
        read_receipts_enabled: readReceipts,
        online_status_visibility: onlineStatusVisibility,
        last_seen_visibility: lastSeenVisibility,
        message_privacy: messagePrivacy,
        call_privacy: callPrivacy,
        theme_preference: mode,
      })
      .eq('id', user.id);

    if (error) {
      setStatusMsg(`Update error: ${error.message}`);
    } else {
      await refreshProfile();
      setStatusMsg('Profile and privacy settings saved.');
    }
  };

  const handleExportData = async () => {
    const res = await callEdgeFunction('account-data-ops', { action: 'export' }, true);
    if (!res.ok || !res.data) {
      setStatusMsg(res.error ?? 'Export failed.');
      return;
    }
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `zunivo-data-export-${Date.now()}.json`;
    a.click();
    setStatusMsg('Complete ZUNIVO account data export downloaded.');
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== 'DELETE_MY_ZUNIVO_ACCOUNT') {
      setStatusMsg('Type DELETE_MY_ZUNIVO_ACCOUNT exactly to confirm permanent deletion.');
      return;
    }
    const res = await callEdgeFunction('account-data-ops', { action: 'delete_account', confirm: deleteConfirm }, true);
    if (!res.ok) {
      setStatusMsg(res.error ?? 'Account deletion failed.');
      return;
    }
    await signOutCurrent();
  };

  const handleLinkGoogle = async () => {
    const { error } = await supabase.auth.linkIdentity({
      provider: 'google',
      options: { redirectTo: getAuthRedirectUrl('/auth/callback') },
    });
    setStatusMsg(
      error
        ? `Google identity linking error: ${error.message}`
        : 'Redirecting to Google account linking...',
    );
  };

  const handleUnlinkGoogle = async () => {
    if (identities.length < 2) {
      setStatusMsg('Cannot unlink your only sign-in method. Add email/password first.');
      return;
    }
    const { data } = await supabase.auth.getUserIdentities();
    const googleId = data?.identities?.find((i) => i.provider === 'google');
    if (!googleId) {
      setStatusMsg('No linked Google identity found on this account.');
      return;
    }
    const { error } = await supabase.auth.unlinkIdentity(googleId);
    if (error) setStatusMsg(`Unlink failed: ${error.message}`);
    else {
      setStatusMsg('Google account unlinked cleanly.');
      loadAccountMeta();
    }
  };

  const extractRequestId = (deepLink: string | null): string | null => {
    if (!deepLink) return null;
    try {
      const url = new URL(deepLink, 'https://zunivo-lake.vercel.app');
      return url.searchParams.get('request');
    } catch {
      return null;
    }
  };

  const markAllNotificationsRead = async () => {
    if (!user?.id) return;
    await supabase.from('notifications').update({ is_read: true }).eq('recipient_id', user.id).eq('is_read', false);
    loadAccountMeta();
  };

  if (!user && tab !== 'legal') {
    return (
      <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PermissionDeniedState
          title="Sign in to manage your ZUNIVO Profile & Settings"
          description="Control privacy settings, trusted E2EE devices, active sessions, notification quiet hours, data export, and account deletion."
        />
        <BrandFooter />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="z-hscroll">
        {([
          { id: 'profile', label: 'Profile & Identity', icon: <User size={14} /> },
          { id: 'devices', label: 'Linked Devices', icon: <Laptop size={14} /> },
          { id: 'settings', label: 'Privacy, Appearance & Security', icon: <Shield size={14} /> },
          { id: 'sounds', label: 'Sounds & Ringtones', icon: <Music size={14} /> },
          { id: 'notifications', label: 'Notifications', icon: <Bell size={14} /> },
          { id: 'storage', label: 'Storage & Socials', icon: <HardDrive size={14} /> },
          { id: 'legal', label: 'Help, About & Legal', icon: <HelpCircle size={14} /> },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            className={`z-btn z-btn-sm ${tab === t.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => setTab(t.id)}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {statusMsg && (
        <div className="z-alert info">
          <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 'var(--text-xs)' }}>{statusMsg}</span>
        </div>
      )}

      {tab === 'devices' && user && (
        <LinkedDevicesPanel onStatusMessage={(msg) => setStatusMsg(msg)} />
      )}

      {tab === 'profile' && profile && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <form onSubmit={handleSaveProfile} className="z-card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            {/* Customizable Profile Cover Banner */}
            <div
              style={{
                height: 126,
                position: 'relative',
                background: profile.cover_url
                  ? `url(${profile.cover_url}) center/cover no-repeat`
                  : 'linear-gradient(135deg, rgba(59,130,246,0.32) 0%, rgba(99,102,241,0.22) 55%, rgba(15,23,42,0.88) 100%)',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <label
                className="z-btn z-btn-secondary z-btn-sm"
                style={{
                  position: 'absolute',
                  right: 12,
                  bottom: 10,
                  cursor: 'pointer',
                  fontSize: 11,
                  background: 'rgba(15,23,42,0.72)',
                  color: '#f8fafc',
                  borderColor: 'rgba(255,255,255,0.24)',
                }}
              >
                <Upload size={12} /> {uploadingCover ? 'Uploading...' : 'Change Cover'}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  disabled={uploadingCover}
                  onChange={(e) => handleCoverUpload(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <UserAvatar name={profile.display_name} src={profile.avatar_url} size={68} online />
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer', fontSize: 11 }}>
                  <Upload size={12} /> {uploadingAvatar ? 'Uploading...' : 'Avatar'}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    disabled={uploadingAvatar}
                    onChange={(e) => handleAvatarUpload(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>{profile.display_name}</h2>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  @{profile.username} • Permanent ID: <span className="font-mono">{profile.zunivo_uid}</span>
                  {profile.email ? <> • {profile.email}</> : null}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                  <span className={`z-pill ${profile.email_verified ? 'success' : 'warning'}`}>
                    Email: {profile.email_verified ? 'Verified' : 'Unverified'}
                  </span>
                  <span className={`z-pill ${profile.phone_verified ? 'success' : 'warning'}`}>
                    Phone SMS: {profile.phone_verified ? 'Verified' : 'Not Verified'}
                  </span>
                  {profile.country_code && <span className="z-pill info">Region: {profile.country_code}</span>}
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(profile.zunivo_uid);
                      setCopiedId(true);
                      setTimeout(() => setCopiedId(false), 1600);
                    }}
                  >
                    <Copy size={12} /> {copiedId ? 'Copied ID' : 'Copy ZUNIVO ID'}
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    onClick={async () => {
                      const res = await shareViaNativeSheet({
                        title: `${profile.display_name} (@${profile.username}) on ZUNIVO`,
                        text: `Connect with me on ZUNIVO! Permanent ID: ${profile.zunivo_uid}`,
                        url: `${window.location.origin}/u/${encodeURIComponent(profile.username)}`,
                      });
                      setStatusMsg(res.shared ? 'Profile link shared via native share sheet.' : 'Share canceled.');
                    }}
                  >
                    <Share2 size={12} /> Share Profile
                  </button>
                  <Link to={`/u/${encodeURIComponent(profile.username)}`} className="z-btn z-btn-ghost z-btn-sm">
                    <ExternalLink size={12} /> Public Profile
                  </Link>
                </div>
              </div>
            </div>

            <div className="z-grid-2">
              <div>
                <label className="z-label">Display Name</label>
                <input className="z-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </div>
              <div>
                <label className="z-label">Theme Preference</label>
                <select className="z-select" value={mode} onChange={(e) => setMode(e.target.value as ThemeMode)}>
                  <option value="dark">Obsidian Dark</option>
                  <option value="light">Pearl Alabaster Light</option>
                  <option value="system">Match Device System</option>
                </select>
              </div>
            </div>

            <div>
              <label className="z-label">Bio</label>
              <textarea className="z-textarea" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
            </div>

            <button type="submit" className="z-btn z-btn-primary" style={{ alignSelf: 'flex-start' }}>
              Save Profile Changes
            </button>
            </div>
          </form>

          {/* Username Management with 14-day cooldown */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
              @username &amp; Permanent ZUNIVO ID
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              Your permanent ZUNIVO ID (<span className="font-mono">{profile.zunivo_uid}</span>) never changes. You can update your <span className="font-mono">@username</span> once every 14 days.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="z-input font-mono"
                style={{ maxWidth: 260 }}
                value={desiredUsername}
                disabled={usernameCooldown.locked || claimingUsername}
                onChange={(e) => setDesiredUsername(e.target.value.replace(/^@+/, ''))}
                placeholder="new_username"
              />
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                disabled={
                  usernameCooldown.locked ||
                  claimingUsername ||
                  desiredUsername.trim().toLowerCase() === profile.username.toLowerCase() ||
                  usernameStatus.state === 'err' ||
                  usernameStatus.state === 'checking'
                }
                onClick={handleClaimNewUsername}
              >
                {claimingUsername ? 'Updating...' : 'Update @username'}
              </button>
            </div>
            {usernameCooldown.locked && (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                14-day username change cooldown active ({usernameCooldown.daysRemaining} day{usernameCooldown.daysRemaining === 1 ? '' : 's'} remaining; eligible on {usernameCooldown.nextEligibleDate}).
              </div>
            )}
            {usernameStatus.state !== 'idle' && !usernameCooldown.locked && (
              <div style={{ fontSize: 'var(--text-xs)', color: usernameStatus.state === 'ok' ? 'var(--status-success)' : usernameStatus.state === 'err' ? 'var(--status-danger)' : 'var(--text-muted)' }}>
                {usernameStatus.text}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'settings' && profile && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Appearance, Themes & Wallpapers — Polished Structured Layout */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Palette size={17} style={{ color: 'var(--brand-cobalt-bright)' }} /> Appearance, Themes &amp; Wallpapers
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                  Customize your Light/Dark theme, accent color, and global wallpapers. Per-chat wallpapers can also be customized inside each chat.
                </p>
              </div>
              <span className="z-pill info" style={{ textTransform: 'capitalize' }}>
                {mode} Theme • {appearance.accentTheme}
              </span>
            </div>

            {/* 1. Theme Mode Selector (Clearly Discoverable) */}
            <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Themes
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {([
                  { id: 'light', label: 'Light Theme', icon: <Sun size={14} /> },
                  { id: 'dark', label: 'Dark Theme', icon: <Moon size={14} /> },
                  { id: 'system', label: 'System Default', icon: <Monitor size={14} /> },
                ] as Array<{ id: ThemeMode; label: string; icon: React.ReactNode }>).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`z-btn z-btn-sm ${mode === opt.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                    style={{ flex: '1 1 120px' }}
                    onClick={async () => {
                      setMode(opt.id);
                      await supabase.from('profiles').update({ theme_preference: opt.id }).eq('id', profile.id);
                      setStatusMsg(`Switched to ${opt.label}. Synced to your ZUNIVO account.`);
                    }}
                  >
                    {opt.icon} <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Accent Color Selector */}
            <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Accent Color
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {ACCENT_THEMES.map((a) => {
                  const selected = appearance.accentTheme === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={async () => {
                        updateAppearance({ accentTheme: a.id as AccentTheme });
                        await supabase.from('profiles').update({ accent_theme: a.id }).eq('id', profile.id);
                        setStatusMsg(`Accent color updated to ${a.label}.`);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        padding: '7px 12px',
                        borderRadius: 'var(--radius-full)',
                        border: selected ? `2px solid ${a.bright}` : '1px solid var(--border-subtle)',
                        background: selected ? 'var(--bg-hover)' : 'var(--bg-surface)',
                        fontSize: 'var(--text-xs)',
                        fontWeight: 600,
                      }}
                    >
                      <span style={{ width: 12, height: 12, borderRadius: '50%', background: a.primary, display: 'inline-block' }} />
                      <span>{a.label}</span>
                      {selected && <Check size={12} style={{ color: a.bright }} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Global Wallpapers (Dashboard & All Chats) with Live Previews near top */}
            <div className="z-grid-2" style={{ gap: 12 }}>
              {([
                {
                  scope: 'dashboard' as WallpaperTargetScope,
                  title: 'Global Dashboard Background',
                  subtitle: 'Applies to Home, Friends, Settings & app shell.',
                  value: appearance.dashboardWallpaper,
                  dbField: 'dashboard_wallpaper',
                },
                {
                  scope: 'all_chats' as WallpaperTargetScope,
                  title: 'Global Chat Wallpaper',
                  subtitle: 'Default background for all chats (overridable per chat).',
                  value: appearance.chatWallpaper,
                  dbField: 'chat_wallpaper',
                },
              ]).map((card) => {
                const preset = resolveWallpaperPreset(card.value);
                const wpStyle = getWallpaperSurfaceStyle(card.value, resolved, appearance.chatWallpaperOpacity);
                return (
                  <div
                    key={card.scope}
                    className="z-card-elevated"
                    style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}
                  >
                    <div
                      style={{
                        height: 84,
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--border-strong)',
                        backgroundColor: 'var(--bg-canvas)',
                        display: 'flex',
                        alignItems: 'flex-end',
                        padding: 8,
                        ...wpStyle,
                      }}
                    >
                      <span className="z-pill info" style={{ backdropFilter: 'blur(8px)' }}>
                        <ImageIcon size={11} /> {preset?.name ?? 'Custom Uploaded Wallpaper'}
                      </span>
                    </div>
                    <div>
                      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>{card.title}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>{card.subtitle}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="z-btn z-btn-primary z-btn-sm"
                        onClick={() => setWallpaperScope(card.scope)}
                      >
                        Change Wallpaper
                      </button>
                      {card.value !== 'default' && (
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          onClick={async () => {
                            if (card.scope === 'dashboard') updateAppearance({ dashboardWallpaper: 'default' });
                            else updateAppearance({ chatWallpaper: 'default' });
                            await supabase.from('profiles').update({ [card.dbField]: 'default' }).eq('id', profile.id);
                            setStatusMsg(`Restored ${card.title} to ZUNIVO Default.`);
                          }}
                        >
                          <RotateCcw size={12} /> Restore Default
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Privacy Center</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
              Private Profile (non-friend messages go to Requests; search requires exact @username or ZUNIVO ID)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input type="checkbox" checked={readReceipts} onChange={(e) => setReadReceipts(e.target.checked)} />
              Send Read Receipts in Private Chats
            </label>
            <div className="z-grid-2">
              <div>
                <label className="z-label">Online Status Visibility</label>
                <select
                  className="z-select"
                  value={onlineStatusVisibility}
                  onChange={(e) => setOnlineStatusVisibility(e.target.value as typeof onlineStatusVisibility)}
                >
                  <option value="everyone">Everyone</option>
                  <option value="contacts">Friends Only (Contacts)</option>
                  <option value="nobody">Nobody (Hide Online Dot)</option>
                </select>
              </div>
              <div>
                <label className="z-label">Last Seen Visibility</label>
                <select
                  className="z-select"
                  value={lastSeenVisibility}
                  onChange={(e) => setLastSeenVisibility(e.target.value as typeof lastSeenVisibility)}
                >
                  <option value="everyone">Everyone</option>
                  <option value="contacts">Friends Only (Contacts)</option>
                  <option value="nobody">Nobody</option>
                </select>
              </div>
              <div>
                <label className="z-label">Who can message me</label>
                <select className="z-select" value={messagePrivacy} onChange={(e) => setMessagePrivacy(e.target.value as typeof messagePrivacy)}>
                  <option value="everyone">Everyone</option>
                  <option value="followers">Followers &amp; Friends</option>
                  <option value="contacts">Friends Only (Contacts)</option>
                </select>
              </div>
              <div>
                <label className="z-label">Who can call me (1:1 Voice &amp; Video)</label>
                <select className="z-select" value={callPrivacy} onChange={(e) => setCallPrivacy(e.target.value as typeof callPrivacy)}>
                  <option value="everyone">Everyone</option>
                  <option value="contacts">Friends Only (Contacts)</option>
                  <option value="nobody">Nobody</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <button type="submit" className="z-btn z-btn-primary z-btn-sm">Save Privacy Controls</button>
              <Link to="/blocked?tab=blocked" className="z-btn z-btn-secondary z-btn-sm">
                <ShieldOff size={13} /> Blocked Users
              </Link>
              <Link to="/blocked?tab=blacklist" className="z-btn z-btn-danger z-btn-sm">
                Blacklist Management
              </Link>
            </div>
          </form>

          <PhoneVerificationCard
            currentPhone={profile.phone_e164}
            phoneVerified={profile.phone_verified}
            defaultCountryCode={profile.country_code}
            onPhoneVerified={async () => {
              await refreshProfile();
              await loadAccountMeta();
            }}
          />

          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Laptop size={16} /> Linked Devices, Encryption Recovery &amp; Sessions ({activeSessions.length})
              </h3>
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setTab('devices')}>
                <KeyRound size={13} /> Linked Devices &amp; Encryption Recovery
              </button>
            </div>
            {identities.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {identities.map((idn) => (
                  <span key={idn.id} className="z-pill info">Linked: {idn.provider}</span>
                ))}
              </div>
            )}
            {devices.map((d) => (
              <div key={d.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong>{d.device_name}</strong> ({d.platform})
                  <div className="font-mono" style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                    Key ID: {d.e2ee_key_fingerprint?.slice(0, 23) ?? 'Registered'} • Active {new Date(d.last_active_at).toLocaleDateString()}
                  </div>
                </div>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => handleRevokeDevice(d.id)}>Revoke</button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="password"
                className="z-input"
                style={{ maxWidth: 220 }}
                placeholder="New password (8+ chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <input
                type="password"
                className="z-input"
                style={{ maxWidth: 220 }}
                placeholder="Confirm new password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleUpdatePassword}>Update Password</button>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleLinkGoogle}>Link Google Account</button>
              {identities.some((i) => i.provider === 'google') && (
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleUnlinkGoogle}>Unlink Google</button>
              )}
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={signOutCurrent}><LogOut size={14} /> Log Out This Device</button>
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={signOutAllDevices}>Log Out All Devices</button>
            </div>
          </div>

          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Data Portability &amp; Account Deletion</h3>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" style={{ alignSelf: 'flex-start' }} onClick={handleExportData}>
              <Download size={14} /> Export All My ZUNIVO Data (JSON)
            </button>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="z-input"
                style={{ maxWidth: 320 }}
                placeholder="Type DELETE_MY_ZUNIVO_ACCOUNT"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
              />
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={handleDeleteAccount}>
                <Trash2 size={14} /> Permanently Delete Account
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'notifications' && user && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <NotificationSettingsPanel onStatusMessage={(msg) => setStatusMsg(msg)} />

          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
                Recent Notifications ({notifications.length})
              </h3>
              {notifications.some((n) => !n.is_read) && (
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={markAllNotificationsRead}>
                  Mark All Read
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <EmptyState icon={<Bell size={26} />} title="No notifications yet" description="Real-time friend request, message, call, follower, comment, story, live, and community notifications appear here." />
            ) : (
              notifications.map((n) => {
                const reqId = n.category === 'friend_request' ? extractRequestId(n.deep_link) : null;
                return (
                  <div
                    key={n.id}
                    className="z-card-elevated"
                    style={{
                      fontSize: 'var(--text-xs)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 8,
                      borderLeft: n.is_read ? undefined : '3px solid var(--brand-cobalt-bright)',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <strong>{n.title}</strong> {!n.is_read && <span className="z-pill info" style={{ marginLeft: 6, fontSize: 10 }}>New</span>}
                      <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{n.body}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {reqId && !n.is_read && (
                        <>
                          <button
                            type="button"
                            className="z-btn z-btn-primary z-btn-sm"
                            onClick={async () => {
                              const { error } = await supabase.rpc('accept_friend_request', { p_request_id: reqId });
                              setStatusMsg(error ? error.message : 'Friend request accepted!');
                              loadAccountMeta();
                            }}
                          >
                            <Check size={13} /> Accept
                          </button>
                          <button
                            type="button"
                            className="z-btn z-btn-secondary z-btn-sm"
                            onClick={async () => {
                              const { error } = await supabase.rpc('reject_friend_request', { p_request_id: reqId });
                              setStatusMsg(error ? error.message : 'Friend request declined.');
                              loadAccountMeta();
                            }}
                          >
                            <X size={13} /> Reject
                          </button>
                        </>
                      )}
                      {n.deep_link && (
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          onClick={async () => {
                            if (!n.is_read) {
                              await supabase.from('notifications').update({ is_read: true }).eq('id', n.id);
                            }
                            navigate(n.deep_link!);
                          }}
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'sounds' && user && (
        <SoundStudioPanel onStatusMessage={(msg) => setStatusMsg(msg)} />
      )}

      {tab === 'storage' && user && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HardDrive size={17} style={{ color: 'var(--brand-cobalt-bright)' }} /> Storage &amp; Data Usage
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                  Real server-verified footprint across your ZUNIVO messages, media attachments, social content, and encrypted backups.
                </p>
              </div>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => {
                  try {
                    localStorage.removeItem('zunivo_frequent_emojis_v2');
                  } catch {
                    // ignore
                  }
                  void loadAccountMeta();
                  setStatusMsg('Local UI caches cleared and server storage counters refreshed.');
                }}
              >
                <RotateCcw size={13} /> Clear Local Cache
              </button>
            </div>

            <div className="z-grid-3" style={{ gap: 10 }}>
              <div className="z-card-elevated">
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Total Tracked Storage</div>
                <div className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginTop: 4 }}>
                  {formatBytes(storageSummary?.total_tracked_bytes ?? 0)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {storageSummary?.chat_media_files ?? 0} media files • {storageSummary?.backups_count ?? 0} backups
                </div>
              </div>
              <div className="z-card-elevated">
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Messaging Activity</div>
                <div className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginTop: 4 }}>
                  {storageSummary?.messages_sent ?? 0}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Chat media: {formatBytes(storageSummary?.chat_media_bytes ?? 0)}
                </div>
              </div>
              <div className="z-card-elevated">
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Social Content</div>
                <div className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginTop: 4 }}>
                  {(storageSummary?.posts_count ?? 0) + (storageSummary?.clips_count ?? 0) + (storageSummary?.stories_count ?? 0)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {storageSummary?.posts_count ?? 0} posts • {storageSummary?.clips_count ?? 0} clips • {storageSummary?.stories_count ?? 0} stories
                </div>
              </div>
            </div>
          </div>

          {/* Connected External Social Accounts (Official OAuth / Share Sheet Only) */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Share2 size={17} style={{ color: 'var(--brand-cobalt-bright)' }} /> Connected External Social Accounts
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                  ZUNIVO only uses official platform OAuth APIs or authorized native share sheets — never third-party password scraping.
                </p>
              </div>
              <Link to="/share-studio" className="z-btn z-btn-primary z-btn-sm">
                Open Share Studio
              </Link>
            </div>
            <div className="z-grid-2" style={{ gap: 8 }}>
              {[
                { name: 'Facebook', status: 'Official Share Flow Active • Graph OAuth requires Meta App Review' },
                { name: 'Instagram', status: 'Native Android Share Sheet Active • Content Publishing API requires Professional account & Meta Review' },
                { name: 'TikTok', status: 'Native Share Sheet Active • Direct Post API requires TikTok Developer Audit' },
                { name: 'YouTube / WhatsApp / Telegram', status: 'Authorized share deep-links & native OS share sheet active' },
              ].map((p) => (
                <div key={p.name} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong>{p.name}</strong>
                    <span className="z-pill info" style={{ fontSize: 10 }}>Policy-Compliant</span>
                  </div>
                  <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>{p.status}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'legal' && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BrandMark variant="vertical" size={64} showTagline />
          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <strong>Brand &amp; Creator Information</strong>
            <div>Product: ZUNIVO — Global Social Communication Super App (Version 4.1.0)</div>
            <div>Tagline: One World. Every Connection.</div>
            <div>Creator &amp; Owner: DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS</div>
            <div>Android Package ID: <span className="font-mono">com.mobeendigitalsolutions.zunivo</span></div>
          </div>

          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <HelpCircle size={14} style={{ color: 'var(--brand-cobalt-bright)' }} /> Help &amp; Support Center
            </strong>
            <div><strong>Direct Voice &amp; Video Calls:</strong> Tap the Phone or Video button inside any friend&apos;s chat, Friends Hub, or Public Profile. Calls connect automatically over DTLS-SRTP WebRTC with zero room codes.</div>
            <div><strong>Push Notifications (Android):</strong> Ensure Android notification permissions are allowed for ZUNIVO and customize categories or Quiet Hours under Notifications &amp; Sounds.</div>
            <div><strong>End-to-End Encryption:</strong> Direct chats use on-device WebCrypto ECDH P-256 + HKDF-SHA-256 + AES-256-GCM. Compare Safety Numbers from any chat header.</div>
            <div><strong>Support Contact:</strong> Mobeen Digital Solutions — github.com/Sardar980/zunivo</div>
          </div>

          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h4 style={{ color: 'var(--text-primary)', fontWeight: 700 }}>Privacy Policy Summary</h4>
            <p>
              ZUNIVO collects only data required to operate your account, encrypted messaging, social posts, and user-authorized integrations. Direct message E2EE private keys remain exclusively on your device. Private email, phone, and date-of-birth fields are never exposed in public profiles or search. You may export your complete account data or permanently delete your account at any time in Settings.
            </p>
            <h4 style={{ color: 'var(--text-primary)', fontWeight: 700 }}>Terms of Service Summary</h4>
            <p>
              Users must respect local laws, intellectual property rights, and community safety rules. Harassment, impersonation, spam, and unauthorized scraping are prohibited and subject to moderation review and audit logging.
            </p>
          </div>
        </div>
      )}

      {wallpaperScope && (
        <WallpaperPickerModal
          open
          initialScope={wallpaperScope}
          onClose={() => setWallpaperScope(null)}
          onApplied={(msg) => setStatusMsg(msg)}
        />
      )}

      <BrandFooter />
    </div>
  );
};
