/**
 * ZUNIVO End-to-End Encryption (E2EE) Engine — v2.1 Multi-Device Keyring & Zero-Knowledge Recovery
 * Standard Web Cryptography API (SubtleCrypto — zero custom crypto):
 *  - Identity Key Exchange: ECDH over NIST P-256 (per-device keypair + versioned local keyring)
 *  - Key Derivation: HKDF-SHA-256
 *  - Message Content Encryption: Fresh per-message 256-bit AES-GCM CEK + 96-bit CSPRNG IV
 *  - Multi-Device Key Wrapping: Pairwise ECDH + HKDF-SHA-256 + AES-256-GCM wrapping of CEK
 *    for EVERY authorized device of BOTH sender and recipient(s) (Android + Laptop + Tablet)
 *  - Dual-Layer On-Device Persistence: IndexedDB + Hardware-Backed Android Keystore Vault
 *    (preserves device identity & historical keys across logout/login, session expiry & cache clears)
 *  - Encrypted History Sync Bundle (v2): ECDH-wrapped message CEKs + legacy v1 conversation keys
 *    transferred strictly encrypted from trusted Primary -> Linked Device
 *  - Zero-Knowledge Encrypted Key Recovery Backup: PBKDF2-SHA-256 (310,000 iterations) + HKDF
 *    domain separation + AES-256-GCM + HMAC-SHA-256 tamper-evident integrity verification
 *
 * Private keys and recovery passphrases remain strictly on the user's device and are NEVER
 * uploaded in plaintext to Supabase servers.
 */

import { getNativeSecureValue, isNativeAndroid, saveNativeSecureValue } from './nativeBridge';

const DB_NAME = 'zunivo_e2ee_keystore_v1';
const STORE_NAME = 'keys';
const MAX_REMEMBERED_CEKS = 2500;
const KEY_BACKUP_KDF_ITERATIONS = 310000;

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

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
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

/**
 * Dual-layer durable local store: IndexedDB + Hardware-Backed Android Keystore Vault (on Android)
 * + in-memory fallback (for test environments without IndexedDB).
 */
const memoryFallbackStore = new Map<string, unknown>();

async function durableGet<T>(key: string): Promise<T | null> {
  // 1. Check IndexedDB first
  const fromIdb = await idbGet<T>(key);
  if (fromIdb !== null && fromIdb !== undefined) {
    memoryFallbackStore.set(key, fromIdb);
    return fromIdb;
  }

  // 2. On native Android, recover automatically from Android Keystore vault if WebView IndexedDB was cleared
  if (isNativeAndroid()) {
    try {
      const nativeRaw = await getNativeSecureValue(`e2ee_${key}`);
      if (nativeRaw) {
        const parsed = JSON.parse(nativeRaw) as T;
        if (parsed !== null && parsed !== undefined) {
          memoryFallbackStore.set(key, parsed);
          await idbSet(key, parsed);
          return parsed;
        }
      }
    } catch {
      // ignore corrupted vault entry
    }
  }

  // 3. In-memory fallback (used in Node/Vitest or private-browsing contexts where IndexedDB is unavailable)
  if (memoryFallbackStore.has(key)) {
    return memoryFallbackStore.get(key) as T;
  }
  return null;
}

async function durableSet(key: string, value: unknown): Promise<void> {
  memoryFallbackStore.set(key, value);
  await idbSet(key, value);
  if (isNativeAndroid()) {
    try {
      await saveNativeSecureValue(`e2ee_${key}`, JSON.stringify(value));
    } catch {
      // Keep IndexedDB copy intact
    }
  }
}

export interface StoredKeyVersion {
  keyId: string;
  version: number;
  deviceId?: string | null;
  deviceFingerprint?: string | null;
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
  origin: 'local' | 'restored_backup' | 'migrated_legacy';
  isActive: boolean;
}

export interface DeviceKeyring {
  v: 2;
  userId: string;
  activeKeyId: string;
  keys: StoredKeyVersion[];
  updatedAt: string;
}

export interface RuntimeKeyringEntry {
  keyId: string;
  version: number;
  deviceId: string | null;
  publicJwk: JsonWebKey;
  privateKey: CryptoKey;
  fingerprint: string;
  isActive: boolean;
  origin: StoredKeyVersion['origin'];
}

export interface DeviceIdentityKeys {
  publicJwk: JsonWebKey;
  privateKey: CryptoKey;
  fingerprint: string;
  keyId?: string;
  keyVersion?: number;
  keyringCount?: number;
  wasNewlyGenerated?: boolean;
  historicalKeys?: RuntimeKeyringEntry[];
}

export interface AuthorizedTargetDevice {
  deviceId: string;
  userId: string;
  publicJwk: JsonWebKey;
  status?: 'active' | 'superseded' | 'revoked';
}

export interface WrappedCekEnvelope {
  w: string; // base64 AES-256-GCM wrapped 32-byte CEK
  iv: string; // base64 12-byte IV
}

export interface E2eeV2Metadata {
  v: 2;
  sdev: string; // sender device_id
  spub: JsonWebKey; // sender device ECDH P-256 public JWK
  skey?: string; // optional sender keyId for version tracking
  env: Record<string, WrappedCekEnvelope>; // keyed by target device_id
}

export interface EncryptedHistorySyncBundle {
  v: 1 | 2;
  senderPubJwk: JsonWebKey;
  targetDeviceId: string;
  iv: string;
  ciphertext: string;
  count: number;
  v1ConvCount?: number;
  createdAt: string;
}

export interface DecryptedHistorySyncPayload {
  ceks: Record<string, string>;
  v1ConvKeys: Record<string, string>;
}

export interface EncryptedKeyRecoveryEnvelope {
  backup_version: number;
  kdf_algorithm: 'PBKDF2-SHA-256';
  kdf_iterations: number;
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
  integrity_mac_b64: string;
  key_count: number;
  cek_count: number;
  key_fingerprints: string[];
}

export interface KeyRecoveryBackupPayload {
  v: 1;
  userId: string;
  exportedAt: string;
  keyring: DeviceKeyring;
  messageCeks: Record<string, string>;
  v1ConvKeys: Record<string, string>;
}

// In-memory caches strictly scoped per userId (prevents cross-user leakage on shared devices!)
const memoryMessageCeksByUser = new Map<string, Map<string, string>>();
const memoryV1ConvKeysByUser = new Map<string, Map<string, string>>();

function getUserCekMap(userId: string): Map<string, string> {
  let map = memoryMessageCeksByUser.get(userId);
  if (!map) {
    map = new Map<string, string>();
    memoryMessageCeksByUser.set(userId, map);
  }
  return map;
}

function getUserV1Map(userId: string): Map<string, string> {
  let map = memoryV1ConvKeysByUser.get(userId);
  if (!map) {
    map = new Map<string, string>();
    memoryV1ConvKeysByUser.set(userId, map);
  }
  return map;
}

export async function computeKeyId(pubJwk: JsonWebKey): Promise<string> {
  const input = `${pubJwk.x ?? ''}.${pubJwk.y ?? ''}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest)).slice(0, 24);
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

export async function rememberMessageCek(userId: string, messageId: string, rawCekB64: string): Promise<void> {
  if (!userId || !messageId || !rawCekB64) return;
  getUserCekMap(userId).set(messageId, rawCekB64);
  const storeKey = `msg_ceks_${userId}`;
  const existing = (await durableGet<Record<string, string>>(storeKey)) ?? {};
  existing[messageId] = rawCekB64;
  const keys = Object.keys(existing);
  if (keys.length > MAX_REMEMBERED_CEKS) {
    for (const k of keys.slice(0, keys.length - MAX_REMEMBERED_CEKS)) delete existing[k];
  }
  await durableSet(storeKey, existing);
}

export async function loadRememberedMessageCeks(userId: string): Promise<Record<string, string>> {
  if (!userId) return {};
  const persisted = (await durableGet<Record<string, string>>(`msg_ceks_${userId}`)) ?? {};
  const mem = getUserCekMap(userId);
  for (const [k, v] of mem.entries()) {
    persisted[k] = v;
  }
  return persisted;
}

export async function rememberV1ConversationKey(
  userId: string,
  conversationId: string,
  peerPubJwk: JsonWebKey | null,
  rawAesKeyB64: string,
): Promise<void> {
  if (!userId || !conversationId || !rawAesKeyB64) return;
  const tag = peerPubJwk?.x && peerPubJwk?.y
    ? `${conversationId}:${peerPubJwk.x.slice(0, 16)}.${peerPubJwk.y.slice(0, 16)}`
    : `${conversationId}:default`;
  getUserV1Map(userId).set(tag, rawAesKeyB64);
  const storeKey = `v1_conv_keys_${userId}`;
  const existing = (await durableGet<Record<string, string>>(storeKey)) ?? {};
  existing[tag] = rawAesKeyB64;
  await durableSet(storeKey, existing);
}

export async function loadRememberedV1ConversationKeys(userId: string): Promise<Record<string, string>> {
  if (!userId) return {};
  const persisted = (await durableGet<Record<string, string>>(`v1_conv_keys_${userId}`)) ?? {};
  const mem = getUserV1Map(userId);
  for (const [k, v] of mem.entries()) {
    persisted[k] = v;
  }
  return persisted;
}

async function importNonExtractablePrivateKey(privateJwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
}

async function hydrateKeyringRuntime(keyring: DeviceKeyring): Promise<RuntimeKeyringEntry[]> {
  const entries: RuntimeKeyringEntry[] = [];
  for (const item of keyring.keys) {
    if (!item?.publicJwk?.x || !item?.publicJwk?.y || !item?.privateJwk?.d) continue;
    try {
      const privateKey = await importNonExtractablePrivateKey(item.privateJwk);
      entries.push({
        keyId: item.keyId,
        version: item.version,
        deviceId: item.deviceId ?? null,
        publicJwk: item.publicJwk,
        privateKey,
        fingerprint: item.fingerprint,
        isActive: item.keyId === keyring.activeKeyId,
        origin: item.origin,
      });
    } catch {
      // Skip malformed entry without discarding valid keys
    }
  }
  return entries;
}

export async function loadStoredKeyring(userId: string): Promise<DeviceKeyring | null> {
  if (!userId) return null;
  const v2Key = `keyring_v2_${userId}`;
  const existing = await durableGet<DeviceKeyring>(v2Key);
  if (existing && existing.v === 2 && Array.isArray(existing.keys) && existing.keys.length > 0) {
    return existing;
  }

  // Safely migrate legacy v1 single-slot identity (`identity_${userId}`) WITHOUT generating a replacement key!
  const legacy = await durableGet<{ publicJwk: JsonWebKey; privateJwk: JsonWebKey }>(`identity_${userId}`);
  if (legacy?.publicJwk?.x && legacy?.publicJwk?.y && legacy?.privateJwk?.d) {
    const keyId = await computeKeyId(legacy.publicJwk);
    const fingerprint = await computeSafetyNumber(legacy.publicJwk);
    const nowIso = new Date().toISOString();
    const migrated: DeviceKeyring = {
      v: 2,
      userId,
      activeKeyId: keyId,
      keys: [
        {
          keyId,
          version: 1,
          deviceId: null,
          deviceFingerprint: null,
          publicJwk: legacy.publicJwk,
          privateJwk: legacy.privateJwk,
          fingerprint,
          createdAt: nowIso,
          origin: 'migrated_legacy',
          isActive: true,
        },
      ],
      updatedAt: nowIso,
    };
    await durableSet(v2Key, migrated);
    return migrated;
  }

  return null;
}

/**
 * Loads the persistent on-device E2EE Keyring for `userId` (IndexedDB + Android Keystore vault).
 * Preserves existing private keys across normal logout/login, session expiry, and legacy upgrades.
 * Only generates a new keypair when NO local identity exists anywhere on the device.
 */
export async function getOrCreateDeviceIdentity(userId: string): Promise<DeviceIdentityKeys> {
  const existingKeyring = await loadStoredKeyring(userId);
  if (existingKeyring) {
    const runtimeEntries = await hydrateKeyringRuntime(existingKeyring);
    const active = runtimeEntries.find((e) => e.isActive) ?? runtimeEntries[0];
    if (active) {
      return {
        publicJwk: active.publicJwk,
        privateKey: active.privateKey,
        fingerprint: active.fingerprint,
        keyId: active.keyId,
        keyVersion: active.version,
        keyringCount: runtimeEntries.length,
        wasNewlyGenerated: false,
        historicalKeys: runtimeEntries,
      };
    }
  }

  // Genuine first-time key generation on this device
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );

  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const keyId = await computeKeyId(publicJwk);
  const fingerprint = await computeSafetyNumber(publicJwk);
  const nowIso = new Date().toISOString();

  const keyring: DeviceKeyring = {
    v: 2,
    userId,
    activeKeyId: keyId,
    keys: [
      {
        keyId,
        version: 1,
        deviceId: null,
        deviceFingerprint: null,
        publicJwk,
        privateJwk,
        fingerprint,
        createdAt: nowIso,
        origin: 'local',
        isActive: true,
      },
    ],
    updatedAt: nowIso,
  };

  await durableSet(`keyring_v2_${userId}`, keyring);
  // Keep legacy key slot mirrored for complete backward compatibility
  await durableSet(`identity_${userId}`, { publicJwk, privateJwk });

  const nonExtractablePriv = await importNonExtractablePrivateKey(privateJwk);
  const activeEntry: RuntimeKeyringEntry = {
    keyId,
    version: 1,
    deviceId: null,
    publicJwk,
    privateKey: nonExtractablePriv,
    fingerprint,
    isActive: true,
    origin: 'local',
  };

  return {
    publicJwk,
    privateKey: nonExtractablePriv,
    fingerprint,
    keyId,
    keyVersion: 1,
    keyringCount: 1,
    wasNewlyGenerated: true,
    historicalKeys: [activeEntry],
  };
}

/**
 * Associates the Supabase `user_devices.id` and `device_fingerprint` with the active local key
 * so multi-device envelope matching and backups preserve exact device-key linkage.
 */
export async function bindDeviceIdToActiveKey(
  userId: string,
  deviceId: string,
  deviceFingerprint?: string | null,
): Promise<void> {
  if (!userId || !deviceId) return;
  const keyring = await loadStoredKeyring(userId);
  if (!keyring) return;
  let changed = false;
  for (const k of keyring.keys) {
    if (k.keyId === keyring.activeKeyId) {
      if (k.deviceId !== deviceId) {
        k.deviceId = deviceId;
        changed = true;
      }
      if (deviceFingerprint && k.deviceFingerprint !== deviceFingerprint) {
        k.deviceFingerprint = deviceFingerprint;
        changed = true;
      }
    }
  }
  if (changed) {
    keyring.updatedAt = new Date().toISOString();
    await durableSet(`keyring_v2_${userId}`, keyring);
  }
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
 * Derives the exact v1 symmetric AES-256-GCM conversation key bytes so a trusted Primary Device
 * can securely share read access to legacy v1 messages with an approved Linked Device via ECDH
 * WITHOUT ever exposing the Primary Device's private key.
 */
export async function deriveSharedAesKeyWithRaw(
  ownPrivateKey: CryptoKey,
  peerPublicJwk: JsonWebKey,
  conversationId: string,
): Promise<{ aesKey: CryptoKey; rawKeyB64: string }> {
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

  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveBits']);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`zunivo-e2ee-v1:${conversationId}`),
      info: new TextEncoder().encode('zunivo-aes256-gcm-message-key'),
    },
    hkdfKey,
    256,
  );
  const rawBytes = new Uint8Array(derivedBits);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    rawBytes as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  return { aesKey, rawKeyB64: bytesToBase64(rawBytes) };
}

export async function decryptWithRawAesKeyB64(
  ciphertextB64: string,
  ivB64: string,
  rawAesKeyB64: string,
): Promise<string> {
  const rawBytes = base64ToBytes(rawAesKeyB64);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    rawBytes as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  return decryptMessageText(ciphertextB64, ivB64, aesKey);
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
 * individually for EVERY authorized active device (Android, Laptop, Tablet, Web) of BOTH sender & peers.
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

  const skey = senderKeys.keyId ?? (await computeKeyId(senderKeys.publicJwk));

  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(msgIv),
    e2eeV2: {
      v: 2,
      sdev: senderDeviceId,
      spub: senderKeys.publicJwk,
      skey,
      env: envelopes,
    },
    rawCekB64: bytesToBase64(rawCek),
  };
}

/**
 * Multi-Device E2EE v2 Decryptor:
 * 1) Tries this device's active envelope (`env[myDeviceId]`) with `myPrivateKey`.
 * 2) Tries ALL historical/restored keys in the device's local Keyring against matching envelopes
 *    (so reinstalling + restoring a backup decrypts ALL old messages even under a new deviceId!).
 * 3) Falls back to an ECDH-synced or backup-restored message CEK if available.
 * Never fabricates plaintext on missing keys.
 */
export async function decryptMessageMultiDevice(params: {
  ciphertextB64: string;
  ivB64: string;
  conversationId: string;
  myDeviceId: string;
  myPrivateKey: CryptoKey;
  e2eeV2: E2eeV2Metadata;
  syncedCekB64?: string | null;
  historicalKeys?: Array<{ deviceId?: string | null; privateKey: CryptoKey }>;
}): Promise<{ ok: true; plaintext: string; rawCekB64: string } | { ok: false; reason: 'device_not_in_envelope' | 'decrypt_failed' }> {
  const { ciphertextB64, ivB64, conversationId, myDeviceId, myPrivateKey, e2eeV2, syncedCekB64, historicalKeys } = params;

  const decryptWithRawCek = async (rawCekBytes: Uint8Array) => {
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
      ok: true as const,
      plaintext: new TextDecoder().decode(plainBuf),
      rawCekB64: bytesToBase64(rawCekBytes),
    };
  };

  const tryUnwrapEnvelope = async (
    privKey: CryptoKey,
    targetDevId: string,
    env: WrappedCekEnvelope,
  ): Promise<Uint8Array | null> => {
    if (!e2eeV2.spub?.x || !e2eeV2.spub?.y) return null;
    try {
      const wrapKey = await deriveDeviceWrapKey(
        privKey,
        e2eeV2.spub,
        `zunivo-e2ee-v2:${conversationId}:${targetDevId}`,
      );
      const unwrapped = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(env.iv) as BufferSource },
        wrapKey,
        base64ToBytes(env.w) as BufferSource,
      );
      return new Uint8Array(unwrapped);
    } catch {
      return null;
    }
  };

  try {
    let hadDirectEnvelopeOrCek = false;

    // 1. Direct match on active deviceId + active privateKey
    const myEnvelope = myDeviceId ? e2eeV2.env?.[myDeviceId] : undefined;
    if (myEnvelope) {
      hadDirectEnvelopeOrCek = true;
      const raw = await tryUnwrapEnvelope(myPrivateKey, myDeviceId, myEnvelope);
      if (raw) return await decryptWithRawCek(raw);
    }

    // 2. Try every historical/restored key in local Keyring against envelopes in this message
    const envEntries = Object.entries(e2eeV2.env ?? {});
    const candidatePrivKeys: Array<{ deviceId?: string | null; privateKey: CryptoKey }> = [
      ...(historicalKeys ?? []),
      { deviceId: myDeviceId, privateKey: myPrivateKey },
    ];

    for (const candidate of candidatePrivKeys) {
      // Fast path: if key remembers its original deviceId and that envelope exists, try it first
      if (candidate.deviceId && e2eeV2.env?.[candidate.deviceId]) {
        hadDirectEnvelopeOrCek = true;
        const raw = await tryUnwrapEnvelope(candidate.privateKey, candidate.deviceId, e2eeV2.env[candidate.deviceId]);
        if (raw) return await decryptWithRawCek(raw);
      }
      // Speculative fallback: match against any envelope (handles reinstalled device restoring its original key under a new deviceId)
      for (const [envDevId, envObj] of envEntries) {
        if (envDevId === candidate.deviceId) continue;
        const raw = await tryUnwrapEnvelope(candidate.privateKey, envDevId, envObj);
        if (raw) return await decryptWithRawCek(raw);
      }
    }

    // 3. ECDH-synced or backup-restored CEK
    if (syncedCekB64) {
      hadDirectEnvelopeOrCek = true;
      return await decryptWithRawCek(base64ToBytes(syncedCekB64));
    }

    return { ok: false, reason: hadDirectEnvelopeOrCek ? 'decrypt_failed' : 'device_not_in_envelope' };
  } catch {
    return { ok: false, reason: 'decrypt_failed' };
  }
}

/**
 * Primary -> Linked Device ECDH Encrypted History Key Bundle (v2):
 * Encrypts BOTH locally cached v2 message CEKs AND derived v1 conversation symmetric keys
 * specifically for the newly approved Linked Device's public key.
 * Server only sees AES-256-GCM ciphertext; private keys NEVER leave either device.
 */
export async function createEncryptedHistoryKeyBundle(
  approverKeys: DeviceIdentityKeys,
  targetDeviceId: string,
  targetDevicePubJwk: JsonWebKey,
  cekMap: Record<string, string>,
  v1ConvKeys: Record<string, string> = {},
): Promise<EncryptedHistorySyncBundle> {
  const wrapKey = await deriveDeviceWrapKey(
    approverKeys.privateKey,
    targetDevicePubJwk,
    `zunivo-history-sync:${targetDeviceId}`,
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = JSON.stringify({
    v: 2,
    ceks: cekMap,
    v1ConvKeys,
  });
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrapKey,
    new TextEncoder().encode(payload),
  );
  return {
    v: 2,
    senderPubJwk: approverKeys.publicJwk,
    targetDeviceId,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    count: Object.keys(cekMap).length,
    v1ConvCount: Object.keys(v1ConvKeys).length,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Backward-compatible decryptor for both v1 (flat cekMap) and v2 ({ ceks, v1ConvKeys })
 * history key sync bundles. Returns `{ ceks, v1ConvKeys }` or `null` if invalid/wrong key.
 */
export async function decryptEncryptedHistoryKeyBundleV2(
  myPrivateKey: CryptoKey,
  myDeviceId: string,
  bundle: EncryptedHistorySyncBundle,
): Promise<DecryptedHistorySyncPayload | null> {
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
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    if (parsed.v === 2 && typeof parsed.ceks === 'object') {
      return {
        ceks: (parsed.ceks as Record<string, string>) ?? {},
        v1ConvKeys: (parsed.v1ConvKeys as Record<string, string>) ?? {},
      };
    }
    // Legacy v1 flat Record<messageId, cekB64>
    return {
      ceks: parsed as Record<string, string>,
      v1ConvKeys: {},
    };
  } catch {
    return null;
  }
}

/**
 * Legacy v1 signature preserved so existing callers & tests continue working seamlessly.
 */
export async function decryptEncryptedHistoryKeyBundle(
  myPrivateKey: CryptoKey,
  myDeviceId: string,
  bundle: EncryptedHistorySyncBundle,
): Promise<Record<string, string> | null> {
  const res = await decryptEncryptedHistoryKeyBundleV2(myPrivateKey, myDeviceId, bundle);
  return res ? res.ceks : null;
}

// =============================================================================
// ZERO-KNOWLEDGE CLIENT-ENCRYPTED KEY BACKUP & RECOVERY
// PBKDF2-SHA-256 (310,000 iterations) + HKDF domain separation + AES-256-GCM + HMAC-SHA-256
// Passphrase & plaintext private keys NEVER leave the user's device.
// =============================================================================

export function generateStrongRecoveryKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = crypto.getRandomValues(new Uint8Array(24));
  let raw = '';
  for (let i = 0; i < rand.length; i++) {
    raw += alphabet[rand[i] % alphabet.length];
  }
  return raw.match(/.{1,4}/g)?.join('-') ?? raw;
}

async function deriveBackupKeys(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<{ encKey: CryptoKey; macKey: CryptoKey }> {
  const normalized = passphrase.trim();
  if (normalized.length < 8) {
    throw new Error('Recovery secret must be at least 8 characters long.');
  }
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const masterBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    256,
  );
  const hkdfMaster = await crypto.subtle.importKey('raw', masterBits, 'HKDF', false, ['deriveKey']);

  const [encKey, macKey] = await Promise.all([
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: salt as BufferSource,
        info: new TextEncoder().encode('zunivo-key-backup-v1-aes256-gcm'),
      },
      hkdfMaster,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: salt as BufferSource,
        info: new TextEncoder().encode('zunivo-key-backup-v1-hmac-sha256'),
      },
      hkdfMaster,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign', 'verify'],
    ),
  ]);

  return { encKey, macKey };
}

export async function createEncryptedKeyRecoveryBackup(
  userId: string,
  passphrase: string,
): Promise<EncryptedKeyRecoveryEnvelope> {
  const keyring = await loadStoredKeyring(userId);
  if (!keyring || keyring.keys.length === 0) {
    throw new Error('No local encryption keys found on this device to back up.');
  }

  const [messageCeks, v1ConvKeys] = await Promise.all([
    loadRememberedMessageCeks(userId),
    loadRememberedV1ConversationKeys(userId),
  ]);

  const payload: KeyRecoveryBackupPayload = {
    v: 1,
    userId,
    exportedAt: new Date().toISOString(),
    keyring,
    messageCeks,
    v1ConvKeys,
  };

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const { encKey, macKey } = await deriveBackupKeys(passphrase, salt, KEY_BACKUP_KDF_ITERATIONS);

  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    encKey,
    new TextEncoder().encode(JSON.stringify(payload)),
  );

  const saltB64 = bytesToBase64(salt);
  const ivB64 = bytesToBase64(iv);
  const ciphertextB64 = bytesToBase64(new Uint8Array(cipherBuf));

  const macInput = new TextEncoder().encode(`v1|${KEY_BACKUP_KDF_ITERATIONS}|${saltB64}|${ivB64}|${ciphertextB64}`);
  const macBuf = await crypto.subtle.sign('HMAC', macKey, macInput);
  const integrityMacB64 = bytesToBase64(new Uint8Array(macBuf));

  const fingerprints = Array.from(
    new Set(keyring.keys.map((k) => k.fingerprint).filter((fp): fp is string => Boolean(fp))),
  );

  return {
    backup_version: 1,
    kdf_algorithm: 'PBKDF2-SHA-256',
    kdf_iterations: KEY_BACKUP_KDF_ITERATIONS,
    salt_b64: saltB64,
    iv_b64: ivB64,
    ciphertext_b64: ciphertextB64,
    integrity_mac_b64: integrityMacB64,
    key_count: keyring.keys.length,
    cek_count: Object.keys(messageCeks).length,
    key_fingerprints: fingerprints,
  };
}

export async function decryptAndVerifyKeyRecoveryBackup(
  envelope: Pick<
    EncryptedKeyRecoveryEnvelope,
    'backup_version' | 'kdf_iterations' | 'salt_b64' | 'iv_b64' | 'ciphertext_b64' | 'integrity_mac_b64'
  >,
  passphrase: string,
  expectedUserId?: string,
): Promise<KeyRecoveryBackupPayload> {
  const salt = base64ToBytes(envelope.salt_b64);
  const iv = base64ToBytes(envelope.iv_b64);
  const iterations = Math.max(250000, envelope.kdf_iterations || KEY_BACKUP_KDF_ITERATIONS);

  const { encKey, macKey } = await deriveBackupKeys(passphrase, salt, iterations);

  // Verify HMAC integrity tag BEFORE attempting decryption (rejects wrong passphrase OR tampered ciphertext!)
  const macInput = new TextEncoder().encode(
    `v${envelope.backup_version || 1}|${iterations}|${envelope.salt_b64}|${envelope.iv_b64}|${envelope.ciphertext_b64}`,
  );
  const expectedMac = new Uint8Array(await crypto.subtle.sign('HMAC', macKey, macInput));
  const actualMac = base64ToBytes(envelope.integrity_mac_b64);
  if (!constantTimeEqual(expectedMac, actualMac)) {
    throw new Error('Incorrect recovery passphrase or backup integrity check failed.');
  }

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      encKey,
      base64ToBytes(envelope.ciphertext_b64) as BufferSource,
    );
  } catch {
    throw new Error('Could not decrypt key backup. Verify your recovery passphrase.');
  }

  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as KeyRecoveryBackupPayload;
  if (!parsed || parsed.v !== 1 || !parsed.keyring || !Array.isArray(parsed.keyring.keys) || parsed.keyring.keys.length === 0) {
    throw new Error('Key backup payload is invalid or corrupted.');
  }
  if (expectedUserId && parsed.userId !== expectedUserId) {
    throw new Error('This encrypted key backup belongs to a different ZUNIVO account.');
  }
  return parsed;
}

/**
 * Safely merges a verified, decrypted KeyRecoveryBackupPayload into the local device keyring.
 * NEVER deletes existing local keys; activates the restored primary key while keeping ALL historical
 * and current key versions available for decryption.
 */
export async function mergeRestoredKeyRecoveryBackup(
  userId: string,
  restored: KeyRecoveryBackupPayload,
): Promise<{
  restoredKeyCount: number;
  restoredCekCount: number;
  restoredV1ConvCount: number;
  activeRestoredKey: StoredKeyVersion;
}> {
  const existing = await loadStoredKeyring(userId);
  const byKeyId = new Map<string, StoredKeyVersion>();

  // Keep existing local keys first (never discard keys that might already decrypt newer local messages)
  if (existing) {
    for (const k of existing.keys) {
      byKeyId.set(k.keyId, { ...k, isActive: false });
    }
  }

  // Merge all restored historical keys
  let restoredKeyCount = 0;
  let preferredActive: StoredKeyVersion | null = null;
  for (const rk of restored.keyring.keys) {
    if (!rk?.publicJwk?.x || !rk?.publicJwk?.y || !rk?.privateJwk?.d) continue;
    const keyId = rk.keyId || (await computeKeyId(rk.publicJwk));
    const entry: StoredKeyVersion = {
      ...rk,
      keyId,
      origin: byKeyId.has(keyId) ? byKeyId.get(keyId)!.origin : 'restored_backup',
      isActive: false,
    };
    byKeyId.set(keyId, entry);
    restoredKeyCount += 1;
    if (keyId === restored.keyring.activeKeyId) {
      preferredActive = entry;
    }
  }

  const mergedKeys = Array.from(byKeyId.values()).sort((a, b) => a.version - b.version);
  const activeKey = preferredActive ?? mergedKeys[mergedKeys.length - 1];
  if (!activeKey) {
    throw new Error('No valid encryption keys were found inside the backup.');
  }
  for (const k of mergedKeys) {
    k.isActive = k.keyId === activeKey.keyId;
  }

  const mergedKeyring: DeviceKeyring = {
    v: 2,
    userId,
    activeKeyId: activeKey.keyId,
    keys: mergedKeys,
    updatedAt: new Date().toISOString(),
  };

  await durableSet(`keyring_v2_${userId}`, mergedKeyring);
  await durableSet(`identity_${userId}`, {
    publicJwk: activeKey.publicJwk,
    privateJwk: activeKey.privateJwk,
  });

  // Merge restored v2 message CEKs
  const existingCeks = await loadRememberedMessageCeks(userId);
  let restoredCekCount = 0;
  for (const [mid, cek] of Object.entries(restored.messageCeks ?? {})) {
    if (mid && cek) {
      existingCeks[mid] = cek;
      getUserCekMap(userId).set(mid, cek);
      restoredCekCount += 1;
    }
  }
  await durableSet(`msg_ceks_${userId}`, existingCeks);

  // Merge restored v1 conversation symmetric keys
  const existingV1 = await loadRememberedV1ConversationKeys(userId);
  let restoredV1ConvCount = 0;
  for (const [tag, rawKey] of Object.entries(restored.v1ConvKeys ?? {})) {
    if (tag && rawKey) {
      existingV1[tag] = rawKey;
      getUserV1Map(userId).set(tag, rawKey);
      restoredV1ConvCount += 1;
    }
  }
  await durableSet(`v1_conv_keys_${userId}`, existingV1);

  return {
    restoredKeyCount,
    restoredCekCount,
    restoredV1ConvCount,
    activeRestoredKey: activeKey,
  };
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
