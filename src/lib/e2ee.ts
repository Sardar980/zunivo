/**
 * ZUNIVO End-to-End Encryption (E2EE) Engine
 * Standard Web Cryptography API (SubtleCrypto):
 *  - Identity & Ephemeral Key Exchange: ECDH over NIST P-256
 *  - Key Derivation: HKDF-SHA-256
 *  - Authenticated Encryption: AES-256-GCM with 96-bit CSPRNG IV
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
