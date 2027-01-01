import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { BrandFooter, BrandMark } from '../components/BrandMark';
import { supabase } from '../lib/supabase';
import {
  formatFriendlyAuthError,
  validateConfirmPassword,
  validatePassword,
} from '../lib/authValidation';

type RecoveryState = 'verifying' | 'ready' | 'updated' | 'invalid';

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();

  const [state, setState] = useState<RecoveryState>('verifying');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);

  const passCheck = validatePassword(password);

  useEffect(() => {
    let active = true;

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session?.user) {
        setAccountEmail(session.user.email ?? null);
        setState((prev) => (prev === 'updated' ? 'updated' : 'ready'));
        setErrorMsg(null);
      }
    });

    const initializeRecoverySession = async () => {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));

        const urlErr =
          searchParams.get('error_description') ||
          hashParams.get('error_description') ||
          searchParams.get('error') ||
          hashParams.get('error');

        if (urlErr) {
          if (active) {
            setState('invalid');
            setErrorMsg(formatFriendlyAuthError(urlErr, 'reset'));
          }
          return;
        }

        const code = searchParams.get('code');
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            if (active) {
              setState('invalid');
              setErrorMsg(formatFriendlyAuthError(error.message, 'reset'));
            }
            return;
          }
          if (data.session?.user && active) {
            setAccountEmail(data.session.user.email ?? null);
            setState('ready');
            // Clean sensitive query code from address bar
            window.history.replaceState({}, document.title, '/auth/reset-password');
            return;
          }
        }

        const tokenHash = searchParams.get('token_hash');
        const tokenType = searchParams.get('type');
        if (tokenHash && tokenType === 'recovery') {
          const { data, error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          });
          if (error) {
            if (active) {
              setState('invalid');
              setErrorMsg(formatFriendlyAuthError(error.message, 'reset'));
            }
            return;
          }
          if (data.session?.user && active) {
            setAccountEmail(data.session.user.email ?? null);
            setState('ready');
            window.history.replaceState({}, document.title, '/auth/reset-password');
            return;
          }
        }

        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');
        if (accessToken && refreshToken) {
          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) {
            if (active) {
              setState('invalid');
              setErrorMsg(formatFriendlyAuthError(error.message, 'reset'));
            }
            return;
          }
          if (data.session?.user && active) {
            setAccountEmail(data.session.user.email ?? null);
            setState('ready');
            window.history.replaceState({}, document.title, '/auth/reset-password');
            return;
          }
        }

        // Fallback: check if Supabase SDK already restored recovery session via detectSessionInUrl
        const { data: existing } = await supabase.auth.getSession();
        if (existing.session?.user && active) {
          setAccountEmail(existing.session.user.email ?? null);
          setState('ready');
        } else if (active) {
          setState('invalid');
          setErrorMsg('No valid password recovery session was found. Open the reset link from your email or request a new password reset link.');
        }
      } catch (err) {
        if (active) {
          setState('invalid');
          setErrorMsg(err instanceof Error ? err.message : 'Unable to verify password recovery link.');
        }
      }
    };

    initializeRecoverySession();

    return () => {
      active = false;
      authSub.subscription.unsubscribe();
    };
  }, []);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!passCheck.valid) {
      setErrorMsg(passCheck.error ?? 'Choose a stronger password.');
      return;
    }
    const confirmCheck = validateConfirmPassword(password, confirmPassword);
    if (!confirmCheck.valid) {
      setErrorMsg(confirmCheck.error ?? 'Passwords do not match.');
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setBusy(false);
      setErrorMsg(formatFriendlyAuthError(error.message, 'reset'));
      return;
    }

    // Revoke other active sessions for safety after a password reset, then sign out locally so user signs in cleanly with new password
    try {
      await supabase.auth.signOut({ scope: 'others' });
    } catch {
      // ignore if single session
    }
    await supabase.auth.signOut({ scope: 'local' });

    setBusy(false);
    setPassword('');
    setConfirmPassword('');
    setState('updated');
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
          <BrandMark variant="vertical" size={64} showTagline />
        </div>

        <div className="z-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <KeyRound size={20} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
            <div>
              <h1 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 800 }}>
                Reset Your Password
              </h1>
              {accountEmail && (
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  Account: {accountEmail}
                </p>
              )}
            </div>
          </div>

          {state === 'verifying' && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
              Verifying your secure password recovery link...
            </p>
          )}

          {errorMsg && (
            <div className="z-alert danger" role="alert">
              <AlertCircle size={17} style={{ flexShrink: 0 }} />
              <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>{errorMsg}</div>
            </div>
          )}

          {state === 'ready' && (
            <form onSubmit={handleUpdatePassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label className="z-label" htmlFor="reset-new-password">New Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="reset-new-password"
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="z-input"
                    style={{ paddingRight: 40 }}
                    placeholder="At least 8 characters with letters & numbers"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPass((v) => !v)}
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
                    {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {password.length > 0 && (
                  <div style={{ marginTop: 6, fontSize: 'var(--text-xs)', color: passCheck.valid ? 'var(--status-success)' : 'var(--text-muted)' }}>
                    Strength: <strong>{passCheck.label}</strong> • 8+ chars ({passCheck.checks.minLength ? 'OK' : 'Missing'}), Letter ({passCheck.checks.hasLetter ? 'OK' : 'Missing'}), Number ({passCheck.checks.hasNumber ? 'OK' : 'Missing'})
                  </div>
                )}
              </div>

              <div>
                <label className="z-label" htmlFor="reset-confirm-password">Confirm New Password</label>
                <input
                  id="reset-confirm-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="z-input"
                  placeholder="Re-enter your new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>

              <button type="submit" className="z-btn z-btn-primary" disabled={busy} style={{ width: '100%' }}>
                <ShieldCheck size={16} /> {busy ? 'Updating Password...' : 'Save New Password'}
              </button>
            </form>
          )}

          {state === 'updated' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="z-alert success" role="status">
                <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
                <div style={{ fontSize: 'var(--text-xs)' }}>
                  Your ZUNIVO password has been updated and other active sessions were signed out for security. Sign in with your new password.
                </div>
              </div>
              <button
                type="button"
                className="z-btn z-btn-primary"
                style={{ width: '100%' }}
                onClick={() => navigate('/auth?mode=login&reset=success', { replace: true })}
              >
                <Lock size={15} /> Sign In with New Password
              </button>
            </div>
          )}

          {state === 'invalid' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                onClick={() => navigate('/auth?mode=recover', { replace: true })}
              >
                Request New Reset Link
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => navigate('/auth', { replace: true })}
              >
                Back to Sign In
              </button>
            </div>
          )}
        </div>

        <BrandFooter />
      </div>
    </div>
  );
};
