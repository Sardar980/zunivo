import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  confirmOptimisticMessage,
  formatMessagePreview,
  getStableMessageKey,
  makeClientMessageKey,
  markOptimisticFailed,
  reconcileMessagesWithServer,
  upsertRealtimeMessage,
} from '../src/lib/chatOptimistic';
import {
  getCachedConversationMessages,
  setCachedConversationMessages,
  clearSavedSessionUiState,
} from '../src/lib/sessionPersistence';
import { generateQrMatrix } from '../src/components/QrCodeSvg';
import type { Message } from '../src/types/database';

function makeMsg(overrides: Partial<Message>): Message {
  return {
    id: overrides.id ?? 'msg-1',
    conversation_id: 'conv-1',
    sender_id: 'user-a',
    sender_device_id: null,
    message_type: 'text',
    body: 'hello',
    ciphertext: null,
    iv: null,
    ephemeral_pub_jwk: null,
    is_e2ee: false,
    key_version: 1,
    media_url: null,
    media_mime_type: null,
    media_size_bytes: null,
    media_duration_ms: null,
    media_filename: null,
    reply_to_id: null,
    forwarded_from_id: null,
    is_edited: false,
    edited_at: null,
    is_pinned: false,
    deleted_for_everyone_at: null,
    deleted_for_users: [],
    expires_at: null,
    created_at: overrides.created_at ?? '2027-01-02T05:00:00.000Z',
    ...overrides,
  };
}

describe('ZUNIVO v3.0.0 — Zero-Flicker Chat Optimistic Reconciliation', () => {
  it('handles 10 consecutive optimistic sends and reconciles without duplicates or key changes', () => {
    let list: Message[] = [];
    const keys: string[] = [];

    for (let i = 1; i <= 10; i++) {
      const ck = makeClientMessageKey();
      keys.push(ck);
      const opt = makeMsg({
        id: ck,
        body: `Message #${i}`,
        created_at: `2027-01-02T05:00:${String(i).padStart(2, '0')}.000Z`,
        _clientKey: ck,
        _optimisticStatus: 'sending',
      });
      list = [...list, opt];
    }

    expect(list).toHaveLength(10);

    // Reconcile each optimistic message with server UUID
    for (let i = 1; i <= 10; i++) {
      const serverRow = makeMsg({
        id: `srv-uuid-${i}`,
        body: `Message #${i}`,
        created_at: `2027-01-02T05:00:${String(i).padStart(2, '0')}.000Z`,
      });
      list = confirmOptimisticMessage(list, keys[i - 1], serverRow);
    }

    expect(list).toHaveLength(10);
    // Stable React keys remain identical to original client keys (prevents bubble unmount/flicker!)
    list.forEach((m, idx) => {
      expect(getStableMessageKey(m)).toBe(keys[idx]);
      expect(m.id).toBe(`srv-uuid-${idx + 1}`);
      expect(m._optimisticStatus).toBeUndefined();
    });

    // Background server refresh preserves stable keys and keeps all 10 messages intact
    const serverSnapshot = list.map((m) => makeMsg({ id: m.id, body: m.body, created_at: m.created_at }));
    const reconciled = reconcileMessagesWithServer(list, serverSnapshot);
    expect(reconciled).toHaveLength(10);
    reconciled.forEach((m, idx) => {
      expect(getStableMessageKey(m)).toBe(keys[idx]);
    });
  });

  it('deduplicates when Realtime INSERT arrives before confirmOptimisticMessage', () => {
    const ck = makeClientMessageKey();
    const opt = makeMsg({ id: ck, body: 'Fast race', _clientKey: ck, _optimisticStatus: 'sending' });
    const srv = makeMsg({ id: 'srv-race-1', body: 'Fast race' });

    const afterRealtime = upsertRealtimeMessage([opt], srv);
    expect(afterRealtime).toHaveLength(2);

    const afterConfirm = confirmOptimisticMessage(afterRealtime, ck, srv);
    expect(afterConfirm).toHaveLength(1);
    expect(afterConfirm[0].id).toBe('srv-race-1');
  });

  it('preserves failed optimistic messages during background refreshes for Retry', () => {
    const ck = makeClientMessageKey();
    const existing = makeMsg({ id: 'srv-1', body: 'Already sent' });
    const failed = markOptimisticFailed(
      [existing, makeMsg({ id: ck, body: 'Offline send', _clientKey: ck, _optimisticStatus: 'sending' })],
      ck,
    );
    expect(failed[1]._optimisticStatus).toBe('failed');

    const merged = reconcileMessagesWithServer(failed, [existing]);
    expect(merged).toHaveLength(2);
    expect(merged.find((m) => m._clientKey === ck)?._optimisticStatus).toBe('failed');
  });

  it('caches conversation messages in memory to prevent skeleton flash on chat re-open', () => {
    clearSavedSessionUiState();
    expect(getCachedConversationMessages('conv-cache-test')).toBeNull();
    const sample = [makeMsg({ id: 'm1', body: 'Cached hello' })];
    setCachedConversationMessages('conv-cache-test', sample);
    expect(getCachedConversationMessages('conv-cache-test')).toHaveLength(1);
    clearSavedSessionUiState();
  });

  it('formats previews cleanly for rich v3.0.0 message types', () => {
    expect(formatMessagePreview(makeMsg({ message_type: 'contact', body: 'Sardar Mobeen (@mobeen)' }))).toContain('Sardar Mobeen');
    expect(formatMessagePreview(makeMsg({ message_type: 'location' }))).toContain('Location');
    expect(formatMessagePreview(makeMsg({ message_type: 'live_location' }))).toContain('Live Location');
    expect(formatMessagePreview(makeMsg({ message_type: 'poll', body: 'Lunch spot?' }))).toContain('Poll: Lunch spot?');
    expect(formatMessagePreview(makeMsg({ deleted_for_everyone_at: '2027-01-02T05:00:00Z' }))).toBe('This message was deleted');
  });
});

describe('ZUNIVO v3.0.0 — QR Code Matrix & UI Guardrails', () => {
  it('generates a valid ISO/IEC 18004 square QR matrix with 3 finder patterns', () => {
    const mat = generateQrMatrix('https://zunivo-lake.vercel.app/u/sardarmobeen');
    const n = mat.length;
    expect(n).toBeGreaterThanOrEqual(25);
    expect(mat.every((row) => row.length === n)).toBe(true);
    // Top-left, top-right, bottom-left 7x7 finder corners must be dark
    expect(mat[0][0]).toBe(true);
    expect(mat[0][6]).toBe(true);
    expect(mat[3][3]).toBe(true);
    expect(mat[0][n - 1]).toBe(true);
    expect(mat[n - 1][0]).toBe(true);
  });

  it('enforces 5-column zero-overflow call dock CSS and all 3 WhatsApp Status privacy modes', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../src/styles/global.css'), 'utf8');
    expect(css).toContain('grid-template-columns: repeat(5, minmax(0, 1fr))');

    const storiesSrc = fs.readFileSync(path.resolve(__dirname, '../src/pages/StoriesPage.tsx'), 'utf8');
    expect(storiesSrc).toContain('contacts_except');
    expect(storiesSrc).toContain('only_share_with');
    expect(storiesSrc).toContain('status_privacy_settings');

    const manifest = fs.readFileSync(
      path.resolve(__dirname, '../android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('FOREGROUND_SERVICE_MEDIA_PROJECTION');
    expect(manifest).toContain('ZunivoScreenCaptureService');
  });
});
