/**
 * ZUNIVO End-to-End Encryption (E2EE) Engine — v2 Multi-Device Envelope Protocol
 * Standard Web Cryptography API (SubtleCrypto — zero custom crypto):
 *  - Identity Key Exchange: ECDH over NIST P-256 (per-device keypair)
 *  - Key Derivation: HKDF-SHA-256
 *  - Message Content Encryption: Fresh per-message 256-bit AES-GCM CEK + 96-bit CSPRNG IV
 *  - Multi-Device Key Wrapping: Pairwise ECDH + HKDF-SHA-256 + AES-256-GCM wrapping of CEK
 *    for EVERY authorized device of BOTH sender and recipient(s) (Android + Laptop + Tablet)
 *  - Encrypted History Sync Bundle: ECDH-wrapped recent CEKs transferred from Primary -> Linked device
 *  - Encrypted Chat Backups: PBKDF2-SHA-256 (250,000 iterations) + AES-256-GCM
 *
 * Private keys remain strictly on the user's device (IndexedDB / Android Keystore)
 * and are NEVER uploaded to Supabase servers.
 */

const DB_NAME = 'zunivo_e2ee_keystore_v1';
const STORE_NAME = 'keys';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function openKeyStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    if (typeof indexedDB === 'undefined') return null;
    const db = await openKeyStore();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    if (typeof indexedDB === 'undefined') return;
    const db = await openKeyStore();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback ignored in environments without IndexedDB
  }
}

export interface DeviceIdentityKeys {
  publicJwk: JsonWebKey;
  privateKey: CryptoKey;
  fingerprint: string;
}

export interface AuthorizedTargetDevice {
  deviceId: string;
  userId: string;
  publicJwk: JsonWebKey;
}

export interface WrappedCekEnvelope {
  w: string; // base64 AES-256-GCM wrapped 32-byte CEK
  iv: string; // base64 12-byte IV
}

export interface E2eeV2Metadata {
  v: 2;
  sdev: string; // sender device_id
  spub: JsonWebKey; // sender device ECDH P-256 public JWK
  env: Record<string, WrappedCekEnvelope>; // keyed by target device_id
}

export interface EncryptedHistorySyncBundle {
  v: 1;
  senderPubJwk: JsonWebKey;
  targetDeviceId: string;
  iv: string;
  ciphertext: string;
  count: number;
  createdAt: string;
}

// In-memory + IndexedDB cache of recent message CEKs (raw 32-byte base64) strictly on-device
const memoryMessageCeks = new Map<string, string>();

export async function rememberMessageCek(userId: string, messageId: string, rawCekB64: string): Promise<void> {
  if (!userId || !messageId || !rawCekB64) return;
  memoryMessageCeks.set(messageId, rawCekB64);
  const storeKey = `msg_ceks_${userId}`;
  const existing = (await idbGet<Record<string, string>>(storeKey)) ?? {};
  existing[messageId] = rawCekB64;
  // Cap local history sync key cache to most recent 400 messages
  const keys = Object.keys(existing);
  if (keys.length > 400) {
    for (const k of keys.slice(0, keys.length - 400)) delete existing[k];
  }
  await idbSet(storeKey, existing);
}

export async function loadRememberedMessageCeks(userId: string): Promise<Record<string, string>> {
  const persisted = (await idbGet<Record<string, string>>(`msg_ceks_${userId}`)) ?? {};
  for (const [k, v] of memoryMessageCeks.entries()) {
    persisted[k] = v;
  }
  return persisted;
}

export async function computeSafetyNumber(pubA: JsonWebKey, pubB?: JsonWebKey): Promise<string> {
  const parts = [JSON.stringify({ x: pubA.x, y: pubA.y })];
  if (pubB) parts.push(JSON.stringify({ x: pubB.x, y: pubB.y }));
  parts.sort();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')));
  const arr = new Uint8Array(digest);
  let digits = '';
  for (let i = 0; i < 20; i++) {
    digits += String(arr[i] % 100).padStart(2, '0');
  }
  return digits.match(/.{1,5}/g)?.join(' ') ?? digits;
}

export async function getOrCreateDeviceIdentity(userId: string): Promise<DeviceIdentityKeys> {
  const storageKey = `identity_${userId}`;
  const cached = await idbGet<{ publicJwk: JsonWebKey; privateJwk: JsonWebKey }>(storageKey);

  if (cached?.publicJwk && cached?.privateJwk) {
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      cached.privateJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
    const fingerprint = await computeSafetyNumber(cached.publicJwk);
    return { publicJwk: cached.publicJwk, privateKey, fingerprint };
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );

  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  await idbSet(storageKey, { publicJwk, privateJwk });

  const nonExtractablePriv = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );

  const fingerprint = await computeSafetyNumber(publicJwk);
  return { publicJwk, privateKey: nonExtractablePriv, fingerprint };
}

/**
 * Legacy v1 pairwise conversation key derivation (preserved for backward compatibility).
 */
export async function deriveSharedAesKey(
  ownPrivateKey: CryptoKey,
  peerPublicJwk: JsonWebKey,
  conversationId: string,
): Promise<CryptoKey> {
  const peerPublicKey = await crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    ownPrivateKey,
    256,
  );

  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`zunivo-e2ee-v1:${conversationId}`),
      info: new TextEncoder().encode('zunivo-aes256-gcm-message-key'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Derive pairwise AES-256-GCM wrapping key between two devices for a given context label.
 */
async function deriveDeviceWrapKey(
  ownPrivateKey: CryptoKey,
  otherPublicJwk: JsonWebKey,
  contextSalt: string,
): Promise<CryptoKey> {
  const otherPub = await crypto.subtle.importKey(
    'jwk',
    otherPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: otherPub },
    ownPrivateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(contextSalt),
      info: new TextEncoder().encode('zunivo-e2ee-v2-device-wrap'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Multi-Device E2EE v2 Encryptor:
 * Encrypts plaintext ONCE with a fresh random 256-bit AES-GCM CEK, then wraps the CEK
 * individually for EVERY authorized device (Android, Laptop, Tablet, Web) of BOTH sender & peers.
 */
export async function encryptMessageMultiDevice(
  plaintext: string,
  conversationId: string,
  senderDeviceId: string,
  senderKeys: DeviceIdentityKeys,
  targetDevices: AuthorizedTargetDevice[],
): Promise<{
  ciphertext: string;
  iv: string;
  e2eeV2: E2eeV2Metadata;
  rawCekB64: string;
}> {
  const rawCek = crypto.getRandomValues(new Uint8Array(32));
  const msgIv = crypto.getRandomValues(new Uint8Array(12));

  const cekKey = await crypto.subtle.importKey(
    'raw',
    rawCek as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: msgIv },
    cekKey,
    new TextEncoder().encode(plaintext),
  );

  // Deduplicate devices and ALWAYS include sender's own device so sender can always read its own message
  const dedup = new Map<string, JsonWebKey>();
  dedup.set(senderDeviceId, senderKeys.publicJwk);
  for (const td of targetDevices) {
    if (td.deviceId && td.publicJwk?.x && td.publicJwk?.y) {
      dedup.set(td.deviceId, td.publicJwk);
    }
  }

  const envelopes: Record<string, WrappedCekEnvelope> = {};
  for (const [targetDevId, targetPubJwk] of dedup.entries()) {
    const wrapKey = await deriveDeviceWrapKey(
      senderKeys.privateKey,
      targetPubJwk,
      `zunivo-e2ee-v2:${conversationId}:${targetDevId}`,
    );
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: wrapIv },
      wrapKey,
      rawCek as BufferSource,
    );
    envelopes[targetDevId] = {
      w: bytesToBase64(new Uint8Array(wrapped)),
      iv: bytesToBase64(wrapIv),
    };
  }

  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(msgIv),
    e2eeV2: {
      v: 2,
      sdev: senderDeviceId,
      spub: senderKeys.publicJwk,
      env: envelopes,
    },
    rawCekB64: bytesToBase64(rawCek),
  };
}

/**
 * Multi-Device E2EE v2 Decryptor:
 * Unwraps this device's specific envelope (or uses a locally ECDH-synced historical CEK)
 * and decrypts the message ciphertext. Never fabricates plaintext on missing keys.
 */
export async function decryptMessageMultiDevice(params: {
  ciphertextB64: string;
  ivB64: string;
  conversationId: string;
  myDeviceId: string;
  myPrivateKey: CryptoKey;
  e2eeV2: E2eeV2Metadata;
  syncedCekB64?: string | null;
}): Promise<{ ok: true; plaintext: string; rawCekB64: string } | { ok: false; reason: 'device_not_in_envelope' | 'decrypt_failed' }> {
  const { ciphertextB64, ivB64, conversationId, myDeviceId, myPrivateKey, e2eeV2, syncedCekB64 } = params;

  try {
    let rawCekBytes: Uint8Array | null = null;

    const myEnvelope = e2eeV2.env?.[myDeviceId];
    if (myEnvelope && e2eeV2.spub?.x && e2eeV2.spub?.y) {
      const wrapKey = await deriveDeviceWrapKey(
        myPrivateKey,
        e2eeV2.spub,
        `zunivo-e2ee-v2:${conversationId}:${myDeviceId}`,
      );
      const unwrapped = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(myEnvelope.iv) as BufferSource },
        wrapKey,
        base64ToBytes(myEnvelope.w) as BufferSource,
      );
      rawCekBytes = new Uint8Array(unwrapped);
    } else if (syncedCekB64) {
      rawCekBytes = base64ToBytes(syncedCekB64);
    } else {
      return { ok: false, reason: 'device_not_in_envelope' };
    }

    const cekKey = await crypto.subtle.importKey(
      'raw',
      rawCekBytes as BufferSource,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivB64) as BufferSource },
      cekKey,
      base64ToBytes(ciphertextB64) as BufferSource,
    );
    return {
      ok: true,
      plaintext: new TextDecoder().decode(plainBuf),
      rawCekB64: bytesToBase64(rawCekBytes),
    };
  } catch {
    return { ok: false, reason: 'decrypt_failed' };
  }
}

/**
 * Primary -> Linked Device ECDH Encrypted History Key Bundle:
 * Encrypts locally cached message CEKs specifically for the newly approved Linked Device's
 * public key. Server only sees AES-256-GCM ciphertext; private keys NEVER leave either device.
 */
export async function createEncryptedHistoryKeyBundle(
  approverKeys: DeviceIdentityKeys,
  targetDeviceId: string,
  targetDevicePubJwk: JsonWebKey,
  cekMap: Record<string, string>,
): Promise<EncryptedHistorySyncBundle> {
  const wrapKey = await deriveDeviceWrapKey(
    approverKeys.privateKey,
    targetDevicePubJwk,
    `zunivo-history-sync:${targetDeviceId}`,
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = JSON.stringify(cekMap);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrapKey,
    new TextEncoder().encode(payload),
  );
  return {
    v: 1,
    senderPubJwk: approverKeys.publicJwk,
    targetDeviceId,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    count: Object.keys(cekMap).length,
    createdAt: new Date().toISOString(),
  };
}

export async function decryptEncryptedHistoryKeyBundle(
  myPrivateKey: CryptoKey,
  myDeviceId: string,
  bundle: EncryptedHistorySyncBundle,
): Promise<Record<string, string> | null> {
  try {
    if (!bundle?.senderPubJwk || !bundle?.iv || !bundle?.ciphertext) return null;
    const wrapKey = await deriveDeviceWrapKey(
      myPrivateKey,
      bundle.senderPubJwk,
      `zunivo-history-sync:${myDeviceId}`,
    );
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(bundle.iv) as BufferSource },
      wrapKey,
      base64ToBytes(bundle.ciphertext) as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function encryptMessageText(
  plaintext: string,
  sharedKey: CryptoKey,
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    sharedKey,
    new TextEncoder().encode(plaintext),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptMessageText(
  ciphertextB64: string,
  ivB64: string,
  sharedKey: CryptoKey,
): Promise<string> {
  const iv = base64ToBytes(ivB64);
  const cipherBytes = base64ToBytes(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    sharedKey,
    cipherBytes as BufferSource,
  );
  return new TextDecoder().decode(decrypted);
}

export async function encryptChatBackup(
  jsonPayload: string,
  passphrase: string,
): Promise<{ ciphertext: string; salt: string; iv: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(jsonPayload),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
  };
}

export async function decryptChatBackup(
  ciphertextB64: string,
  saltB64: string,
  ivB64: string,
  passphrase: string,
): Promise<string> {
  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(ivB64);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 250000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    base64ToBytes(ciphertextB64) as BufferSource,
  );
  return new TextDecoder().decode(decrypted);
}
