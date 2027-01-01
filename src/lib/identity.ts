import { supabase } from './supabase';
import type { PublicProfile } from '../types/database';

export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'help',
  'helpdesk',
  'security',
  'abuse',
  'trust',
  'safety',
  'official',
  'zunivo',
  'zunivo_official',
  'zunivoapp',
  'zunivohq',
  'zunivo_support',
  'zunivo_team',
  'zunivo_admin',
  'mobeen_digital',
  'mobeendigitalsolutions',
  'sardarmobeen',
  'sardar_mobeen',
  'moderator',
  'mod',
  'staff',
  'team',
  'verified',
  'verify',
  'api',
  'auth',
  'login',
  'logout',
  'signup',
  'register',
  'onboarding',
  'settings',
  'profile',
  'profiles',
  'friends',
  'chats',
  'calls',
  'clips',
  'stories',
  'live',
  'communities',
  'explore',
  'notifications',
  'privacy',
  'terms',
  'about',
  'search',
  'null',
  'undefined',
  'anonymous',
  'guest',
  'bot',
]);

export interface HandleValidationResult {
  valid: boolean;
  normalized: string;
  reserved?: boolean;
  error?: string;
}

export function validateHandleStrict(raw: string): HandleValidationResult {
  const normalized = raw.trim().replace(/^@+/, '').toLowerCase();
  if (normalized.length < 3 || normalized.length > 30) {
    return { valid: false, normalized, error: 'Username must be 3 to 30 characters.' };
  }
  if (!/^[a-z0-9_]{3,30}$/.test(normalized)) {
    return { valid: false, normalized, error: 'Use only lowercase letters, numbers, and underscores.' };
  }
  if (normalized.startsWith('_') || normalized.endsWith('_') || normalized.includes('__')) {
    return {
      valid: false,
      normalized,
      error: 'Username cannot start/end with underscore or contain consecutive underscores.',
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return { valid: false, normalized, reserved: true, error: `Username @${normalized} is reserved.` };
  }
  return { valid: true, normalized };
}

export function parseSearchIdentifier(raw: string): {
  kind: 'empty' | 'zunivo_uid' | 'exact_username' | 'partial';
  normalized: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'empty', normalized: '' };
  const upper = trimmed.toUpperCase();
  if (/^ZNV-[A-Z0-9]{6,16}$/.test(upper)) {
    return { kind: 'zunivo_uid', normalized: upper };
  }
  if (trimmed.startsWith('@')) {
    return { kind: 'exact_username', normalized: trimmed.replace(/^@+/, '').toLowerCase() };
  }
  return { kind: 'partial', normalized: trimmed.toLowerCase() };
}

export function getUsernameCooldownInfo(
  usernameConfirmed: boolean | undefined,
  usernameUpdatedAt: string | null | undefined,
): { locked: boolean; daysRemaining: number; nextEligibleDate: string | null } {
  if (!usernameConfirmed || !usernameUpdatedAt) {
    return { locked: false, daysRemaining: 0, nextEligibleDate: null };
  }
  const updatedMs = Date.parse(usernameUpdatedAt);
  if (!Number.isFinite(updatedMs)) {
    return { locked: false, daysRemaining: 0, nextEligibleDate: null };
  }
  const cooldownMs = 14 * 24 * 60 * 60 * 1000;
  const nextMs = updatedMs + cooldownMs;
  const diff = nextMs - Date.now();
  if (diff <= 0) {
    return { locked: false, daysRemaining: 0, nextEligibleDate: null };
  }
  return {
    locked: true,
    daysRemaining: Math.ceil(diff / (24 * 60 * 60 * 1000)),
    nextEligibleDate: new Date(nextMs).toISOString().slice(0, 10),
  };
}

export async function fetchPublicProfilesMap(ids: string[]): Promise<Record<string, PublicProfile>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return {};
  const { data } = await supabase
    .from('public_profiles')
    .select('id,zunivo_uid,username,display_name,bio,avatar_url,cover_url,is_verified,is_private,is_online,last_seen_at,created_at')
    .in('id', unique);
  const map: Record<string, PublicProfile> = {};
  for (const row of (data ?? []) as PublicProfile[]) {
    map[row.id] = row;
  }
  return map;
}
