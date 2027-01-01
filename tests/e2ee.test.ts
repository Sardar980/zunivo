import { describe, expect, it } from 'vitest';
import {
  computeSafetyNumber,
  decryptChatBackup,
  decryptMessageText,
  deriveSharedAesKey,
  encryptChatBackup,
  encryptMessageText,
} from '../src/lib/e2ee';

describe('ZUNIVO WebCrypto E2EE Engine (ECDH-P256 + HKDF-SHA256 + AES-256-GCM)', () => {
  it('derives identical shared AES-256-GCM keys and safety numbers between two peers', async () => {
    const alice = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bob = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);

    const alicePub = await crypto.subtle.exportKey('jwk', alice.publicKey);
    const bobPub = await crypto.subtle.exportKey('jwk', bob.publicKey);

    const safetyAlice = await computeSafetyNumber(alicePub, bobPub);
    const safetyBob = await computeSafetyNumber(bobPub, alicePub);
    expect(safetyAlice).toBe(safetyBob);
    expect(safetyAlice.replace(/\s/g, '').length).toBe(40);

    const convId = 'conv-test-001';
    const aliceShared = await deriveSharedAesKey(alice.privateKey, bobPub, convId);
    const bobShared = await deriveSharedAesKey(bob.privateKey, alicePub, convId);

    const plaintext = 'ZUNIVO — One World. Every Connection. 🔒';
    const encrypted = await encryptMessageText(plaintext, aliceShared);
    expect(encrypted.ciphertext).not.toContain('ZUNIVO');

    const decrypted = await decryptMessageText(encrypted.ciphertext, encrypted.iv, bobShared);
    expect(decrypted).toBe(plaintext);
  });

  it('rejects tampered ciphertext (AES-GCM integrity protection)', async () => {
    const alice = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bob = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bobPub = await crypto.subtle.exportKey('jwk', bob.publicKey);
    const key = await deriveSharedAesKey(alice.privateKey, bobPub, 'conv-tamper');

    const encrypted = await encryptMessageText('Sensitive private message', key);
    const tampered = 'A' + encrypted.ciphertext.slice(1);

    await expect(decryptMessageText(tampered, encrypted.iv, key)).rejects.toThrow();
  });

  it('encrypts and decrypts chat backups with PBKDF2-SHA-256 + AES-256-GCM', async () => {
    const payload = JSON.stringify({ messages: [{ id: '1', body: 'Hello ZUNIVO' }] });
    const enc = await encryptChatBackup(payload, 'StrongPassphrase!2027');
    expect(enc.ciphertext).not.toContain('Hello ZUNIVO');

    const restored = await decryptChatBackup(enc.ciphertext, enc.salt, enc.iv, 'StrongPassphrase!2027');
    expect(restored).toBe(payload);

    await expect(decryptChatBackup(enc.ciphertext, enc.salt, enc.iv, 'WrongPassphrase')).rejects.toThrow();
  });
});
