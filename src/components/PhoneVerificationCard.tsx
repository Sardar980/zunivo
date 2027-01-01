import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Phone, RefreshCw, ShieldCheck } from 'lucide-react';
import { COUNTRIES, formatPhoneToE164 } from '../lib/countries';
import { callEdgeFunction } from '../lib/supabase';
import { getCooldownRemaining, startCooldown } from '../lib/authValidation';
import {
  formatCountdownMMSS,
  formatFriendlyPhoneOtpError,
  maskPhoneE164,
  type PhoneProviderStatus,
  validateOtpCode,
} from '../lib/phoneAuth';

interface PhoneVerificationCardProps {
  currentPhone: string | null;
  phoneVerified: boolean;
  defaultCountryCode?: string | null;
  onPhoneVerified: () => Promise<void>;
}

const SETTINGS_COOLDOWN_KEY = 'settings_phone_otp';

export const PhoneVerificationCard: React.FC<PhoneVerificationCardProps> = ({
  currentPhone,
  phoneVerified,
  defaultCountryCode,
  onPhoneVerified,
}) => {
  const [countryCode, setCountryCode] = useState(
    COUNTRIES.some((c) => c.code === defaultCountryCode) ? (defaultCountryCode as string) : 'PK',
  );
  const [localPhone, setLocalPhone] = useState('');
  const [pendingE164, setPendingE164] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(() => getCooldownRemaining(SETTINGS_COOLDOWN_KEY));
  const [expiresLeft, setExpiresLeft] = useState(0);
  const [attemptsRemaining, setAttemptsRemaining] = useState(5);
  const [providerStatus, setProviderStatus] = useState<PhoneProviderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(!currentPhone || !phoneVerified);
  const [msg, setMsg] = useState<{ type: 'success' | 'warning' | 'danger' | 'info'; text: string } | null>(null);

  const selectedCountry = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  useEffect(() => {
    let active = true;
    callEdgeFunction<PhoneProviderStatus>('auth-phone-otp', { action: 'status' }, false).then((res) => {
      if (active && res.ok && res.data) setProviderStatus(res.data);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (cooldown <= 0 && expiresLeft <= 0) return;
    const t = setInterval(() => {
      setCooldown(getCooldownRemaining(SETTINGS_COOLDOWN_KEY));
      setExpiresLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldown, expiresLeft]);

  const sendOtp = async (targetE164?: string) => {
    setMsg(null);
    let e164 = targetE164 ?? '';
    if (!e164) {
      const formatted = formatPhoneToE164(selectedCountry, localPhone);
      if (!formatted.valid) {
        setMsg({ type: 'danger', text: formatted.error ?? 'Enter a valid phone number.' });
        return;
      }
      e164 = formatted.e164;
    }

    if (currentPhone && phoneVerified && e164 === currentPhone) {
      setMsg({ type: 'info', text: 'This phone number is already verified on your account.' });
      return;
    }

    const rem = getCooldownRemaining(SETTINGS_COOLDOWN_KEY);
    if (rem > 0) {
      setCooldown(rem);
      setMsg({ type: 'warning', text: `Wait ${rem}s before requesting another SMS verification code.` });
      return;
    }

    setBusy(true);
    const purpose = currentPhone ? 'change_phone' : 'verify_phone';
    const res = await callEdgeFunction<{
      error?: string;
      message?: string;
      cooldownSec?: number;
      retryAfterSec?: number;
      expiresInSec?: number;
      maxAttempts?: number;
    }>('auth-phone-otp', { action: 'send', phone: e164, countryCode, purpose }, true);
    setBusy(false);

    if (!res.ok) {
      if (res.data?.retryAfterSec) {
        setCooldown(startCooldown(SETTINGS_COOLDOWN_KEY, res.data.retryAfterSec));
      }
      setMsg({
        type: res.status === 503 ? 'warning' : 'danger',
        text: formatFriendlyPhoneOtpError(res.data?.error, res.error),
      });
      return;
    }

    setPendingE164(e164);
    setOtpCode('');
    setAttemptsRemaining(res.data?.maxAttempts ?? 5);
    setExpiresLeft(res.data?.expiresInSec ?? 300);
    setCooldown(startCooldown(SETTINGS_COOLDOWN_KEY, res.data?.cooldownSec ?? 60));
    setMsg({
      type: 'success',
      text: `6-digit verification code sent via SMS to ${maskPhoneE164(e164)}. Valid for 5 minutes.`,
    });
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingE164) return;
    setMsg(null);

    const codeCheck = validateOtpCode(otpCode);
    if (!codeCheck.valid) {
      setMsg({ type: 'danger', text: codeCheck.error ?? 'Enter a valid 6-digit SMS code.' });
      return;
    }

    setBusy(true);
    const purpose = currentPhone ? 'change_phone' : 'verify_phone';
    const res = await callEdgeFunction<{
      verified?: boolean;
      profileUpdated?: boolean;
      error?: string;
      message?: string;
      attemptsRemaining?: number;
    }>('auth-phone-otp', { action: 'verify', phone: pendingE164, code: codeCheck.normalized, purpose }, true);
    setBusy(false);

    if (!res.ok || !res.data?.verified) {
      if (typeof res.data?.attemptsRemaining === 'number') {
        setAttemptsRemaining(res.data.attemptsRemaining);
      }
      setMsg({
        type: 'danger',
        text: formatFriendlyPhoneOtpError(res.data?.error, res.error),
      });
      return;
    }

    setPendingE164(null);
    setOtpCode('');
    setLocalPhone('');
    setExpiresLeft(0);
    setEditing(false);
    await onPhoneVerified();
    setMsg({
      type: 'success',
      text: res.data.message || 'Phone number verified and linked to your ZUNIVO account.',
    });
  };

  return (
    <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Phone size={16} /> Phone Number &amp; SMS Verification
        </h3>
        <span className={`z-pill ${phoneVerified ? 'success' : 'warning'}`}>
          {phoneVerified ? 'Verified via SMS' : currentPhone ? 'Unverified' : 'Not Linked'}
        </span>
      </div>

      {currentPhone && (
        <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            Current Phone: <strong className="font-mono">{currentPhone}</strong>
          </div>
          {!editing && (
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => {
                setEditing(true);
                setPendingE164(null);
                setMsg(null);
              }}
            >
              Change Phone Number
            </button>
          )}
        </div>
      )}

      {providerStatus && !providerStatus.configured && (
        <div className="z-alert warning" role="status">
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <div style={{ fontSize: 'var(--text-xs)' }}>
            SMS OTP provider is not connected yet. Changing or verifying a phone number requires a live Android SMS Gateway (TextBee / CapCom6 / Traccar) or approved SMS provider. ZUNIVO never fabricates OTP codes.
          </div>
        </div>
      )}

      {msg && (
        <div className={`z-alert ${msg.type}`} role="status">
          {msg.type === 'success' ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <AlertCircle size={16} style={{ flexShrink: 0 }} />}
          <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>{msg.text}</div>
        </div>
      )}

      {editing && !pendingE164 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendOtp();
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            {currentPhone
              ? 'Changing your phone number requires re-verification via a real 6-digit SMS OTP code (5-minute expiry, max 5 attempts).'
              : 'Add and verify your phone number with Pakistan (+92) or international dialing codes. Phone verification is separate from email verification. Delivery via Pakistan carrier SIM gateway is primary for +92; international SMS depends on carrier routing.'}
          </p>
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label" htmlFor="settings-phone-country">Country / Region</label>
              <select
                id="settings-phone-country"
                className="z-select"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.dial})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="z-label" htmlFor="settings-phone-input">New Phone Number</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <div className="z-input font-mono" style={{ width: 68, flexShrink: 0, textAlign: 'center', fontWeight: 600 }}>
                  {selectedCountry.dial}
                </div>
                <input
                  id="settings-phone-input"
                  type="tel"
                  required
                  className="z-input font-mono"
                  placeholder={selectedCountry.placeholder}
                  value={localPhone}
                  onChange={(e) => setLocalPhone(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={busy || cooldown > 0}>
              <Phone size={14} />
              {busy ? 'Sending SMS...' : cooldown > 0 ? `Resend in ${cooldown}s` : currentPhone ? 'Send Re-Verification SMS' : 'Send Verification SMS'}
            </button>
            {currentPhone && (
              <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {pendingE164 && (
        <form onSubmit={handleVerify} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <span>
              Code sent to <strong className="font-mono">{maskPhoneE164(pendingE164)}</strong>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: expiresLeft > 0 ? 'var(--text-secondary)' : 'var(--status-danger)' }}>
              <Clock size={12} /> {expiresLeft > 0 ? `Expires in ${formatCountdownMMSS(expiresLeft)}` : 'Expired — resend code'}
            </span>
          </div>
          <div>
            <label className="z-label" htmlFor="settings-phone-otp">
              6-Digit SMS Code ({attemptsRemaining} attempt{attemptsRemaining === 1 ? '' : 's'} remaining)
            </label>
            <input
              id="settings-phone-otp"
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
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={busy || expiresLeft === 0 || attemptsRemaining === 0}>
              <ShieldCheck size={14} /> {busy ? 'Verifying...' : 'Verify & Save Phone'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              disabled={busy || cooldown > 0}
              onClick={() => sendOtp(pendingE164)}
            >
              <RefreshCw size={13} /> {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-ghost z-btn-sm"
              onClick={() => {
                setPendingE164(null);
                setOtpCode('');
                setExpiresLeft(0);
              }}
            >
              Change Number
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
