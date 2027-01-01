import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  Laptop,
  Lock,
  LogOut,
  Shield,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../contexts/ThemeContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { EmptyState, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { NotificationItem } from '../types/database';

export const ProfileSettingsPage: React.FC<{ initialTab?: 'profile' | 'settings' | 'notifications' }> = ({
  initialTab = 'profile',
}) => {
  const { user, profile, refreshProfile, signOutCurrent, signOutAllDevices } = useAuth();
  const { mode, setMode } = useTheme();
  const [tab, setTab] = useState<'profile' | 'settings' | 'notifications' | 'legal'>(initialTab);

  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [isPrivate, setIsPrivate] = useState(profile?.is_private ?? false);
  const [readReceipts, setReadReceipts] = useState(profile?.read_receipts_enabled ?? true);
  const [messagePrivacy, setMessagePrivacy] = useState(profile?.message_privacy ?? 'everyone');
  const [callPrivacy, setCallPrivacy] = useState(profile?.call_privacy ?? 'everyone');

  const [devices, setDevices] = useState<Array<{ id: string; device_name: string; platform: string; e2ee_key_fingerprint: string | null; last_active_at: string }>>([]);
  const [identities, setIdentities] = useState<Array<{ id: string; provider: string; identity_data?: Record<string, unknown> }>>([]);
  const [newPassword, setNewPassword] = useState('');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [quietHours, setQuietHours] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.display_name);
      setBio(profile.bio ?? '');
      setIsPrivate(profile.is_private);
      setReadReceipts(profile.read_receipts_enabled);
      setMessagePrivacy(profile.message_privacy);
      setCallPrivacy(profile.call_privacy);
    }
  }, [profile]);

  const loadAccountMeta = useCallback(async () => {
    if (!user?.id) return;
    const [{ data: devData }, { data: notifData }, { data: prefData }, idRes] = await Promise.all([
      supabase.from('user_devices').select('id,device_name,platform,e2ee_key_fingerprint,last_active_at').eq('user_id', user.id).is('revoked_at', null),
      supabase.from('notifications').select('*').eq('recipient_id', user.id).order('created_at', { ascending: false }).limit(40),
      supabase.from('notification_preferences').select('quiet_hours_enabled').eq('user_id', user.id).maybeSingle(),
      supabase.auth.getUserIdentities(),
    ]);
    setDevices((devData ?? []) as Array<{ id: string; device_name: string; platform: string; e2ee_key_fingerprint: string | null; last_active_at: string }>);
    setNotifications((notifData ?? []) as NotificationItem[]);
    if (prefData) setQuietHours(Boolean(prefData.quiet_hours_enabled));
    setIdentities((idRes.data?.identities ?? []) as Array<{ id: string; provider: string; identity_data?: Record<string, unknown> }>);
  }, [user?.id]);

  useEffect(() => {
    loadAccountMeta();
  }, [loadAccountMeta]);

  const handleUpdatePassword = async () => {
    if (newPassword.length < 8) {
      setStatusMsg('New password must be at least 8 characters.');
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) setStatusMsg(`Password update failed: ${error.message}`);
    else {
      setNewPassword('');
      setStatusMsg('Password updated successfully.');
    }
  };

  const handleRevokeDevice = async (devId: string) => {
    if (!user?.id) return;
    await supabase.from('user_devices').update({ revoked_at: new Date().toISOString() }).eq('id', devId).eq('user_id', user.id);
    setStatusMsg('Device revoked from trusted E2EE registry.');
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
        message_privacy: messagePrivacy,
        call_privacy: callPrivacy,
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
    const { error } = await supabase.auth.linkIdentity({ provider: 'google' });
    setStatusMsg(
      error
        ? `Google identity linking requires Google OAuth enabled in Supabase Auth (${error.message}).`
        : 'Redirecting to Google account linking...',
    );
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
          { id: 'settings', label: 'Privacy, Devices & Security', icon: <Shield size={14} /> },
          { id: 'notifications', label: 'Notifications', icon: <Bell size={14} /> },
          { id: 'legal', label: 'About, Privacy Policy & Terms', icon: <Lock size={14} /> },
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

      {tab === 'profile' && profile && (
        <form onSubmit={handleSaveProfile} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <UserAvatar name={profile.display_name} src={profile.avatar_url} size={64} online />
            <div style={{ minWidth: 0 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>{profile.display_name}</h2>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                @{profile.username} • ID: <span className="font-mono">{profile.zunivo_uid}</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                <span className={`z-pill ${profile.email_verified ? 'success' : 'warning'}`}>
                  Email: {profile.email_verified ? 'Verified' : 'Unverified'}
                </span>
                <span className={`z-pill ${profile.phone_verified ? 'success' : 'warning'}`}>
                  Phone SMS: {profile.phone_verified ? 'Verified' : 'Not Verified'}
                </span>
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
        </form>
      )}

      {tab === 'settings' && profile && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <form onSubmit={handleSaveProfile} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Privacy Center</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
              Private Profile (approve followers manually)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input type="checkbox" checked={readReceipts} onChange={(e) => setReadReceipts(e.target.checked)} />
              Send Read Receipts in Private Chats
            </label>
            <div className="z-grid-2">
              <div>
                <label className="z-label">Who can message me</label>
                <select className="z-select" value={messagePrivacy} onChange={(e) => setMessagePrivacy(e.target.value as typeof messagePrivacy)}>
                  <option value="everyone">Everyone</option>
                  <option value="followers">Followers</option>
                  <option value="contacts">Contacts</option>
                </select>
              </div>
              <div>
                <label className="z-label">Who can call me</label>
                <select className="z-select" value={callPrivacy} onChange={(e) => setCallPrivacy(e.target.value as typeof callPrivacy)}>
                  <option value="everyone">Everyone</option>
                  <option value="contacts">Contacts</option>
                  <option value="nobody">Nobody</option>
                </select>
              </div>
            </div>
            <button type="submit" className="z-btn z-btn-primary z-btn-sm" style={{ alignSelf: 'flex-start' }}>Save Privacy Controls</button>
          </form>

          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Laptop size={16} /> Trusted Devices, Linked Accounts &amp; Active Sessions
            </h3>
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
                style={{ maxWidth: 260 }}
                placeholder="New password (min 8 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleUpdatePassword}>Update Password</button>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleLinkGoogle}>Link Google Account</button>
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
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Notification Center &amp; Preferences</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
              <input
                type="checkbox"
                checked={quietHours}
                onChange={async (e) => {
                  const val = e.target.checked;
                  setQuietHours(val);
                  await supabase.from('notification_preferences').upsert({ user_id: user.id, quiet_hours_enabled: val });
                }}
              />
              Quiet Hours (22:00 – 07:00)
            </label>
          </div>
          {notifications.length === 0 ? (
            <EmptyState icon={<Bell size={26} />} title="No notifications yet" description="Real-time message, call, follower, comment, story, live, and community notifications appear here." />
          ) : (
            notifications.map((n) => (
              <div key={n.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                <strong>{n.title}</strong>
                <div style={{ color: 'var(--text-secondary)' }}>{n.body}</div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'legal' && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BrandMark variant="vertical" size={64} showTagline />
          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <strong>Brand &amp; Creator Information</strong>
            <div>Product: ZUNIVO — Global Social Communication Super App (Version 1.1.0)</div>
            <div>Tagline: One World. Every Connection.</div>
            <div>Creator &amp; Owner: DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS</div>
            <div>Android Package ID: <span className="font-mono">com.mobeendigitalsolutions.zunivo</span></div>
          </div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h4 style={{ color: 'var(--text-primary)', fontWeight: 700 }}>Privacy Policy Summary</h4>
            <p>
              ZUNIVO collects only data required to operate your account, encrypted messaging, social posts, and user-authorized integrations. Direct message E2EE private keys remain exclusively on your device. You may export your complete account data or permanently delete your account at any time in Settings.
            </p>
            <h4 style={{ color: 'var(--text-primary)', fontWeight: 700 }}>Terms of Service Summary</h4>
            <p>
              Users must respect local laws, intellectual property rights, and community safety rules. Harassment, impersonation, spam, and unauthorized scraping are prohibited and subject to moderation review and audit logging.
            </p>
          </div>
        </div>
      )}

      <BrandFooter />
    </div>
  );
};
