import { describe, expect, it } from 'vitest';
import {
  computeSafetyNumber,
  createEncryptedHistoryKeyBundle,
  decryptEncryptedHistoryKeyBundle,
  decryptMessageMultiDevice,
  encryptMessageMultiDevice,
  type AuthorizedTargetDevice,
  type DeviceIdentityKeys,
} from '../src/lib/e2ee';

async function makeMockDeviceIdentity(deviceId: string, userId: string): Promise<{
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

describe('ZUNIVO v3.1.0 Multi-Device E2EE v2 Protocol', () => {
  it('encrypts Android -> Laptop and Laptop -> Android across all 4 authorized devices of two users', async () => {
    const convId = '11111111-2222-3333-4444-555555555555';
    const userAAndroid = await makeMockDeviceIdentity('dev-a-android', 'user-a');
    const userALaptop = await makeMockDeviceIdentity('dev-a-laptop', 'user-a');
    const userBAndroid = await makeMockDeviceIdentity('dev-b-android', 'user-b');
    const userBLaptop = await makeMockDeviceIdentity('dev-b-laptop', 'user-b');

    const allAuthorized = [
      userAAndroid.target,
      userALaptop.target,
      userBAndroid.target,
      userBLaptop.target,
    ];

    // Direction 1: User A sends from Android -> decrypted on User A Android, User A Laptop, User B Android, User B Laptop
    const androidMsg = 'Assalam-o-Alaikum from ZUNIVO Android v3.1.0!';
    const encFromAndroid = await encryptMessageMultiDevice(
      androidMsg,
      convId,
      userAAndroid.deviceId,
      userAAndroid.keys,
      allAuthorized,
    );

    expect(Object.keys(encFromAndroid.e2eeV2.env)).toHaveLength(4);

    for (const dev of [userAAndroid, userALaptop, userBAndroid, userBLaptop]) {
      const dec = await decryptMessageMultiDevice({
        ciphertextB64: encFromAndroid.ciphertext,
        ivB64: encFromAndroid.iv,
        conversationId: convId,
        myDeviceId: dev.deviceId,
        myPrivateKey: dev.keys.privateKey,
        e2eeV2: encFromAndroid.e2eeV2,
      });
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.plaintext).toBe(androidMsg);
        expect(dec.rawCekB64).toBe(encFromAndroid.rawCekB64);
      }
    }

    // Direction 2: User B replies from Laptop -> decrypted on User B Laptop, User B Android, User A Laptop, User A Android
    const laptopReply = 'Received cleanly on Laptop! Replying back to Android.';
    const encFromLaptop = await encryptMessageMultiDevice(
      laptopReply,
      convId,
      userBLaptop.deviceId,
      userBLaptop.keys,
      allAuthorized,
    );

    for (const dev of [userAAndroid, userALaptop, userBAndroid, userBLaptop]) {
      const dec = await decryptMessageMultiDevice({
        ciphertextB64: encFromLaptop.ciphertext,
        ivB64: encFromLaptop.iv,
        conversationId: convId,
        myDeviceId: dev.deviceId,
        myPrivateKey: dev.keys.privateKey,
        e2eeV2: encFromLaptop.e2eeV2,
      });
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.plaintext).toBe(laptopReply);
      }
    }
  });

  it('excludes revoked devices from decrypting new messages while active devices keep decrypting', async () => {
    const convId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const userAAndroid = await makeMockDeviceIdentity('dev-a-primary', 'user-a');
    const userARevokedLaptop = await makeMockDeviceIdentity('dev-a-revoked', 'user-a');
    const userBAndroid = await makeMockDeviceIdentity('dev-b-primary', 'user-b');

    // Only non-revoked devices are returned by get_conversation_authorized_devices
    const activeAfterRevoke = [userAAndroid.target, userBAndroid.target];

    const secret = 'Post-revocation confidential update';
    const enc = await encryptMessageMultiDevice(
      secret,
      convId,
      userAAndroid.deviceId,
      userAAndroid.keys,
      activeAfterRevoke,
    );

    const revokedAttempt = await decryptMessageMultiDevice({
      ciphertextB64: enc.ciphertext,
      ivB64: enc.iv,
      conversationId: convId,
      myDeviceId: userARevokedLaptop.deviceId,
      myPrivateKey: userARevokedLaptop.keys.privateKey,
      e2eeV2: enc.e2eeV2,
    });
    expect(revokedAttempt.ok).toBe(false);
    if (!revokedAttempt.ok) {
      expect(revokedAttempt.reason).toBe('device_not_in_envelope');
    }

    const peerDec = await decryptMessageMultiDevice({
      ciphertextB64: enc.ciphertext,
      ivB64: enc.iv,
      conversationId: convId,
      myDeviceId: userBAndroid.deviceId,
      myPrivateKey: userBAndroid.keys.privateKey,
      e2eeV2: enc.e2eeV2,
    });
    expect(peerDec.ok).toBe(true);
    if (peerDec.ok) expect(peerDec.plaintext).toBe(secret);
  });

  it('handles pre-link historical messages honestly and unlocks them ONLY after ECDH History Key Sync', async () => {
    const convId = '99999999-8888-7777-6666-555555555555';
    const msgId = 'msg-historical-001';
    const primaryA = await makeMockDeviceIdentity('dev-a-main', 'user-a');
    const peerB = await makeMockDeviceIdentity('dev-b-main', 'user-b');
    const newlyLinkedA = await makeMockDeviceIdentity('dev-a-new-laptop', 'user-a');
    const attackerDevice = await makeMockDeviceIdentity('dev-attacker', 'user-evil');

    // Message sent BEFORE newlyLinkedA existed
    const oldText = 'Historical conversation sent before laptop was linked';
    const encOld = await encryptMessageMultiDevice(
      oldText,
      convId,
      primaryA.deviceId,
      primaryA.keys,
      [primaryA.target, peerB.target],
    );

    // 1. Before history sync: newlyLinkedA honestly reports device_not_in_envelope
    const beforeSync = await decryptMessageMultiDevice({
      ciphertextB64: encOld.ciphertext,
      ivB64: encOld.iv,
      conversationId: convId,
      myDeviceId: newlyLinkedA.deviceId,
      myPrivateKey: newlyLinkedA.keys.privateKey,
      e2eeV2: encOld.e2eeV2,
    });
    expect(beforeSync.ok).toBe(false);
    if (!beforeSync.ok) {
      expect(beforeSync.reason).toBe('device_not_in_envelope');
    }

    // 2. Primary device approves link session and creates ECDH-encrypted history CEK bundle for newlyLinkedA
    const syncBundle = await createEncryptedHistoryKeyBundle(
      primaryA.keys,
      newlyLinkedA.deviceId,
      newlyLinkedA.keys.publicJwk,
      { [msgId]: encOld.rawCekB64 },
    );

    // 3. Attacker with wrong private key cannot decrypt the sync bundle
    const attackerBundleResult = await decryptEncryptedHistoryKeyBundle(
      attackerDevice.keys.privateKey,
      newlyLinkedA.deviceId,
      syncBundle,
    );
    expect(attackerBundleResult).toBeNull();

    // 4. Newly linked device decrypts the bundle and unlocks the historical message
    const importedCeks = await decryptEncryptedHistoryKeyBundle(
      newlyLinkedA.keys.privateKey,
      newlyLinkedA.deviceId,
      syncBundle,
    );
    expect(importedCeks).not.toBeNull();
    expect(importedCeks?.[msgId]).toBe(encOld.rawCekB64);

    const afterSync = await decryptMessageMultiDevice({
      ciphertextB64: encOld.ciphertext,
      ivB64: encOld.iv,
      conversationId: convId,
      myDeviceId: newlyLinkedA.deviceId,
      myPrivateKey: newlyLinkedA.keys.privateKey,
      e2eeV2: encOld.e2eeV2,
      syncedCekB64: importedCeks?.[msgId],
    });
    expect(afterSync.ok).toBe(true);
    if (afterSync.ok) {
      expect(afterSync.plaintext).toBe(oldText);
    }
  });

  it('rejects tampered ciphertext via AES-256-GCM authentication tag', async () => {
    const convId = '12121212-3434-5656-7878-909090909090';
    const devA = await makeMockDeviceIdentity('dev-a', 'user-a');
    const devB = await makeMockDeviceIdentity('dev-b', 'user-b');

    const enc = await encryptMessageMultiDevice(
      'Authentic encrypted payload',
      convId,
      devA.deviceId,
      devA.keys,
      [devA.target, devB.target],
    );

    // Flip first base64 character to corrupt ciphertext
    const tampered = (enc.ciphertext[0] === 'A' ? 'B' : 'A') + enc.ciphertext.slice(1);
    const res = await decryptMessageMultiDevice({
      ciphertextB64: tampered,
      ivB64: enc.iv,
      conversationId: convId,
      myDeviceId: devB.deviceId,
      myPrivateKey: devB.keys.privateKey,
      e2eeV2: enc.e2eeV2,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('decrypt_failed');
    }
  });
});
