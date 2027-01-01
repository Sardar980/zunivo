import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { useAuth } from '../contexts/AuthContext';
import { COUNTRIES, formatPhoneToE164 } from '../lib/countries';
import { validateHandleStrict } from '../lib/identity';
import { callEdgeFunction, supabase } from '../lib/supabase';
import {
  formatFriendlyAuthError,
  getAuthRedirectUrl,
  getCooldownRemaining,
  isDuplicateEmailSignupResult,
  isEmailNotConfirmedError,
  startCooldown,
  validateConfirmPassword,
  validateEmail,
  validatePassword,
} from '../lib/authValidation';
import {
  formatCountdownMMSS,
  formatFriendlyPhoneOtpError,
  maskPhoneE164,
  type PhoneProviderStatus,
  validateOtpCode,
} from '../lib/phoneAuth';

type AuthMode = 'login' | 'register' | 'phone_otp' | 'recover';

export const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const initialModeParam = searchParams.get('mode');
  const initialMode: AuthMode =
    initialModeParam === 'register' || initialModeParam === 'phone_otp' || initialModeParam === 'recover'
      ? initialModeParam
      : 'login';

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [countryCode, setCountryCode] = useState('PK');
  const [localPhone, setLocalPhone] = useState('');
  const [pendingPhoneE164, setPendingPhoneE164] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpExpiresLeft, setOtpExpiresLeft] = useState(0);
  const [otpAttemptsRemaining, setOtpAttemptsRemaining] = useState(5);
  const [smsProviderStatus, setSmsProviderStatus] = useState<PhoneProviderStatus | null>(null);

  const [otpCooldown, setOtpCooldown] = useState(() => getCooldownRemaining('phone_otp'));
  const [resendCooldown, setResendCooldown] = useState(() => getCooldownRemaining('resend_verify'));
  const [recoverCooldown, setRecoverCooldown] = useState(() => getCooldownRemaining('recover_email'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('');
  const [privateProfile, setPrivateProfile] = useState(false);

  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [duplicateAccountPrompt, setDuplicateAccountPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'warning' | 'danger' | 'info'; text: string } | null>(
    () =>
      searchParams.get('reset') === 'success'
        ? { type: 'success', text: 'Your password has been updated. Sign in with your new password.' }
        : null,
  );

  const selectedCountry = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];
  const passCheck = validatePassword(password);

  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    if (mode !== 'phone_otp' || smsProviderStatus) return;
    let active = true;
    callEdgeFunction<PhoneProviderStatus>('auth-phone-otp', { action: 'status' }, false).then((res) => {
      if (active && res.ok && res.data) setSmsProviderStatus(res.data);
    });
    return () => {
      active = false;
    };
  }, [mode, smsProviderStatus]);

  useEffect(() => {
    if (otpCooldown <= 0 && resendCooldown <= 0 && recoverCooldown <= 0 && otpExpiresLeft <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown(getCooldownRemaining('phone_otp'));
      setResendCooldown(getCooldownRemaining('resend_verify'));
      setRecoverCooldown(getCooldownRemaining('recover_email'));
      setOtpExpiresLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown, resendCooldown, recoverCooldown, otpExpiresLeft]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setStatusMsg(null);
    setDuplicateAccountPrompt(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setDuplicateAccountPrompt(false);

    const eCheck = validateEmail(email);
    if (!eCheck.valid) {
      setStatusMsg({ type: 'danger', text: eCheck.error ?? 'Enter a valid email address.' });
      return;
    }
    if (!password) {
      setStatusMsg({ type: 'danger', text: 'Password is required.' });
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: eCheck.normalized,
      password,
    });
    setBusy(false);

    if (error) {
      if (isEmailNotConfirmedError(error.message)) {
        setPendingVerifyEmail(eCheck.normalized);
        setStatusMsg({
          type: 'warning',
          text: formatFriendlyAuthError(error.message, 'login'),
        });
      } else {
        setStatusMsg({
          type: 'danger',
          text: formatFriendlyAuthError(error.message, 'login'),
        });
      }
    } else {
      setPendingVerifyEmail(null);
      navigate('/', { replace: true });
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setDuplicateAccountPrompt(false);
    setPendingVerifyEmail(null);

    const uCheck = validateHandleStrict(username);
    if (!uCheck.valid) {
      setStatusMsg({ type: 'danger', text: uCheck.error ?? 'Invalid username.' });
      return;
    }
    if (displayName.trim().length < 2 || displayName.trim().length > 80) {
      setStatusMsg({ type: 'danger', text: 'Display name must be between 2 and 80 characters.' });
      return;
    }
    const eCheck = validateEmail(email);
    if (!eCheck.valid) {
      setStatusMsg({ type: 'danger', text: eCheck.error ?? 'Invalid email address.' });
      return;
    }
    if (!passCheck.valid) {
      setStatusMsg({ type: 'danger', text: passCheck.error ?? 'Choose a stronger password.' });
      return;
    }
    const confirmCheck = validateConfirmPassword(password, confirmPassword);
    if (!confirmCheck.valid) {
      setStatusMsg({ type: 'danger', text: confirmCheck.error ?? 'Passwords do not match.' });
      return;
    }

    setBusy(true);

    // Check username availability & reserved handle protection safely via RPC
    const { data: availData, error: rpcErr } = await supabase.rpc('check_username_availability', {
      p_username: uCheck.normalized,
    });
    const availObj = availData as { available?: boolean; reason?: string | null } | null;
    if (!rpcErr && availObj && availObj.available === false) {
      setBusy(false);
      setStatusMsg({
        type: 'danger',
        text: availObj.reason || `Username @${uCheck.normalized} is unavailable. Choose another username.`,
      });
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email: eCheck.normalized,
      password,
      options: {
        data: {
          username: uCheck.normalized,
          display_name: displayName.trim(),
          date_of_birth: dob || null,
          country_code: countryCode,
          is_private: privateProfile,
        },
        emailRedirectTo: getAuthRedirectUrl('/auth/callback'),
      },
    });

    if (error) {
      setBusy(false);
      const lower = error.message.toLowerCase();
      if (lower.includes('already registered') || lower.includes('already been registered')) {
        setDuplicateAccountPrompt(true);
      }
      setStatusMsg({ type: 'danger', text: formatFriendlyAuthError(error.message, 'register') });
      return;
    }

    // Prevent silent duplicate confusion when Supabase returns an obfuscated empty-identities user
    if (isDuplicateEmailSignupResult(data.user)) {
      setBusy(false);
      setDuplicateAccountPrompt(true);
      setStatusMsg({
        type: 'warning',
        text: 'An account with this email address already exists. Sign in with your existing password, reset your password, or continue with Google.',
      });
      return;
    }

    if (data.user && data.session) {
      setBusy(false);
      navigate('/', { replace: true });
      return;
    }

    setBusy(false);
    setPendingVerifyEmail(eCheck.normalized);
    setResendCooldown(startCooldown('resend_verify', 60));
    setStatusMsg({
      type: 'success',
      text: `Account created for ${eCheck.normalized}! Open the verification email sent to your inbox to activate your account before signing in.`,
    });
  };

  const handleResendVerification = async (targetEmail?: string) => {
    const raw = targetEmail ?? pendingVerifyEmail ?? email;
    const eCheck = validateEmail(raw);
    if (!eCheck.valid) {
      setStatusMsg({ type: 'danger', text: 'Enter your email address first to resend the verification email.' });
      return;
    }
    const rem = getCooldownRemaining('resend_verify');
    if (rem > 0) {
      setResendCooldown(rem);
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: eCheck.normalized,
      options: { emailRedirectTo: getAuthRedirectUrl('/auth/callback') },
    });
    setBusy(false);

    if (error) {
      setStatusMsg({ type: 'danger', text: formatFriendlyAuthError(error.message, 'resend') });
    } else {
      setPendingVerifyEmail(eCheck.normalized);
      setResendCooldown(startCooldown('resend_verify', 60));
      setStatusMsg({
        type: 'success',
        text: `Verification email resent to ${eCheck.normalized}. Check your inbox and spam folder.`,
      });
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const eCheck = validateEmail(email);
    if (!eCheck.valid) {
      setStatusMsg({ type: 'danger', text: eCheck.error ?? 'Enter a valid email address.' });
      return;
    }
    const rem = getCooldownRemaining('recover_email');
    if (rem > 0) {
      setRecoverCooldown(rem);
      setStatusMsg({ type: 'warning', text: `Please wait ${rem}s before requesting another password reset email.` });
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(eCheck.normalized, {
      redirectTo: getAuthRedirectUrl('/auth/reset-password'),
    });
    setBusy(false);

    if (error) {
      setStatusMsg({ type: 'danger', text: formatFriendlyAuthError(error.message, 'recover') });
    } else {
      setRecoverCooldown(startCooldown('recover_email', 60));
      setStatusMsg({
        type: 'success',
        text: `If an account exists for ${eCheck.normalized}, a password reset link has been sent. Open the link from your inbox to set a new password.`,
      });
    }
  };

  const requestPhoneOtp = async (targetE164?: string) => {
    setStatusMsg(null);
    let e164 = targetE164 ?? '';
    if (!e164) {
      const formatted = formatPhoneToE164(selectedCountry, localPhone);
      if (!formatted.valid) {
        setStatusMsg({ type: 'danger', text: formatted.error ?? 'Invalid phone number.' });
        return;
      }
      e164 = formatted.e164;
    }

    const rem = getCooldownRemaining('phone_otp');
    if (rem > 0) {
      setOtpCooldown(rem);
      setStatusMsg({ type: 'warning', text: `Please wait ${rem}s before requesting another SMS code.` });
      return;
    }

    setBusy(true);
    const res = await callEdgeFunction<{
      configured?: boolean;
      cooldownSec?: number;
      retryAfterSec?: number;
      expiresInSec?: number;
      maxAttempts?: number;
      error?: string;
      message?: string;
    }>('auth-phone-otp', { action: 'send', phone: e164, countryCode, purpose: 'auth' }, false);
    setBusy(false);

    if (!res.ok) {
      if (res.data?.retryAfterSec) {
        setOtpCooldown(startCooldown('phone_otp', res.data.retryAfterSec));
      }
      setStatusMsg({
        type: res.status === 503 ? 'warning' : 'danger',
        text: formatFriendlyPhoneOtpError(res.data?.error, res.error),
      });
      return;
    }

    setPendingPhoneE164(e164);
    setOtpSent(true);
    setOtpCode('');
    setOtpAttemptsRemaining(res.data?.maxAttempts ?? 5);
    setOtpExpiresLeft(res.data?.expiresInSec ?? 300);
    setOtpCooldown(startCooldown('phone_otp', res.data?.cooldownSec ?? 60));
    setStatusMsg({
      type: 'success',
      text: `6-digit SMS code sent to ${maskPhoneE164(e164)}. Valid for 5 minutes.`,
    });
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestPhoneOtp();
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const phone = pendingPhoneE164 ?? formatPhoneToE164(selectedCountry, localPhone).e164;
    const codeCheck = validateOtpCode(otpCode);
    if (!codeCheck.valid) {
      setStatusMsg({ type: 'danger', text: codeCheck.error ?? 'Enter a valid 6-digit SMS code.' });
      return;
    }

    setBusy(true);
    const res = await callEdgeFunction<{
      verified?: boolean;
      sessionReady?: boolean;
      tokenHash?: string;
      tokenType?: 'magiclink';
      attemptsRemaining?: number;
      error?: string;
      message?: string;
    }>('auth-phone-otp', { action: 'verify', phone, code: codeCheck.normalized, purpose: 'auth' }, false);

    if (!res.ok || !res.data?.verified) {
      setBusy(false);
      if (typeof res.data?.attemptsRemaining === 'number') {
        setOtpAttemptsRemaining(res.data.attemptsRemaining);
      }
      setStatusMsg({
        type: 'danger',
        text: formatFriendlyPhoneOtpError(res.data?.error, res.error),
      });
      return;
    }

    // Complete real Supabase session handoff for returning phone-linked accounts
    if (res.data.sessionReady && res.data.tokenHash) {
      const { error: sessErr } = await supabase.auth.verifyOtp({
        token_hash: res.data.tokenHash,
        type: res.data.tokenType ?? 'magiclink',
      });
      setBusy(false);
      if (sessErr) {
        setStatusMsg({ type: 'danger', text: `Phone verified, but session sign-in failed: ${sessErr.message}` });
        return;
      }
      navigate('/', { replace: true });
      return;
    }

    setBusy(false);
    setStatusMsg({
      type: 'success',
      text: res.data.message || 'Phone number verified via SMS provider.',
    });
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setStatusMsg(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: getAuthRedirectUrl('/auth/callback'),
        queryParams: { access_type: 'offline', prompt: 'select_account' },
      },
    });
    setBusy(false);
    if (error) {
      setStatusMsg({
        type: 'warning',
        text: `Google OAuth sign-in error: ${error.message}`,
      });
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
              onClick={() => switchMode('login')}
              className={`z-btn z-btn-sm ${mode === 'login' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <LogIn size={14} /> Log In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`z-btn z-btn-sm ${mode === 'register' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <UserPlus size={14} /> Register
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'phone_otp'}
              onClick={() => switchMode('phone_otp')}
              className={`z-btn z-btn-sm ${mode === 'phone_otp' ? 'z-btn-primary' : 'z-btn-ghost'}`}
            >
              <Smartphone size={14} /> Phone OTP
            </button>
          </div>

          {statusMsg && (
            <div className={`z-alert ${statusMsg.type}`} style={{ marginBottom: 14 }} role="status">
              {statusMsg.type === 'success' ? (
                <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
              ) : (
                <AlertCircle size={17} style={{ flexShrink: 0 }} />
              )}
              <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>{statusMsg.text}</div>
            </div>
          )}

          {/* Contextual Existing-Account Actions */}
          {duplicateAccountPrompt && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => switchMode('login')}>
                <LogIn size={13} /> Go to Log In
              </button>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => switchMode('recover')}>
                <KeyRound size={13} /> Reset Password
              </button>
            </div>
          )}

          {/* Contextual Resend Verification Card when pending verification */}
          {pendingVerifyEmail && (
            <div
              className="z-card-elevated"
              style={{
                marginBottom: 14,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 'var(--text-xs)',
              }}
            >
              <div style={{ fontWeight: 600 }}>
                Waiting for email verification: <span className="font-mono">{pendingVerifyEmail}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  disabled={busy || resendCooldown > 0}
                  onClick={() => handleResendVerification(pendingVerifyEmail)}
                >
                  <RefreshCw size={13} />
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Verification Email'}
                </button>
                {mode !== 'login' && (
                  <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => switchMode('login')}>
                    Verified? Sign In
                  </button>
                )}
              </div>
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
                  autoComplete="email"
                  required
                  className="z-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="z-label" htmlFor="login-pass">Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-pass"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    className="z-input"
                    style={{ paddingRight: 40 }}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    style={{
                      position: 'absolute',
                      right: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      padding: 4,
                    }}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <button type="submit" className="z-btn z-btn-primary" disabled={busy} style={{ width: '100%' }}>
                <Lock size={16} /> {busy ? 'Signing in...' : 'Sign In to ZUNIVO'}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => switchMode('recover')}>
                  <KeyRound size={13} /> Forgot password?
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-ghost z-btn-sm"
                  disabled={!email.trim() || resendCooldown > 0 || busy}
                  onClick={() => handleResendVerification(email)}
                >
                  <Mail size={13} /> {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : 'Resend verify email'}
                </button>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => switchMode('phone_otp')}>
                  <Phone size={13} /> Phone OTP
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
                    autoComplete="username"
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
                    autoComplete="name"
                    required
                    className="z-input"
                    placeholder="Sardar Mobeen"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="z-label" htmlFor="reg-email">Email Address (Verified via SMTP)</label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  className="z-input"
                  placeholder="name@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="z-grid-2" style={{ gap: 10 }}>
                <div>
                  <label className="z-label" htmlFor="reg-pass">Password (8+ chars, letters &amp; numbers)</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="reg-pass"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      className="z-input"
                      style={{ paddingRight: 36 }}
                      placeholder="Create a strong password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      style={{
                        position: 'absolute',
                        right: 8,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        padding: 4,
                      }}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="z-label" htmlFor="reg-confirm-pass">Confirm Password</label>
                  <input
                    id="reg-confirm-pass"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    className="z-input"
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </div>
              {password.length > 0 && (
                <div style={{ fontSize: 'var(--text-xs)', color: passCheck.valid ? 'var(--status-success)' : 'var(--text-muted)' }}>
                  Password strength: <strong>{passCheck.label}</strong> • 8+ chars ({passCheck.checks.minLength ? 'OK' : 'Missing'}), Letter ({passCheck.checks.hasLetter ? 'OK' : 'Missing'}), Number ({passCheck.checks.hasNumber ? 'OK' : 'Missing'})
                </div>
              )}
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                  Phone Number Verification (SMS OTP)
                </h2>
                {smsProviderStatus && (
                  <span className={`z-pill ${smsProviderStatus.configured ? 'success' : 'warning'}`}>
                    {smsProviderStatus.configured ? 'SMS Gateway Ready' : 'SMS Setup Required'}
                  </span>
                )}
              </div>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                Phone verification is kept distinct from email verification. ZUNIVO only accepts confirmed SMS provider delivery (5-minute expiry, max 5 attempts, 60-second resend cooldown) and never fabricates OTP codes. SMS runs through the Pakistan carrier SIM gateway (+92 primary); international SMS depends on carrier routing and is not guaranteed globally.
              </p>

              {smsProviderStatus && !smsProviderStatus.configured && (
                <div className="z-alert warning" role="status">
                  <AlertCircle size={16} style={{ flexShrink: 0 }} />
                  <div style={{ fontSize: 'var(--text-xs)' }}>
                    No SMS gateway is connected yet. Connect a free Android SMS Gateway (TextBee / CapCom6 / Traccar) or approved SMS provider to send real OTP codes. Email + Password and Google Sign-In are live right now.
                  </div>
                </div>
              )}

              {!otpSent ? (
                <>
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
                  <button type="submit" className="z-btn z-btn-primary" disabled={busy || otpCooldown > 0} style={{ width: '100%' }}>
                    <Phone size={16} />
                    {busy ? 'Contacting SMS Provider...' : otpCooldown > 0 ? `Resend in ${otpCooldown}s` : 'Send Verification Code'}
                  </button>
                </>
              ) : (
                <>
                  <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <span>
                      Code sent to <strong className="font-mono">{maskPhoneE164(pendingPhoneE164 ?? localPhone)}</strong>
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: otpExpiresLeft > 0 ? 'var(--text-secondary)' : 'var(--status-danger)' }}>
                      <Clock size={12} /> {otpExpiresLeft > 0 ? `Expires in ${formatCountdownMMSS(otpExpiresLeft)}` : 'Expired — resend code'}
                    </span>
                  </div>
                  <div>
                    <label className="z-label" htmlFor="otp-code">
                      6-Digit SMS Code ({otpAttemptsRemaining} attempt{otpAttemptsRemaining === 1 ? '' : 's'} remaining)
                    </label>
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      className="z-input font-mono"
                      placeholder="123456"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    />
                  </div>
                  <button
                    type="submit"
                    className="z-btn z-btn-primary"
                    disabled={busy || otpExpiresLeft === 0 || otpAttemptsRemaining === 0}
                    style={{ width: '100%' }}
                  >
                    <ShieldCheck size={16} /> {busy ? 'Verifying Code...' : 'Verify SMS Code'}
                  </button>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      disabled={busy || otpCooldown > 0}
                      onClick={() => requestPhoneOtp(pendingPhoneE164 ?? undefined)}
                    >
                      <RefreshCw size={13} /> {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : 'Resend OTP'}
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-ghost z-btn-sm"
                      onClick={() => {
                        setOtpSent(false);
                        setPendingPhoneE164(null);
                        setOtpCode('');
                        setOtpExpiresLeft(0);
                        setStatusMsg(null);
                      }}
                    >
                      Change phone number
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          {/* Account Recovery / Forgot Password */}
          {mode === 'recover' && (
            <form onSubmit={handleRecover} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                Forgot Password &amp; Recovery
              </h2>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                Enter the email address linked to your ZUNIVO account. We will send a secure one-time link to set a new password.
              </p>
              <div>
                <label className="z-label" htmlFor="rec-email">Account Email</label>
                <input
                  id="rec-email"
                  type="email"
                  autoComplete="email"
                  required
                  className="z-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <button type="submit" className="z-btn z-btn-primary" disabled={busy || recoverCooldown > 0} style={{ width: '100%' }}>
                <Mail size={16} />
                {busy ? 'Sending Reset Email...' : recoverCooldown > 0 ? `Resend in ${recoverCooldown}s` : 'Send Password Reset Link'}
              </button>
              <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => switchMode('login')}>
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
