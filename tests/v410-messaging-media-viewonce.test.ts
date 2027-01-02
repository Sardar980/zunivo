import { describe, expect, it } from 'vitest';
import {
  DELETE_FOR_EVERYONE_WINDOW_MS,
  canDeleteMessageForEveryone,
  countGraphemes,
  extractSendableMessageText,
  hasSendableMessageContent,
  isEmojiOnlyMessage,
} from '../src/lib/messageComposer';
import {
  decryptMediaBlobMultiDevice,
  encryptMediaBlobMultiDevice,
  formatMediaDuration,
} from '../src/lib/e2eeMedia';
import { formatMessagePreview } from '../src/lib/chatOptimistic';
import type { DeviceIdentityKeys } from '../src/lib/e2ee';

async function makeDeviceIdentity(keyId: string): Promise<DeviceIdentityKeys> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey'],
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    keyId,
    privateKey: pair.privateKey,
    publicJwk,
    fingerprint: `fp-${keyId}`,
  };
}

describe('ZUNIVO v4.1.0 — Emoji-Only Composer & Mobile IME Safety', () => {
  it('accepts single emoji, multi-emoji, skin-tone, ZWJ, flags, and multiline inputs', () => {
    const validCases = [
      '❤️',
      '😀',
      '🔥🔥🔥',
      '👍🏽',
      '👋🏿',
      '👨‍👩‍👧‍👦',
      '👩‍💻',
      '🇵🇰',
      '🇵🇰🇺🇸',
      'Hello 👋',
      'Line 1\n🔥\nLine 3',
    ];
    for (const sample of validCases) {
      expect(hasSendableMessageContent(sample)).toBe(true);
    }
  });

  it('rejects empty or pure-whitespace messages', () => {
    expect(hasSendableMessageContent('')).toBe(false);
    expect(hasSendableMessageContent('   ')).toBe(false);
    expect(hasSendableMessageContent('\n\t  \r\n')).toBe(false);
  });

  it('recovers uncommitted mobile keyboard emoji via live DOM value fallback', () => {
    expect(extractSendableMessageText('', '❤️')).toBe('❤️');
    expect(extractSendableMessageText('', '👨‍👩‍👧‍👦🔥')).toBe('👨‍👩‍👧‍👦🔥');
    expect(extractSendableMessageText('Hi', 'Hi 👍🏽')).toBe('Hi 👍🏽');
    expect(extractSendableMessageText('Already in React', '')).toBe('Already in React');
  });

  it('detects pure emoji-only messages for jumbo WhatsApp-style bubbles', () => {
    expect(isEmojiOnlyMessage('❤️')).toBe(true);
    expect(isEmojiOnlyMessage('🔥 🎉 🚀')).toBe(true);
    expect(isEmojiOnlyMessage('👍🏽👨‍👩‍👧‍👦🇵🇰')).toBe(true);
    expect(isEmojiOnlyMessage('Hello ❤️')).toBe(false);
    expect(isEmojiOnlyMessage('123')).toBe(false);
    expect(isEmojiOnlyMessage('')).toBe(false);
    expect(isEmojiOnlyMessage('🔥🔥🔥🔥🔥🔥🔥🔥🔥')).toBe(false); // > 8 emojis
    expect(countGraphemes('👨‍👩‍👧‍👦')).toBe(1);
    expect(countGraphemes('👍🏽')).toBe(1);
  });
});

describe('ZUNIVO v4.1.0 — Delete for Everyone 96-Hour (4-Day) Window', () => {
  const now = Date.parse('2027-01-10T12:00:00.000Z');

  it('defines exact 96-hour (4-day) window constant', () => {
    expect(DELETE_FOR_EVERYONE_WINDOW_MS).toBe(96 * 60 * 60 * 1000);
    expect(DELETE_FOR_EVERYONE_WINDOW_MS).toBe(345_600_000);
  });

  it('allows sender to delete for everyone up to 96 hours after sending', () => {
    const justSent = new Date(now - 5_000).toISOString();
    const twoDaysAgo = new Date(now - 48 * 60 * 60 * 1000).toISOString();
    const edgeInside = new Date(now - (96 * 60 * 60 * 1000 - 1_000)).toISOString();

    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: justSent }, 'u1', now)).toBe(true);
    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: twoDaysAgo }, 'u1', now)).toBe(true);
    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: edgeInside }, 'u1', now)).toBe(true);
  });

  it('blocks sender after 96 hours, blocks non-senders, and blocks already-deleted messages', () => {
    const edgeOutside = new Date(now - (96 * 60 * 60 * 1000 + 1_000)).toISOString();
    const fiveDaysAgo = new Date(now - 120 * 60 * 60 * 1000).toISOString();
    const recent = new Date(now - 30_000).toISOString();

    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: edgeOutside }, 'u1', now)).toBe(false);
    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: fiveDaysAgo }, 'u1', now)).toBe(false);
    expect(canDeleteMessageForEveryone({ sender_id: 'u1', created_at: recent }, 'u2', now)).toBe(false);
    expect(
      canDeleteMessageForEveryone(
        { sender_id: 'u1', created_at: recent, deleted_for_everyone_at: recent },
        'u1',
        now,
      ),
    ).toBe(false);
  });
});

describe('ZUNIVO v4.1.0 — E2EE Multi-Device Media & Voice Encryption', () => {
  it('encrypts image/voice binary blobs for multiple devices, hides plaintext bytes, and rejects unauthorized/tampered blobs', async () => {
    const senderWeb = await makeDeviceIdentity('dev-sender-web');
    const senderAndroid = await makeDeviceIdentity('dev-sender-android');
    const peerAndroid = await makeDeviceIdentity('dev-peer-android');
    const revokedIntruder = await makeDeviceIdentity('dev-intruder');

    const originalBytes = new TextEncoder().encode('ZUNIVO-SECRET-IMAGE-HEADER-BYTES-1234567890-CONFIDENTIAL');
    const originalBlob = new Blob([originalBytes], { type: 'image/webp' });
    const convId = 'conv-media-e2ee-test';

    const { encryptedBlob, e2eeMedia } = await encryptMediaBlobMultiDevice({
      blob: originalBlob,
      mimeType: 'image/webp',
      conversationId: convId,
      senderDeviceId: 'dev-sender-web',
      senderKeys: senderWeb,
      targetDevices: [
        { deviceId: 'dev-sender-android', userId: 'u1', publicJwk: senderAndroid.publicJwk, status: 'active' },
        { deviceId: 'dev-peer-android', userId: 'u2', publicJwk: peerAndroid.publicJwk, status: 'active' },
      ],
    });

    const blobToBytes = async (b: Blob): Promise<Uint8Array> => {
      if (typeof b.arrayBuffer === 'function') return new Uint8Array(await b.arrayBuffer());
      const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as ArrayBuffer);
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(b);
      });
      return new Uint8Array(ab);
    };

    const encBytes = await blobToBytes(encryptedBlob);
    const encBuf = encBytes.buffer.slice(encBytes.byteOffset, encBytes.byteOffset + encBytes.byteLength);
    const encAscii = new TextDecoder().decode(encBytes);
    expect(encAscii).not.toContain('ZUNIVO-SECRET-IMAGE-HEADER-BYTES');
    expect(e2eeMedia.v).toBe(2);
    expect(e2eeMedia.alg).toBe('AES-256-GCM');
    expect(Object.keys(e2eeMedia.env).sort()).toEqual([
      'dev-peer-android',
      'dev-sender-android',
      'dev-sender-web',
    ]);

    // 1. Peer Android decrypts identically
    const peerDec = await decryptMediaBlobMultiDevice({
      encryptedBuffer: encBuf,
      conversationId: convId,
      myDeviceId: 'dev-peer-android',
      myPrivateKey: peerAndroid.privateKey,
      e2eeMedia,
    });
    expect(peerDec.ok).toBe(true);
    if (peerDec.ok) {
      expect(peerDec.blob.type).toBe('image/webp');
      const recovered = await blobToBytes(peerDec.blob);
      expect(Array.from(recovered)).toEqual(Array.from(originalBytes));
    }

    // 2. Sender's sibling Android device decrypts identically
    const siblingDec = await decryptMediaBlobMultiDevice({
      encryptedBuffer: encBuf,
      conversationId: convId,
      myDeviceId: 'dev-sender-android',
      myPrivateKey: senderAndroid.privateKey,
      e2eeMedia,
    });
    expect(siblingDec.ok).toBe(true);

    // 3. Historical keyring recovery on a newly rotated device ID still decrypts!
    const rotatedFreshDevice = await makeDeviceIdentity('dev-peer-rotated');
    const keyringDec = await decryptMediaBlobMultiDevice({
      encryptedBuffer: encBuf,
      conversationId: convId,
      myDeviceId: 'dev-peer-rotated',
      myPrivateKey: rotatedFreshDevice.privateKey,
      e2eeMedia,
      historicalKeys: [{ deviceId: 'dev-peer-android', privateKey: peerAndroid.privateKey }],
    });
    expect(keyringDec.ok).toBe(true);

    // 4. Unauthorized/revoked device fails with device_not_in_envelope
    const intruderDec = await decryptMediaBlobMultiDevice({
      encryptedBuffer: encBuf,
      conversationId: convId,
      myDeviceId: 'dev-intruder',
      myPrivateKey: revokedIntruder.privateKey,
      e2eeMedia,
    });
    expect(intruderDec.ok).toBe(false);
    if (!intruderDec.ok) {
      expect(intruderDec.reason).toBe('device_not_in_envelope');
    }

    // 5. Tampered ciphertext fails AES-GCM integrity check
    const tampered = new Uint8Array(encBuf.slice(0));
    tampered[0] ^= 0xff;
    const tamperDec = await decryptMediaBlobMultiDevice({
      encryptedBuffer: tampered.buffer,
      conversationId: convId,
      myDeviceId: 'dev-peer-android',
      myPrivateKey: peerAndroid.privateKey,
      e2eeMedia,
    });
    expect(tamperDec.ok).toBe(false);
    if (!tamperDec.ok) {
      expect(tamperDec.reason).toBe('decrypt_failed');
    }
  });

  it('formats voice durations and View Once inbox previews accurately', () => {
    expect(formatMediaDuration(0)).toBe('0:00');
    expect(formatMediaDuration(5200)).toBe('0:05');
    expect(formatMediaDuration(65000)).toBe('1:05');
    expect(formatMediaDuration(754000)).toBe('12:34');

    expect(
      formatMessagePreview({
        message_type: 'image',
        body: 'View Once Photo',
        is_e2ee: true,
        is_view_once: true,
        view_once_opened_at: null,
        deleted_for_everyone_at: null,
        media_filename: 'pic.jpg',
      }),
    ).toBe('① View Once Photo');

    expect(
      formatMessagePreview({
        message_type: 'voice',
        body: 'View Once Voice Message',
        is_e2ee: true,
        is_view_once: true,
        view_once_opened_at: '2027-01-02T10:00:00Z',
        deleted_for_everyone_at: null,
        media_filename: 'v.webm',
      }),
    ).toBe('Opened');

    expect(
      formatMessagePreview({
        message_type: 'text',
        body: null,
        is_e2ee: true,
        deleted_for_everyone_at: '2027-01-02T10:00:00Z',
        media_filename: null,
      }),
    ).toBe('This message was deleted');
  });
});
