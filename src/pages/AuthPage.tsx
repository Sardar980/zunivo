import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Smartphone,
  UserPlus,
  LogIn,
} from 'lucide-react';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { useAuth } from '../contexts/AuthContext';
import { COUNTRIES, formatPhoneToE164, validateUsername } from '../lib/countries';
import { callEdgeFunction, supabase } from '../lib/supabase';

type AuthMode = 'login' | 'register' | 'phone_otp' | 'recover';

export const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [countryCode, setCountryCode] = useState('PK');
  const [localPhone, setLocalPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('');
  const [privateProfile, setPrivateProfile] = useState(false);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'warning' | 'danger' | 'info'; text: string } | null>(null);

  const selectedCountry = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setStatusMsg({ type: 'danger', text: error.message });
    } else {
      navigate('/', { replace: true });
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const uCheck = validateUsername(username);
    if (!uCheck.valid) {
      setStatusMsg({ type: 'danger', text: uCheck.error ?? 'Invalid username.' });
      return;
    }
    if (displayName.trim().length < 2) {
      setStatusMsg({ type: 'danger', text: 'Display name must be at least 2 characters.' });
      return;
    }
    if (password.length < 8) {
      setStatusMsg({ type: 'danger', text: 'Password must be at least 8 characters.' });
      return;
    }

    setBusy(true);
    const { data: existing } = await supabase
      .from('profiles')
      .select('id')
      .eq('username', uCheck.normalized)
      .maybeSingle();

    if (existing) {
      setBusy(false);
      setStatusMsg({ type: 'danger', text: `Username @${uCheck.normalized} is already taken.` });
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          username: uCheck.normalized,
          display_name: displayName.trim(),
        },
        emailRedirectTo: `${window.location.origin}/`,
      },
    });

    if (error) {
      setBusy(false);
      setStatusMsg({ type: 'danger', text: error.message });
      return;
    }

    if (data.user && data.session) {
      await supabase
        .from('profiles')
        .update({
          date_of_birth: dob || null,
          country_code: countryCode,
          is_private: privateProfile,
        })
        .eq('id', data.user.id);
      setBusy(false);
      navigate('/', { replace: true });
      return;
    }

    setBusy(false);
    setStatusMsg({
      type: 'success',
      text: 'Account created! Please check your email inbox to verify your email address before signing in.',
    });
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const formatted = formatPhoneToE164(selectedCountry, localPhone);
    if (!formatted.valid) {
      setStatusMsg({ type: 'danger', text: formatted.error ?? 'Invalid phone number.' });
      return;
    }
    setBusy(true);
    const res = await callEdgeFunction<{ configured?: boolean; cooldownSec?: number; message?: string; alternativeAuth?: string }>(
      'auth-phone-otp',
      { action: 'send', phone: formatted.e164 },
      false,
    );
    setBusy(false);

    if (!res.ok) {
      if (res.status === 503) {
        setStatusMsg({
          type: 'warning',
          text: `${res.error} Use "Sign In" or "Create Account" with Email + Password (live on Supabase Auth) until Twilio Verify SMS credentials are added to Edge Function secrets.`,
        });
      } else {
        setStatusMsg({ type: 'danger', text: res.error ?? 'Failed to request SMS OTP.' });
      }
      return;
    }

    setOtpSent(true);
    setCooldown(res.data?.cooldownSec ?? 60);
    setStatusMsg({ type: 'success', text: `Verification code sent via SMS to ${formatted.e164}.` });
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const formatted = formatPhoneToE164(selectedCountry, localPhone);
    setBusy(true);
    const res = await callEdgeFunction<{ verified?: boolean; message?: string }>(
      'auth-phone-otp',
      { action: 'verify', phone: formatted.e164, code: otpCode.trim() },
      false,
    );
    setBusy(false);
    if (!res.ok || !res.data?.verified) {
      setStatusMsg({ type: 'danger', text: res.error ?? 'Invalid or expired verification code.' });
      return;
    }
    setStatusMsg({ type: 'success', text: 'Phone number verified via SMS provider.' });
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setStatusMsg(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/` },
    });
    setBusy(false);
    if (error) {
      setStatusMsg({
        type: 'warning',
        text: `Google OAuth requires Google Client ID/Secret to be enabled in Supabase Auth → Providers → Google (${error.message}).`,
      });
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/settings`,
    });
    setBusy(false);
    if (error) {
      setStatusMsg({ type: 'danger', text: error.message });
    } else {
      setStatusMsg({ type: 'success', text: 'Password recovery email sent if an account matches that address.' });
    }
  };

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
      <div style={{ width: '100%', maxWidth: 460 }}>
        <div style={{ marginBottom: 22 }}>
          <BrandMark variant="vertical" size={68} showTagline />
        </div>

        <div className="z-card" style={{ padding: 20 }}>
          {/* Mode Switcher */}
          <div
            role="tablist"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 6,
              padding: 4,
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-input)',
              marginBottom: 18,
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => { setMode('login'); setStatusMsg(null); }}
              className={`z-btn z-btn-sm ${mode === 'login' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <LogIn size={14} /> Log In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => { setMode('register'); setStatusMsg(null); }}
              className={`z-btn z-btn-sm ${mode === 'register' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <UserPlus size={14} /> Register
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'phone_otp'}
              onClick={() => { setMode('phone_otp'); setStatusMsg(null); }}
              className={`z-btn z-btn-sm ${mode === 'phone_otp' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <Smartphone size={14} /> Phone OTP
            </button>
          </div>

          {statusMsg && (
            <div className={`z-alert ${statusMsg.type}`} style={{ marginBottom: 14 }} role="status">
              {statusMsg.type === 'success' ? <CheckCircle2 size={17} style={{ flexShrink: 0 }} /> : <AlertCircle size={17} style={{ flexShrink: 0 }} />}
              <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>{statusMsg.text}</div>
            </div>
          )}

          {/* Returning User Login */}
          {mode === 'login' && (
            <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                Log in to existing account
              </h2>
              <div>
                <label className="z-label" htmlFor="login-email">Email Address</label>
                <input
                  id="login-email"
                  type="email"
                  required
                  className="z-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="z-label" htmlFor="login-pass">Password</label>
                <input
                  id="login-pass"
                  type="password"
                  required
                  className="z-input"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button type="submit" className="z-btn z-btn-primary" disabled={busy} style={{ width: '100%' }}>
                <Lock size={16} /> {busy ? 'Signing in...' : 'Sign In to ZUNIVO'}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setMode('recover')}>
                  <KeyRound size={13} /> Forgot password?
                </button>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setMode('phone_otp')}>
                  <Phone size={13} /> Use Phone OTP
                </button>
              </div>
            </form>
          )}

          {/* New Account Creation */}
          {mode === 'register' && (
            <form onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                Create your ZUNIVO identity
              </h2>
              <div className="z-grid-2" style={{ gap: 10 }}>
                <div>
                  <label className="z-label" htmlFor="reg-username">Unique Username</label>
                  <input
                    id="reg-username"
                    type="text"
                    required
                    className="z-input"
                    placeholder="sardar_mobeen"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
                <div>
                  <label className="z-label" htmlFor="reg-display">Display Name</label>
                  <input
                    id="reg-display"
                    type="text"
                    required
                    className="z-input"
                    placeholder="Sardar Mobeen"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="z-label" htmlFor="reg-email">Email Address (Verified via Supabase Auth)</label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  className="z-input"
                  placeholder="name@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="z-label" htmlFor="reg-pass">Password (min 8 chars)</label>
                <input
                  id="reg-pass"
                  type="password"
                  required
                  minLength={8}
                  className="z-input"
                  placeholder="Create a strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="z-grid-2" style={{ gap: 10 }}>
                <div>
                  <label className="z-label" htmlFor="reg-country">Country</label>
                  <select id="reg-country" className="z-select" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.dial})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="z-label" htmlFor="reg-dob">Date of Birth (Optional)</label>
                  <input id="reg-dob" type="date" className="z-input" value={dob} onChange={(e) => setDob(e.target.value)} />
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={privateProfile} onChange={(e) => setPrivateProfile(e.target.checked)} />
                Start with a private profile (approve followers manually)
              </label>
              <button type="submit" className="z-btn z-btn-primary" disabled={busy} style={{ width: '100%' }}>
                <ShieldCheck size={16} /> {busy ? 'Creating Account...' : 'Create ZUNIVO Account'}
              </button>
            </form>
          )}

          {/* Phone SMS OTP Flow */}
          {mode === 'phone_otp' && (
            <form onSubmit={otpSent ? handleVerifyOtp : handleSendOtp} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                Phone Number Verification (SMS OTP)
              </h2>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                Phone verification is kept distinct from email verification. ZUNIVO only accepts confirmed SMS provider delivery and never fabricates OTP codes.
              </p>
              <div>
                <label className="z-label" htmlFor="otp-country">Country / Region</label>
                <select id="otp-country" className="z-select" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                  {COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.dial})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="z-label" htmlFor="otp-phone">Phone Number</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div
                    className="z-input font-mono"
                    style={{ width: 74, flexShrink: 0, textAlign: 'center', fontWeight: 600 }}
                  >
                    {selectedCountry.dial}
                  </div>
                  <input
                    id="otp-phone"
                    type="tel"
                    required
                    className="z-input font-mono"
                    placeholder={selectedCountry.placeholder}
                    value={localPhone}
                    onChange={(e) => setLocalPhone(e.target.value)}
                  />
                </div>
              </div>
              {otpSent && (
                <div>
                  <label className="z-label" htmlFor="otp-code">6-Digit SMS Code</label>
                  <input
                    id="otp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    required
                    className="z-input font-mono"
                    placeholder="Enter SMS code"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                  />
                </div>
              )}
              <button type="submit" className="z-btn z-btn-primary" disabled={busy || (!otpSent && cooldown > 0)} style={{ width: '100%' }}>
                <Phone size={16} />
                {busy ? 'Contacting SMS Provider...' : otpSent ? 'Verify SMS Code' : cooldown > 0 ? `Resend in ${cooldown}s` : 'Send Verification Code'}
              </button>
            </form>
          )}

          {/* Account Recovery */}
          {mode === 'recover' && (
            <form onSubmit={handleRecover} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                Account Recovery
              </h2>
              <div>
                <label className="z-label" htmlFor="rec-email">Account Email</label>
                <input
                  id="rec-email"
                  type="email"
                  required
                  className="z-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <button type="submit" className="z-btn z-btn-primary" disabled={busy} style={{ width: '100%' }}>
                <Mail size={16} /> {busy ? 'Sending...' : 'Send Recovery Link'}
              </button>
              <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setMode('login')}>
                Back to Sign In
              </button>
            </form>
          )}

          {/* Google OAuth Divider */}
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button type="button" className="z-btn z-btn-secondary" onClick={handleGoogleSignIn} disabled={busy} style={{ width: '100%' }}>
              Continue with Google Account
            </button>
            <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => navigate('/')}>
              Explore public feed first
            </button>
          </div>
        </div>

        <BrandFooter />
      </div>
    </div>
  );
};
