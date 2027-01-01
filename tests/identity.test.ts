import { describe, expect, it } from 'vitest';
import {
  getUsernameCooldownInfo,
  parseSearchIdentifier,
  RESERVED_USERNAMES,
  validateHandleStrict,
} from '../src/lib/identity';

describe('ZUNIVO Global User Identity & Handle Rules', () => {
  it('validates and normalizes case-insensitive @usernames', () => {
    expect(validateHandleStrict('  @Ali_Khan_99 ')).toEqual({
      valid: true,
      normalized: 'ali_khan_99',
    });
    expect(validateHandleStrict('ab').valid).toBe(false);
    expect(validateHandleStrict('_leading').valid).toBe(false);
    expect(validateHandleStrict('trailing_').valid).toBe(false);
    expect(validateHandleStrict('double__under').valid).toBe(false);
    expect(validateHandleStrict('bad!char').valid).toBe(false);
  });

  it('blocks reserved brand, system, and route usernames against squatting', () => {
    for (const handle of ['admin', 'zunivo', 'support', 'sardar_mobeen', 'official', 'friends', 'onboarding']) {
      expect(RESERVED_USERNAMES.has(handle)).toBe(true);
      const res = validateHandleStrict(`@${handle.toUpperCase()}`);
      expect(res.valid).toBe(false);
      expect(res.reserved).toBe(true);
    }
  });

  it('parses exact ZUNIVO IDs, @handles, and partial search queries', () => {
    expect(parseSearchIdentifier('znv-375cbde1f9')).toEqual({
      kind: 'zunivo_uid',
      normalized: 'ZNV-375CBDE1F9',
    });
    expect(parseSearchIdentifier('@SardarTest')).toEqual({
      kind: 'exact_username',
      normalized: 'sardartest',
    });
    expect(parseSearchIdentifier('mobeen')).toEqual({
      kind: 'partial',
      normalized: 'mobeen',
    });
    expect(parseSearchIdentifier('   ')).toEqual({ kind: 'empty', normalized: '' });
  });

  it('enforces 14-day username change cooldown after initial confirmation', () => {
    // First-time onboarding (unconfirmed) has no cooldown
    expect(getUsernameCooldownInfo(false, null).locked).toBe(false);

    // Changed 2 days ago -> locked with ~12 days remaining
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const locked = getUsernameCooldownInfo(true, twoDaysAgo);
    expect(locked.locked).toBe(true);
    expect(locked.daysRemaining).toBeGreaterThanOrEqual(11);
    expect(locked.daysRemaining).toBeLessThanOrEqual(13);

    // Changed 15 days ago -> unlocked
    const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
    expect(getUsernameCooldownInfo(true, fifteenDaysAgo).locked).toBe(false);
  });
});
