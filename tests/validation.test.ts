import { describe, expect, it } from 'vitest';
import { COUNTRIES, formatPhoneToE164, validateUsername } from '../src/lib/countries';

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
