export interface OtpCodeValidation {
  valid: boolean;
  normalized: string;
  error?: string;
}

export interface PhoneProviderStatus {
  configured: boolean;
  activeProvider: string | null;
  version?: string;
  routingNote?: string;
  policy?: {
    expirySec: number;
    cooldownSec: number;
    maxAttempts: number;
    maxSendsPerPhoneHour?: number;
    maxSendsPerIpHour?: number;
  };
  providers?: Array<{
    id: string;
    name: string;
    configured: boolean;
    freeOption: boolean;
    creditCardRequired: boolean;
  }>;
}

export function validateOtpCode(rawCode: string): OtpCodeValidation {
  const normalized = rawCode.replace(/\D/g, '').trim();
  if (!/^\d{6}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Enter the exact 6-digit numeric verification code sent via SMS.',
    };
  }
  return { valid: true, normalized };
}

export function maskPhoneE164(e164: string): string {
  const cleaned = e164.replace(/\s+/g, '');
  if (cleaned.length < 7) return cleaned;
  const prefix = cleaned.slice(0, Math.min(6, cleaned.length - 3));
  const suffix = cleaned.slice(-3);
  return `${prefix}••••${suffix}`;
}

export function formatCountdownMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFriendlyPhoneOtpError(errorCode?: string | null, fallbackMessage?: string | null): string {
  switch (errorCode) {
    case 'SMS_PROVIDER_NOT_CONFIGURED':
      return 'SMS OTP delivery is not configured yet. Connect a free Android SMS Gateway (TextBee / CapCom6 / Traccar) or approved SMS provider before sending codes. You can use Email + Password or Google Sign-In right now.';
    case 'COOLDOWN_ACTIVE':
      return fallbackMessage || 'Please wait 60 seconds before requesting another SMS code.';
    case 'RATE_LIMITED':
      return 'Too many SMS requests from this number or network. Please wait a few minutes before trying again.';
    case 'OTP_EXPIRED_OR_NOT_FOUND':
    case 'OTP_EXPIRED_OR_LOCKED':
      return 'Your 5-minute verification code has expired or was already used. Request a fresh SMS code.';
    case 'OTP_MAX_ATTEMPTS':
      return 'Maximum 5 verification attempts reached for this code. Request a new SMS code to try again.';
    case 'OTP_ALREADY_USED':
      return 'This verification code has already been used. Request a fresh SMS code if needed.';
    case 'PHONE_ALREADY_LINKED':
      return 'This phone number is already linked to another ZUNIVO account.';
    case 'SMS_GATEWAY_DEVICE_OFFLINE':
      return 'ZUNIVO SMS Gateway phone is offline or its SIM could not send SMS. Confirm the gateway device has internet and SIM signal, then retry.';
    case 'SMS_GATEWAY_UNREACHABLE':
      return 'Could not reach the configured Android SMS Gateway. Confirm your gateway phone is online and retry.';
    case 'SMS_PROVIDER_TIMEOUT':
      return 'SMS gateway timed out. Confirm your ZUNIVO SMS Gateway phone has internet/SIM signal and try again.';
    case 'SMS_PROVIDER_AUTH_FAILED':
      return 'SMS gateway authentication failed on the server. Please contact support or verify server SMS credentials.';
    case 'SMS_PROVIDER_RATE_LIMITED':
      return 'SMS provider sending limit reached. Please wait before requesting another verification code.';
    default:
      return fallbackMessage || 'Phone verification failed. Please check the number and try again.';
  }
}
