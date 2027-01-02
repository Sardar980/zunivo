/**
 * ZUNIVO v4.1.0 Message Composer & Deletion Window Utilities
 * - Full Unicode / ZWJ / Skin-Tone / Flag emoji-only message support (Android Gboard, Samsung Keyboard & Desktop)
 * - Exact 96-hour (4-day) Delete for Everyone window calculation matching Supabase server RPC
 */

export const DELETE_FOR_EVERYONE_WINDOW_HOURS = 96;
export const DELETE_FOR_EVERYONE_WINDOW_MS = DELETE_FOR_EVERYONE_WINDOW_HOURS * 60 * 60 * 1000;

/**
 * Strips ONLY ASCII/Unicode whitespace (spaces, tabs, newlines, NBSP) while preserving ALL
 * visible Unicode characters including single emojis, skin-tone modifiers, variation selectors,
 * ZWJ sequences (👨‍👩‍👧‍👦), keycap emojis (1️⃣), and regional indicator flags (🇵🇰).
 */
export function normalizeMessageInput(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/^[\s\u00A0]+|[\s\u00A0]+$/g, '');
}

/**
 * Safely extracts sendable text by preferring the live DOM textarea/input value when React state
 * lags behind an Android mobile keyboard IME emoji commit (Gboard / Samsung Keyboard).
 */
export function extractSendableMessageText(stateValue: string, domValue?: string | null): string {
  const fromDom = typeof domValue === 'string' ? normalizeMessageInput(domValue) : '';
  if (fromDom.length > 0) return fromDom;
  return normalizeMessageInput(stateValue);
}

/**
 * Returns true whenever the composer contains ANY non-whitespace visible content,
 * including single emoji, multiple emojis, ZWJ sequences, skin-tone variations, or multiline text.
 */
export function hasSendableMessageContent(text: string): boolean {
  return normalizeMessageInput(text).length > 0;
}

/**
 * Counts user-perceived grapheme clusters cleanly (uses Intl.Segmenter when available).
 */
export function countGraphemes(text: string): number {
  const trimmed = normalizeMessageInput(text);
  if (!trimmed) return 0;
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (loc?: string, opts?: { granularity: string }) => { segment: (s: string) => Iterable<unknown> } }).Segmenter;
    if (typeof Seg === 'function') {
      const seg = new Seg(undefined, { granularity: 'grapheme' });
      let count = 0;
      for (const _ of seg.segment(trimmed)) count += 1;
      return count;
    }
  } catch {
    // Fallback below
  }
  return Array.from(trimmed).length;
}

/**
 * Detects pure emoji-only messages (1–6 emojis, optionally separated by spaces) so chat bubbles
 * can render WhatsApp-style jumbo emoji presentation cleanly.
 */
export function isEmojiOnlyMessage(text: string): boolean {
  const trimmed = normalizeMessageInput(text);
  if (!trimmed) return false;
  const withoutSpaces = trimmed.replace(/\s+/g, '');
  if (!withoutSpaces) return false;
  // Must contain at least one Extended_Pictographic or Regional_Indicator
  if (!/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u.test(withoutSpaces)) {
    return false;
  }
  // Remove valid emoji code points, ZWJ, variation selectors, skin tones, tag chars, and keycap combining marks
  const remainder = withoutSpaces.replace(
    /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200D\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007F}#*0-9]/gu,
    '',
  );
  // Reject pure ASCII numbers like "123" that have no keycap combiner
  if (remainder.length > 0) return false;
  const graphemes = countGraphemes(withoutSpaces);
  return graphemes >= 1 && graphemes <= 6;
}

/**
 * Client-side 96-hour (4-day) Delete for Everyone eligibility check.
 * Server RPC `public.delete_message_for_everyone` enforces the exact same 345,600s limit atomically.
 */
export function canDeleteMessageForEveryone(
  msg: {
    sender_id: string;
    created_at: string;
    deleted_for_everyone_at?: string | null;
    _optimisticStatus?: 'sending' | 'failed';
  },
  currentUserId: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!currentUserId || msg.sender_id !== currentUserId) return false;
  if (msg.deleted_for_everyone_at) return false;
  if (msg._optimisticStatus === 'sending' || msg._optimisticStatus === 'failed') return false;
  const createdMs = Date.parse(msg.created_at);
  if (!Number.isFinite(createdMs)) return false;
  const ageMs = nowMs - createdMs;
  return ageMs >= -60_000 && ageMs <= DELETE_FOR_EVERYONE_WINDOW_MS;
}
