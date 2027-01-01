import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatFriendlyAuthError } from '../lib/authValidation';
import { BrandMark } from '../components/BrandMark';

export const AuthCallbackPage: React.FC = () => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const [message, setMessage] = useState('Completing secure authentication...');

  useEffect(() => {
    let active = true;
    const finishAuth = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const flowType = params.get('type') || hashParams.get('type');

        // Route password recovery callbacks cleanly to the dedicated ResetPasswordPage
        if (flowType === 'recovery') {
          navigate(`/auth/reset-password${window.location.search}${window.location.hash}`, { replace: true });
          return;
        }

        const errDesc =
          params.get('error_description') ||
          hashParams.get('error_description') ||
          params.get('error') ||
          hashParams.get('error');
        if (errDesc) {
          if (active) {
            setStatus('error');
            setMessage(formatFriendlyAuthError(errDesc, 'login'));
          }
          return;
        }

        const code = params.get('code');
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            if (active) {
              setStatus('error');
              setMessage(formatFriendlyAuthError(error.message, 'login'));
            }
            return;
          }
        } else {
          const tokenHash = params.get('token_hash');
          if (tokenHash && (flowType === 'signup' || flowType === 'email' || flowType === 'email_change')) {
            const { error } = await supabase.auth.verifyOtp({
              token_hash: tokenHash,
              type: flowType,
            });
            if (error) {
              if (active) {
                setStatus('error');
                setMessage(formatFriendlyAuthError(error.message, 'login'));
              }
              return;
            }
          }
        }

        const { data } = await supabase.auth.getSession();
        if (data.session) {
          const isEmailVerify = flowType === 'signup' || flowType === 'email' || flowType === 'email_change';
          if (active) {
            setStatus('ok');
            setMessage(
              isEmailVerify
                ? 'Email verified successfully! Entering ZUNIVO...'
                : 'Authenticated! Redirecting to ZUNIVO...',
            );
          }
          setTimeout(() => navigate('/', { replace: true }), 450);
        } else if (active) {
          setStatus('error');
          setMessage('No active session was returned. If you just verified your email, sign in to continue.');
        }
      } catch (err) {
        if (active) {
          setStatus('error');
          setMessage(err instanceof Error ? err.message : 'Authentication callback failed.');
        }
      }
    };

    finishAuth();
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="z-card" style={{ maxWidth: 420, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
        <BrandMark variant="vertical" size={56} />
        {status === 'ok' ? <CheckCircle2 size={28} style={{ color: 'var(--status-success)' }} /> : status === 'error' ? <AlertCircle size={28} style={{ color: 'var(--status-danger)' }} /> : null}
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{message}</p>
        {status === 'error' && (
          <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => navigate('/auth', { replace: true })}>
            Return to Sign In
          </button>
        )}
      </div>
    </div>
  );
};
