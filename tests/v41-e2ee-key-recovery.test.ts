import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  bindDeviceIdToActiveKey,
  computeSafetyNumber,
  createEncryptedHistoryKeyBundle,
  createEncryptedKeyRecoveryBackup,
  decryptAndVerifyKeyRecoveryBackup,
  decryptEncryptedHistoryKeyBundleV2,
  decryptMessageMultiDevice,
  decryptMessageText,
  decryptWithRawAesKeyB64,
  deriveSharedAesKey,
  deriveSharedAesKeyWithRaw,
  encryptMessageMultiDevice,
  encryptMessageText,
  generateStrongRecoveryKey,
  getOrCreateDeviceIdentity,
  loadRememberedMessageCeks,
  loadRememberedV1ConversationKeys,
  mergeRestoredKeyRecoveryBackup,
  rememberMessageCek,
  rememberV1ConversationKey,
  type AuthorizedTargetDevice,
  type DeviceIdentityKeys,
} from '../src/lib/e2ee';

async function makeIsolatedPeerDevice(deviceId: string, userId: string): Promise<{
  deviceId: string;
  userId: string;
  keys: DeviceIdentityKeys;
  target: AuthorizedTargetDevice;
}> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const fingerprint = await computeSafetyNumber(publicJwk);
  return {
    deviceId,
    userId,
    keys: { publicJwk, privateKey: kp.privateKey, fingerprint },
    target: { deviceId, userId, publicJwk },
  };
}

describe('ZUNIVO v4.0.1 Critical E2EE Previous Device Key & Multi-Device Recovery', () => {
  it('Scenarios 1-3: preserves existing device identity key across logout/login and keeps historical v1 & v2 messages readable', async () => {
    const uid = `user-relogin-${crypto.randomUUID()}`;
    const convId = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
    const phoneDevId = 'dev-phone-primary-1';

    // Initial login on phone
    const initialKeys = await getOrCreateDeviceIdentity(uid);
    expect(initialKeys.wasNewlyGenerated).toBe(true);
    await bindDeviceIdToActiveKey(uid, phoneDevId, 'znv-android-relogin1');

    // Peer sends BOTH a legacy v1 message AND a modern v2 message to this phone
    const peer = await makeIsolatedPeerDevice('dev-peer-1', 'user-peer');
    const v1KeyPeer = await deriveSharedAesKey(peer.keys.privateKey, initialKeys.publicJwk, convId);
    const v1Cipher = await encryptMessageText('Historical v1 message before logout', v1KeyPeer);

    const v2Cipher = await encryptMessageMultiDevice(
      'Modern v2 message before logout',
      convId,
      peer.deviceId,
      peer.keys,
      [
        peer.target,
        { deviceId: phoneDevId, userId: uid, publicJwk: initialKeys.publicJwk },
      ],
    );

    // Simulate logout -> re-login on the same phone (local keyring stays preserved!)
    const afterReloginKeys = await getOrCreateDeviceIdentity(uid);
    expect(afterReloginKeys.wasNewlyGenerated).toBe(false);
    expect(afterReloginKeys.keyId).toBe(initialKeys.keyId);
    expect(afterReloginKeys.fingerprint).toBe(initialKeys.fingerprint);
    expect(afterReloginKeys.publicJwk.x).toBe(initialKeys.publicJwk.x);
    expect(afterReloginKeys.publicJwk.y).toBe(initialKeys.publicJwk.y);

    // Verify historical v1 message still decrypts cleanly after re-login
    const v1KeyPhone = await deriveSharedAesKey(afterReloginKeys.privateKey, peer.keys.publicJwk, convId);
    expect(await decryptMessageText(v1Cipher.ciphertext, v1Cipher.iv, v1KeyPhone)).toBe(
      'Historical v1 message before logout',
    );

    // Verify modern v2 message still decrypts cleanly after re-login
    const v2Dec = await decryptMessageMultiDevice({
      ciphertextB64: v2Cipher.ciphertext,
      ivB64: v2Cipher.iv,
      conversationId: convId,
      myDeviceId: phoneDevId,
      myPrivateKey: afterReloginKeys.privateKey,
      e2eeV2: v2Cipher.e2eeV2,
      historicalKeys: afterReloginKeys.historicalKeys,
    });
    expect(v2Dec.ok).toBe(true);
    if (v2Dec.ok) expect(v2Dec.plaintext).toBe('Modern v2 message before logout');
  });

  it('Scenarios 4-7: QR/code pairing transfers encrypted v1 + v2 historical keys to Laptop without exposing private keys and supports bidirectional messaging', async () => {
    const uid = `user-pairing-${crypto.randomUUID()}`;
    const convId = 'cccccccc-1111-2222-3333-dddddddddddd';
    const phoneDevId = 'dev-phone-main';
    const laptopDevId = 'dev-laptop-new';

    const phoneKeys = await getOrCreateDeviceIdentity(uid);
    await bindDeviceIdToActiveKey(uid, phoneDevId, 'znv-android-main');
    const peer = await makeIsolatedPeerDevice('dev-bob-1', 'user-bob');
    const laptop = await makeIsolatedPeerDevice(laptopDevId, uid);

    // 1. Historical v1 message existed BEFORE laptop was linked
    const v1PeerKey = await deriveSharedAesKey(peer.keys.privateKey, phoneKeys.publicJwk, convId);
    const histV1 = await encryptMessageText('Legacy v1 secret before laptop paired', v1PeerKey);

    // Phone reads v1 message and caches derived symmetric conv key locally
    const { aesKey: phoneV1Key, rawKeyB64: v1RawB64 } = await deriveSharedAesKeyWithRaw(
      phoneKeys.privateKey,
      peer.keys.publicJwk,
      convId,
    );
    expect(await decryptMessageText(histV1.ciphertext, histV1.iv, phoneV1Key)).toBe(
      'Legacy v1 secret before laptop paired',
    );
    await rememberV1ConversationKey(uid, convId, peer.keys.publicJwk, v1RawB64);

    // 2. Historical v2 message existed BEFORE laptop was linked (envelope only had phone + peer)
    const histV2 = await encryptMessageMultiDevice(
      'Historical v2 secret before laptop paired',
      convId,
      peer.deviceId,
      peer.keys,
      [peer.target, { deviceId: phoneDevId, userId: uid, publicJwk: phoneKeys.publicJwk }],
    );
    await rememberMessageCek(uid, 'msg-hist-v2', histV2.rawCekB64);

    // Before approval, Laptop CANNOT read either historical message
    const preLinkDec = await decryptMessageMultiDevice({
      ciphertextB64: histV2.ciphertext,
      ivB64: histV2.iv,
      conversationId: convId,
      myDeviceId: laptopDevId,
      myPrivateKey: laptop.keys.privateKey,
      e2eeV2: histV2.e2eeV2,
    });
    expect(preLinkDec).toEqual({ ok: false, reason: 'device_not_in_envelope' });

    // 3. Primary Phone approves Laptop and sends ECDH-encrypted v2 History Sync Bundle (CEKs + v1 conv keys)
    const [phoneCeks, phoneV1Keys] = await Promise.all([
      loadRememberedMessageCeks(uid),
      loadRememberedV1ConversationKeys(uid),
    ]);
    const syncBundle = await createEncryptedHistoryKeyBundle(
      phoneKeys,
      laptopDevId,
      laptop.keys.publicJwk,
      phoneCeks,
      phoneV1Keys,
    );
    // Server never sees plaintext private key or plaintext CEKs inside bundle
    expect(JSON.stringify(syncBundle)).not.toContain(histV2.rawCekB64);
    expect(JSON.stringify(syncBundle)).not.toContain(v1RawB64);

    // 4. Laptop decrypts history bundle and immediately reads BOTH historical v1 AND v2 messages!
    const unpacked = await decryptEncryptedHistoryKeyBundleV2(laptop.keys.privateKey, laptopDevId, syncBundle);
    expect(unpacked).not.toBeNull();
    expect(unpacked!.ceks['msg-hist-v2']).toBe(histV2.rawCekB64);

    const laptopHistV2Dec = await decryptMessageMultiDevice({
      ciphertextB64: histV2.ciphertext,
      ivB64: histV2.iv,
      conversationId: convId,
      myDeviceId: laptopDevId,
      myPrivateKey: laptop.keys.privateKey,
      e2eeV2: histV2.e2eeV2,
      syncedCekB64: unpacked!.ceks['msg-hist-v2'],
    });
    expect(laptopHistV2Dec.ok).toBe(true);
    if (laptopHistV2Dec.ok) expect(laptopHistV2Dec.plaintext).toBe('Historical v2 secret before laptop paired');

    const syncedV1Raw = Object.values(unpacked!.v1ConvKeys)[0];
    expect(syncedV1Raw).toBeTruthy();
    expect(await decryptWithRawAesKeyB64(histV1.ciphertext, histV1.iv, syncedV1Raw)).toBe(
      'Legacy v1 secret before laptop paired',
    );

    // 5. Bidirectional post-link messaging: Laptop -> Phone & Phone -> Laptop
    const allActive = [
      { deviceId: phoneDevId, userId: uid, publicJwk: phoneKeys.publicJwk },
      laptop.target,
      peer.target,
    ];
    const fromLaptop = await encryptMessageMultiDevice('Sent from Laptop', convId, laptopDevId, laptop.keys, allActive);
    const phoneReadLaptop = await decryptMessageMultiDevice({
      ciphertextB64: fromLaptop.ciphertext,
      ivB64: fromLaptop.iv,
      conversationId: convId,
      myDeviceId: phoneDevId,
      myPrivateKey: phoneKeys.privateKey,
      e2eeV2: fromLaptop.e2eeV2,
    });
    expect(phoneReadLaptop.ok && phoneReadLaptop.plaintext).toBe('Sent from Laptop');

    const fromPhone = await encryptMessageMultiDevice('Reply from Phone', convId, phoneDevId, phoneKeys, allActive);
    const laptopReadPhone = await decryptMessageMultiDevice({
      ciphertextB64: fromPhone.ciphertext,
      ivB64: fromPhone.iv,
      conversationId: convId,
      myDeviceId: laptopDevId,
      myPrivateKey: laptop.keys.privateKey,
      e2eeV2: fromPhone.e2eeV2,
    });
    expect(laptopReadPhone.ok && laptopReadPhone.plaintext).toBe('Reply from Phone');
  });

  it('Scenario 8: revoked device cannot decrypt future messages or steal another device history bundle', async () => {
    const convId = 'eeeeeeee-1111-2222-3333-ffffffffffff';
    const phone = await makeIsolatedPeerDevice('dev-phone', 'user-a');
    const revokedLaptop = await makeIsolatedPeerDevice('dev-laptop-revoked', 'user-a');
    const peer = await makeIsolatedPeerDevice('dev-peer', 'user-b');

    // After revocation, authorized device list excludes revokedLaptop
    const postRevokeEnc = await encryptMessageMultiDevice(
      'Confidential post-revocation message',
      convId,
      phone.deviceId,
      phone.keys,
      [phone.target, peer.target],
    );

    const revokedAttempt = await decryptMessageMultiDevice({
      ciphertextB64: postRevokeEnc.ciphertext,
      ivB64: postRevokeEnc.iv,
      conversationId: convId,
      myDeviceId: revokedLaptop.deviceId,
      myPrivateKey: revokedLaptop.keys.privateKey,
      e2eeV2: postRevokeEnc.e2eeV2,
    });
    expect(revokedAttempt.ok).toBe(false);

    // Revoked device also cannot decrypt a history bundle meant for a different authorized device
    const otherBundle = await createEncryptedHistoryKeyBundle(phone.keys, peer.deviceId, peer.keys.publicJwk, {
      m1: postRevokeEnc.rawCekB64,
    });
    const stolen = await decryptEncryptedHistoryKeyBundleV2(revokedLaptop.keys.privateKey, peer.deviceId, otherBundle);
    expect(stolen).toBeNull();
  });

  it('Scenarios 9-11: zero-knowledge encrypted key backup verifies integrity, rejects wrong passphrase/user, restores historical keys on reinstalled device, and preserves ciphertext when key is missing', async () => {
    const uid = `user-backup-${crypto.randomUUID()}`;
    const reinstalledUid = uid;
    const convId = '99999999-1111-2222-3333-888888888888';
    const oldPhoneDevId = 'dev-old-phone-lost';
    const newPhoneDevId = 'dev-new-phone-reinstalled';

    // 1. Old phone creates identity, receives v1 & v2 messages, and saves Encrypted Key Backup
    const oldPhoneKeys = await getOrCreateDeviceIdentity(uid);
    await bindDeviceIdToActiveKey(uid, oldPhoneDevId, 'znv-android-old');
    const peer = await makeIsolatedPeerDevice('dev-friend', 'user-friend');

    const v1Enc = await encryptMessageText(
      'Old phone v1 message recovered after reinstall',
      await deriveSharedAesKey(peer.keys.privateKey, oldPhoneKeys.publicJwk, convId),
    );
    const v2Enc = await encryptMessageMultiDevice(
      'Old phone v2 message recovered after reinstall',
      convId,
      peer.deviceId,
      peer.keys,
      [peer.target, { deviceId: oldPhoneDevId, userId: uid, publicJwk: oldPhoneKeys.publicJwk }],
    );
    await rememberMessageCek(uid, 'msg-old-v2', v2Enc.rawCekB64);

    const recoverySecret = generateStrongRecoveryKey();
    expect(recoverySecret.length).toBeGreaterThanOrEqual(24);

    const backupEnvelope = await createEncryptedKeyRecoveryBackup(uid, recoverySecret);
    expect(backupEnvelope.kdf_algorithm).toBe('PBKDF2-SHA-256');
    expect(backupEnvelope.kdf_iterations).toBeGreaterThanOrEqual(250000);
    // Zero-knowledge verification: backup ciphertext NEVER exposes private key JWK or passphrase
    expect(backupEnvelope.ciphertext_b64).not.toContain(recoverySecret);
    expect(JSON.stringify(backupEnvelope)).not.toContain('"d":');

    // Wrong passphrase rejected by HMAC-SHA-256 integrity check
    await expect(
      decryptAndVerifyKeyRecoveryBackup(backupEnvelope, 'Wrong-Passphrase-9999', uid),
    ).rejects.toThrow(/Incorrect recovery passphrase|integrity/i);

    // Tampered ciphertext rejected BEFORE decryption
    const tampered = {
      ...backupEnvelope,
      ciphertext_b64: backupEnvelope.ciphertext_b64.slice(0, -4) + 'AAAA',
    };
    await expect(
      decryptAndVerifyKeyRecoveryBackup(tampered, recoverySecret, uid),
    ).rejects.toThrow(/integrity|Incorrect/i);

    // Cross-user isolation: another user cannot restore this backup into their account
    await expect(
      decryptAndVerifyKeyRecoveryBackup(backupEnvelope, recoverySecret, 'different-user-id'),
    ).rejects.toThrow(/different ZUNIVO account/i);

    // 2. Simulate brand-new reinstalled phone (isolated user namespace simulating wiped device)
    const freshDeviceNamespace = `fresh-reinstall-${crypto.randomUUID()}`;
    const freshNewKeys = await getOrCreateDeviceIdentity(freshDeviceNamespace);
    expect(freshNewKeys.keyId).not.toBe(oldPhoneKeys.keyId);

    // Before restore: missing key fails safely without mutating encrypted ciphertext
    const originalCipherSnapshot = v2Enc.ciphertext;
    const beforeRestore = await decryptMessageMultiDevice({
      ciphertextB64: v2Enc.ciphertext,
      ivB64: v2Enc.iv,
      conversationId: convId,
      myDeviceId: newPhoneDevId,
      myPrivateKey: freshNewKeys.privateKey,
      e2eeV2: v2Enc.e2eeV2,
      historicalKeys: freshNewKeys.historicalKeys,
    });
    expect(beforeRestore.ok).toBe(false);
    expect(v2Enc.ciphertext).toBe(originalCipherSnapshot);

    // 3. Restore encrypted key backup on the new reinstalled phone!
    const decryptedPayload = await decryptAndVerifyKeyRecoveryBackup(backupEnvelope, recoverySecret, reinstalledUid);
    const mergeRes = await mergeRestoredKeyRecoveryBackup(freshDeviceNamespace, decryptedPayload);
    expect(mergeRes.restoredKeyCount).toBeGreaterThanOrEqual(1);
    expect(mergeRes.activeRestoredKey.fingerprint).toBe(oldPhoneKeys.fingerprint);

    const restoredIdentity = await getOrCreateDeviceIdentity(freshDeviceNamespace);
    // Keyring preserves BOTH the restored old key AND the newer local key (zero key loss!)
    expect(restoredIdentity.keyringCount).toBeGreaterThanOrEqual(2);

    // Old v2 message encrypted for oldPhoneDevId now decrypts on newPhoneDevId via restored keyring (even WITHOUT syncedCekB64)!
    const restoredV2Dec = await decryptMessageMultiDevice({
      ciphertextB64: v2Enc.ciphertext,
      ivB64: v2Enc.iv,
      conversationId: convId,
      myDeviceId: newPhoneDevId,
      myPrivateKey: restoredIdentity.privateKey,
      e2eeV2: v2Enc.e2eeV2,
      historicalKeys: restoredIdentity.historicalKeys,
    });
    expect(restoredV2Dec.ok).toBe(true);
    if (restoredV2Dec.ok) expect(restoredV2Dec.plaintext).toBe('Old phone v2 message recovered after reinstall');

    // Old v1 message also decrypts cleanly using restored keyring!
    const restoredV1Key = await deriveSharedAesKey(restoredIdentity.privateKey, peer.keys.publicJwk, convId);
    expect(await decryptMessageText(v1Enc.ciphertext, v1Enc.iv, restoredV1Key)).toBe(
      'Old phone v1 message recovered after reinstall',
    );
  });

  it('Scenario 12: replaces confusing generic fallback with clear recovery UX and Android Keystore persistence', () => {
    const chatsSrc = readFileSync(resolve(process.cwd(), 'src/pages/ChatsPage.tsx'), 'utf8');
    expect(chatsSrc).not.toContain('[Encrypted with a previous device key]');
    expect(chatsSrc).toContain('Recovering message encryption keys');
    expect(chatsSrc).toContain('Waiting for approval from your trusted device');
    expect(chatsSrc).toContain('Recovery unavailable — original key not found');
    expect(chatsSrc).toContain('get_conversation_key_directory');

    const nativeSrc = readFileSync(resolve(process.cwd(), 'src/lib/nativeBridge.ts'), 'utf8');
    expect(nativeSrc).toContain('saveNativeSecureValue');
    expect(nativeSrc).toContain('getNativeSecureValue');

    const panelSrc = readFileSync(resolve(process.cwd(), 'src/components/LinkedDevicesPanel.tsx'), 'utf8');
    expect(panelSrc).toContain('Encrypted Key Backup');
    expect(panelSrc).toContain('Previous key restored');
    expect(panelSrc).toContain('Device successfully linked');
    expect(panelSrc).toContain('authorize_device_via_recovery_backup');
  });
});
