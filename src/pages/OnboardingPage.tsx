import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Copy, ShieldCheck, Upload } from 'lucide-react';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { UserAvatar } from '../components/StatusViews';
import { useAuth } from '../contexts/AuthContext';
import { validateHandleStrict } from '../lib/identity';
import { supabase } from '../lib/supabase';

export const OnboardingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user, profile, refreshProfile } = useAuth();

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [availState, setAvailState] = useState<{
    status: 'idle' | 'checking' | 'available' | 'unavailable';
    message: string;
  }>({ status: 'idle', message: '' });

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!user) {
      navigate('/auth', { replace: true });
      return;
    }
    if (profile?.username_confirmed) {
      navigate('/', { replace: true });
    }
  }, [user, profile?.username_confirmed, navigate]);

  useEffect(() => {
    if (profile) {
      setDisplayName((prev) => prev || (profile.display_name.startsWith('zunivo_') ? '' : profile.display_name));
      setBio((prev) => prev || profile.bio || '');
      setAvatarUrl(profile.avatar_url);
    }
  }, [profile]);

  // Debounced live username availability check
  useEffect(() => {
    const raw = username.trim();
    if (!raw) {
      setAvailState({ status: 'idle', message: '' });
      return;
    }
    const local = validateHandleStrict(raw);
    if (!local.valid) {
      setAvailState({ status: 'unavailable', message: local.error ?? 'Invalid username.' });
      return;
    }

    let cancelled = false;
    setAvailState({ status: 'checking', message: `Checking @${local.normalized}...` });
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc('check_username_availability', {
        p_username: local.normalized,
      });
      if (cancelled) return;
      if (error || !data) {
        setAvailState({ status: 'unavailable', message: error?.message ?? 'Could not verify availability.' });
        return;
      }
      const res = data as { available?: boolean; normalized?: string; reason?: string | null };
      if (res.available) {
        setAvailState({ status: 'available', message: `@${res.normalized} is available!` });
      } else {
        setAvailState({ status: 'unavailable', message: res.reason || `@${local.normalized} is unavailable.` });
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username]);

  const handleAvatarUpload = async (file: File | null) => {
    if (!file || !user?.id) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Avatar must be an image file (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Avatar file must be 5 MB or smaller.');
      return;
    }
    setErrorMsg(null);
    setUploadingAvatar(true);
    const ext = (file.name.split('.').pop() || 'png').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'png';
    const path = `${user.id}/avatar_${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (upErr) {
      setUploadingAvatar(false);
      setErrorMsg(`Avatar upload failed: ${upErr.message}`);
      return;
    }
    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
    if (pub?.publicUrl) {
      await supabase.from('profiles').update({ avatar_url: pub.publicUrl }).eq('id', user.id);
      setAvatarUrl(pub.publicUrl);
    }
    setUploadingAvatar(false);
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const local = validateHandleStrict(username);
    if (!local.valid) {
      setErrorMsg(local.error ?? 'Choose a valid username.');
      return;
    }
    if (displayName.trim().length < 2 || displayName.trim().length > 80) {
      setErrorMsg('Display name must be between 2 and 80 characters.');
      return;
    }

    setBusy(true);
    const { error } = await supabase.rpc('claim_username', {
      p_username: local.normalized,
      p_display_name: displayName.trim(),
      p_bio: bio.trim(),
    });
    if (error) {
      setBusy(false);
      setErrorMsg(error.message);
      return;
    }

    await refreshProfile();
    setBusy(false);
    navigate('/', { replace: true });
  };

  if (!user || !profile) return null;

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '20px 14px',
        background: 'var(--bg-canvas)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 480 }}>
        <div style={{ marginBottom: 20 }}>
          <BrandMark variant="vertical" size={62} showTagline />
        </div>

        <form onSubmit={handleClaim} className="z-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <h1 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>
              Claim Your ZUNIVO Identity
            </h1>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 4 }}>
              Choose your unique <span className="font-mono">@username</span> so friends can find and connect with you. Your existing account data is preserved and phone verification is optional.
            </p>
          </div>

          <div
            className="z-card-elevated"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}
          >
            <div>
              <div style={{ color: 'var(--text-muted)' }}>Permanent ZUNIVO ID (Immutable)</div>
              <strong className="font-mono" style={{ fontSize: 'var(--text-sm)' }}>{profile.zunivo_uid}</strong>
            </div>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(profile.zunivo_uid);
                setCopiedId(true);
                setTimeout(() => setCopiedId(false), 1800);
              }}
            >
              <Copy size={13} /> {copiedId ? 'Copied' : 'Copy ID'}
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <UserAvatar name={displayName || profile.display_name} src={avatarUrl} size={56} online />
            <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> {uploadingAvatar ? 'Uploading...' : 'Upload Avatar (Optional)'}
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                disabled={uploadingAvatar}
                onChange={(e) => handleAvatarUpload(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          {errorMsg && (
            <div className="z-alert danger" role="alert">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 'var(--text-xs)' }}>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="z-label" htmlFor="onboard-username">Choose Unique @username</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="z-input font-mono" style={{ width: 38, textAlign: 'center', flexShrink: 0, fontWeight: 700 }}>@</span>
              <input
                id="onboard-username"
                type="text"
                required
                minLength={3}
                maxLength={30}
                autoComplete="username"
                className="z-input font-mono"
                placeholder="your_handle"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/^@+/, ''))}
              />
            </div>
            {availState.status !== 'idle' && (
              <div
                style={{
                  marginTop: 6,
                  fontSize: 'var(--text-xs)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  color:
                    availState.status === 'available'
                      ? 'var(--status-success)'
                      : availState.status === 'unavailable'
                        ? 'var(--status-danger)'
                        : 'var(--text-muted)',
                }}
              >
                {availState.status === 'available' ? <CheckCircle2 size={13} /> : availState.status === 'unavailable' ? <AlertCircle size={13} /> : null}
                <span>{availState.message}</span>
              </div>
            )}
          </div>

          <div>
            <label className="z-label" htmlFor="onboard-display">Display Name</label>
            <input
              id="onboard-display"
              type="text"
              required
              minLength={2}
              maxLength={80}
              className="z-input"
              placeholder="Your public display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div>
            <label className="z-label" htmlFor="onboard-bio">Short Bio (Optional)</label>
            <textarea
              id="onboard-bio"
              rows={2}
              maxLength={500}
              className="z-textarea"
              placeholder="Tell friends a little about yourself..."
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="z-btn z-btn-primary"
            disabled={busy || availState.status === 'checking' || availState.status === 'unavailable'}
            style={{ width: '100%' }}
          >
            <ShieldCheck size={16} /> {busy ? 'Claiming Username...' : 'Complete Setup & Enter ZUNIVO'}
          </button>
        </form>

        <BrandFooter />
      </div>
    </div>
  );
};
