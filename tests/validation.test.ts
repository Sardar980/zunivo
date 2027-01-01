import { describe, expect, it } from 'vitest';
import { COUNTRIES, formatPhoneToE164, validateUsername } from '../src/lib/countries';
import {
  formatFriendlyAuthError,
  isDuplicateEmailSignupResult,
  validateConfirmPassword,
  validateEmail,
  validatePassword,
} from '../src/lib/authValidation';
import {
  formatCountdownMMSS,
  formatFriendlyPhoneOtpError,
  maskPhoneE164,
  validateOtpCode,
} from '../src/lib/phoneAuth';

describe('ZUNIVO International Phone E.164 & Username Validation', () => {
  it('validates Pakistan (+92) phone numbers and strips leading zeros', () => {
    const pk = COUNTRIES.find((c) => c.code === 'PK')!;
    const res = formatPhoneToE164(pk, '0300 123-4567');
    expect(res.valid).toBe(true);
    expect(res.e164).toBe('+923001234567');
  });

  it('rejects too-short international numbers', () => {
    const us = COUNTRIES.find((c) => c.code === 'US')!;
    const res = formatPhoneToE164(us, '12345');
    expect(res.valid).toBe(false);
    expect(res.error).toContain('United States');
  });

  it('enforces lowercase alphanumeric underscore usernames', () => {
    expect(validateUsername('Sardar_Mobeen')).toEqual({ valid: true, normalized: 'sardar_mobeen' });
    expect(validateUsername('ab').valid).toBe(false);
    expect(validateUsername('bad name!').valid).toBe(false);
  });
});

describe('ZUNIVO Email Authentication Validation & Safeguards', () => {
  it('normalizes and validates email addresses', () => {
    expect(validateEmail('  Sardar.Mobeen@Example.COM ')).toEqual({
      valid: true,
      normalized: 'sardar.mobeen@example.com',
    });
    expect(validateEmail('not-an-email').valid).toBe(false);
    expect(validateEmail('').valid).toBe(false);
  });

  it('enforces password strength (8+ chars, letter and number) and confirmation', () => {
    expect(validatePassword('short1').valid).toBe(false);
    expect(validatePassword('onlyletters').valid).toBe(false);
    expect(validatePassword('12345678').valid).toBe(false);
    const strong = validatePassword('Zunivo2027!');
    expect(strong.valid).toBe(true);
    expect(strong.label).toBe('Strong');

    expect(validateConfirmPassword('Zunivo2027!', 'Zunivo2027!').valid).toBe(true);
    expect(validateConfirmPassword('Zunivo2027!', 'Mismatch123').valid).toBe(false);
  });

  it('detects Supabase obfuscated duplicate-email signup responses', () => {
    expect(isDuplicateEmailSignupResult({ identities: [] })).toBe(true);
    expect(isDuplicateEmailSignupResult({ identities: [{ id: 'abc' }] })).toBe(false);
    expect(isDuplicateEmailSignupResult(null)).toBe(false);
  });

  it('maps auth error strings to clear user-facing messages', () => {
    expect(formatFriendlyAuthError('Email not confirmed', 'login')).toContain('Resend Verification Email');
    expect(formatFriendlyAuthError('email rate limit exceeded', 'recover')).toContain('SMTP');
    expect(formatFriendlyAuthError('Invalid login credentials', 'login')).toContain('Incorrect email');
  });
});

describe('ZUNIVO Phone SMS OTP Validation & Formatting Helpers', () => {
  it('validates strict 6-digit numeric OTP codes', () => {
    expect(validateOtpCode('123456')).toEqual({ valid: true, normalized: '123456' });
    expect(validateOtpCode(' 12-34-56 ')).toEqual({ valid: true, normalized: '123456' });
    expect(validateOtpCode('12345').valid).toBe(false);
    expect(validateOtpCode('abcdef').valid).toBe(false);
  });

  it('masks E.164 phone numbers and formats MM:SS expiry countdowns', () => {
    expect(maskPhoneE164('+923001234567')).toBe('+92300••••567');
    expect(formatCountdownMMSS(300)).toBe('5:00');
    expect(formatCountdownMMSS(65)).toBe('1:05');
    expect(formatCountdownMMSS(0)).toBe('0:00');
  });

  it('maps Phone OTP error codes to clear user-facing messages', () => {
    expect(formatFriendlyPhoneOtpError('SMS_PROVIDER_NOT_CONFIGURED')).toContain('Android SMS Gateway');
    expect(formatFriendlyPhoneOtpError('OTP_MAX_ATTEMPTS')).toContain('Maximum 5');
    expect(formatFriendlyPhoneOtpError('PHONE_ALREADY_LINKED')).toContain('already linked');
  });
});
