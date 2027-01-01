import { isNativeAndroid } from './nativeBridge';

export interface EmailValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export interface PasswordValidationResult {
  valid: boolean;
  score: number;
  label: 'Weak' | 'Fair' | 'Strong';
  checks: {
    minLength: boolean;
    hasLetter: boolean;
    hasNumber: boolean;
    hasUpperOrSymbol: boolean;
  };
  error?: string;
}

export function validateEmail(rawEmail: string): EmailValidationResult {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, error: 'Email address is required.' };
  }
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    return { valid: false, normalized, error: 'Enter a valid email address (for example, you@example.com).' };
  }
  return { valid: true, normalized };
}

export function validatePassword(password: string): PasswordValidationResult {
  const checks = {
    minLength: password.length >= 8,
    hasLetter: /[a-zA-Z]/.test(password),
    hasNumber: /\d/.test(password),
    hasUpperOrSymbol: /[A-Z]/.test(password) || /[^a-zA-Z0-9]/.test(password),
  };

  const score = Object.values(checks).filter(Boolean).length;
  const label: 'Weak' | 'Fair' | 'Strong' = score >= 4 && password.length >= 10 ? 'Strong' : score >= 3 ? 'Fair' : 'Weak';

  if (password.length > 128) {
    return { valid: false, score, label, checks, error: 'Password must be 128 characters or fewer.' };
  }
  if (!checks.minLength) {
    return { valid: false, score, label, checks, error: 'Password must be at least 8 characters long.' };
  }
  if (!checks.hasLetter || !checks.hasNumber) {
    return { valid: false, score, label, checks, error: 'Password must include at least one letter and one number.' };
  }

  return { valid: true, score, label, checks };
}

export function validateConfirmPassword(password: string, confirmPassword: string): { valid: boolean; error?: string } {
  if (!confirmPassword) {
    return { valid: false, error: 'Please confirm your password.' };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: 'Passwords do not match.' };
  }
  return { valid: true };
}

/**
 * Detect Supabase Auth obfuscated duplicate-signup response when email confirmation is enabled:
 * Supabase returns a user object with an empty `identities` array and no error to prevent account enumeration.
 */
export function isDuplicateEmailSignupResult(user: { identities?: unknown[] | null } | null | undefined): boolean {
  return Boolean(user && Array.isArray(user.identities) && user.identities.length === 0);
}

/**
 * Build secure redirect URLs for both web origins and Capacitor Android custom scheme (`zunivo://`).
 */
export function getAuthRedirectUrl(path: '/auth/callback' | '/auth/reset-password' = '/auth/callback'): string {
  const isCapAndroid =
    isNativeAndroid() ||
    (typeof window !== 'undefined' && window.location.hostname === 'localhost' && !window.location.port);

  if (isCapAndroid) {
    return `zunivo:/${path}`;
  }
  if (typeof window !== 'undefined' && window.location.origin) {
    return `${window.location.origin}${path}`;
  }
  return `https://zunivo-lake.vercel.app${path}`;
}

export function isRateLimitError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('for security purposes, you can only request this after')
  );
}

export function isEmailNotConfirmedError(message: string): boolean {
  return message.toLowerCase().includes('email not confirmed');
}

export function formatFriendlyAuthError(rawMessage: string, context: 'login' | 'register' | 'resend' | 'recover' | 'reset'): string {
  const lower = rawMessage.toLowerCase();

  if (isEmailNotConfirmedError(rawMessage)) {
    return 'Your email address is not verified yet. Open the verification link sent to your inbox, or click "Resend Verification Email" below.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email address or password. Double-check your credentials or use "Forgot password?" to reset access.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email address already exists. Sign in with your password, reset your password, or continue with Google.';
  }
  if (isRateLimitError(rawMessage)) {
    if (context === 'register' || context === 'resend' || context === 'recover') {
      return 'Email sending limit reached on the auth mail server. Please wait before trying again, or configure a custom SMTP provider (such as Resend or Brevo) in Supabase Auth Settings.';
    }
    return 'Too many attempts. Please wait a moment before trying again.';
  }
  if (lower.includes('same_password') || lower.includes('new password should be different')) {
    return 'Please choose a new password that is different from your current password.';
  }
  if (lower.includes('expired') || lower.includes('invalid token') || lower.includes('otp_expired')) {
    return 'This email link has expired or was already used. Request a fresh link to continue.';
  }
  return rawMessage;
}

const COOLDOWN_PREFIX = 'zunivo.auth.cooldown.';

export function getCooldownRemaining(key: string): number {
  try {
    const raw = localStorage.getItem(`${COOLDOWN_PREFIX}${key}`);
    if (!raw) return 0;
    const until = Number(raw);
    if (!Number.isFinite(until)) return 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

export function startCooldown(key: string, seconds: number): number {
  try {
    const until = Date.now() + seconds * 1000;
    localStorage.setItem(`${COOLDOWN_PREFIX}${key}`, String(until));
  } catch {
    // ignore storage errors in restricted contexts
  }
  return seconds;
}
