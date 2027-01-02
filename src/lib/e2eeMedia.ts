/**
 * ZUNIVO v4.1.0 End-to-End Encrypted Media Engine
 * - Encrypts gallery photos, videos, voice notes & documents strictly client-side with a fresh
 *   per-attachment 256-bit AES-GCM Media Key + 96-bit CSPRNG IV BEFORE uploading to Supabase Storage.
 * - Wraps the 32-byte Media Key individually for EVERY active authorized device of sender & peer(s)
 *   using ECDH P-256 + HKDF-SHA-256 + AES-256-GCM (matching ZUNIVO E2EE v2 protocol).
 * - Optimizes large gallery photos client-side without degrading readability.
 * - Extracts real audio waveform peaks for WhatsApp-style voice players.
 */

import type {
  AuthorizedTargetDevice,
  DeviceIdentityKeys,
  RuntimeKeyringEntry,
  WrappedCekEnvelope,
} from './e2ee';

export interface E2eeMediaMetadata {
  v: 2;
  alg: 'AES-256-GCM';
  iv: string; // base64 12-byte IV for binary blob
  sdev: string; // sender device_id
  spub: JsonWebKey; // sender ECDH P-256 public JWK
  mime: string; // original MIME type
  origSize: number; // original byte size before encryption
  env: Record<string, WrappedCekEnvelope>; // wrapped 32-byte Media Key per target device_id
}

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

async function deriveMediaWrapKey(
  ownPrivateKey: CryptoKey,
  otherPublicJwk: JsonWebKey,
  conversationId: string,
  targetDeviceId: string,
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
      salt: new TextEncoder().encode(`zunivo-e2ee-media-v2:${conversationId}:${targetDeviceId}`),
      info: new TextEncoder().encode('zunivo-e2ee-media-key-wrap'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read media blob'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Encrypts a binary Blob/File strictly on-device with AES-256-GCM and wraps the media key for
 * every authorized active device in the conversation.
 */
export async function encryptMediaBlobMultiDevice(params: {
  blob: Blob;
  mimeType: string;
  conversationId: string;
  senderDeviceId: string;
  senderKeys: DeviceIdentityKeys;
  targetDevices: AuthorizedTargetDevice[];
}): Promise<{
  encryptedBlob: Blob;
  e2eeMedia: E2eeMediaMetadata;
  rawMediaKeyB64: string;
}> {
  const { blob, mimeType, conversationId, senderDeviceId, senderKeys, targetDevices } = params;
  const plainBuf = await readBlobAsArrayBuffer(blob);
  const rawMediaKey = crypto.getRandomValues(new Uint8Array(32));
  const mediaIv = crypto.getRandomValues(new Uint8Array(12));

  const aesKey = await crypto.subtle.importKey(
    'raw',
    rawMediaKey as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: mediaIv },
    aesKey,
    plainBuf,
  );

  // Deduplicate devices and always include sender's own active device
  const dedup = new Map<string, JsonWebKey>();
  dedup.set(senderDeviceId, senderKeys.publicJwk);
  for (const td of targetDevices) {
    if (td.deviceId && td.publicJwk?.x && td.publicJwk?.y) {
      dedup.set(td.deviceId, td.publicJwk);
    }
  }

  const envelopes: Record<string, WrappedCekEnvelope> = {};
  for (const [targetDevId, targetPubJwk] of dedup.entries()) {
    const wrapKey = await deriveMediaWrapKey(
      senderKeys.privateKey,
      targetPubJwk,
      conversationId,
      targetDevId,
    );
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: wrapIv },
      wrapKey,
      rawMediaKey as BufferSource,
    );
    envelopes[targetDevId] = {
      w: bytesToBase64(new Uint8Array(wrapped)),
      iv: bytesToBase64(wrapIv),
    };
  }

  return {
    encryptedBlob: new Blob([encryptedBuf], { type: 'application/octet-stream' }),
    e2eeMedia: {
      v: 2,
      alg: 'AES-256-GCM',
      iv: bytesToBase64(mediaIv),
      sdev: senderDeviceId,
      spub: senderKeys.publicJwk,
      mime: mimeType || blob.type || 'application/octet-stream',
      origSize: plainBuf.byteLength,
      env: envelopes,
    },
    rawMediaKeyB64: bytesToBase64(rawMediaKey),
  };
}

/**
 * Decrypts an E2EE binary attachment using the active device key or any restored historical key
 * in the device's local Keyring.
 */
export async function decryptMediaBlobMultiDevice(params: {
  encryptedBuffer: ArrayBuffer;
  conversationId: string;
  myDeviceId: string;
  myPrivateKey: CryptoKey;
  e2eeMedia: E2eeMediaMetadata;
  historicalKeys?: Array<Pick<RuntimeKeyringEntry, 'deviceId' | 'privateKey'>>;
}): Promise<{ ok: true; blob: Blob } | { ok: false; reason: 'device_not_in_envelope' | 'decrypt_failed' }> {
  const { encryptedBuffer, conversationId, myDeviceId, myPrivateKey, e2eeMedia, historicalKeys } = params;
  if (!e2eeMedia?.iv || !e2eeMedia?.spub?.x || !e2eeMedia?.spub?.y || !e2eeMedia?.env) {
    return { ok: false, reason: 'decrypt_failed' };
  }

  const tryUnwrap = async (
    privKey: CryptoKey,
    targetDevId: string,
    env: WrappedCekEnvelope,
  ): Promise<Uint8Array | null> => {
    try {
      const wrapKey = await deriveMediaWrapKey(privKey, e2eeMedia.spub, conversationId, targetDevId);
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

  let rawMediaKey: Uint8Array | null = null;
  let hadDirectEnvelope = false;

  const directEnv = myDeviceId ? e2eeMedia.env[myDeviceId] : undefined;
  if (directEnv) {
    hadDirectEnvelope = true;
    rawMediaKey = await tryUnwrap(myPrivateKey, myDeviceId, directEnv);
  }

  if (!rawMediaKey) {
    const candidates: Array<{ deviceId?: string | null; privateKey: CryptoKey }> = [
      ...(historicalKeys ?? []),
      { deviceId: myDeviceId, privateKey: myPrivateKey },
    ];
    const envEntries = Object.entries(e2eeMedia.env);
    for (const cand of candidates) {
      if (cand.deviceId && e2eeMedia.env[cand.deviceId]) {
        hadDirectEnvelope = true;
        rawMediaKey = await tryUnwrap(cand.privateKey, cand.deviceId, e2eeMedia.env[cand.deviceId]);
        if (rawMediaKey) break;
      }
      for (const [envDevId, envObj] of envEntries) {
        if (envDevId === cand.deviceId) continue;
        rawMediaKey = await tryUnwrap(cand.privateKey, envDevId, envObj);
        if (rawMediaKey) break;
      }
      if (rawMediaKey) break;
    }
  }

  if (!rawMediaKey) {
    return { ok: false, reason: hadDirectEnvelope ? 'decrypt_failed' : 'device_not_in_envelope' };
  }

  try {
    const aesKey = await crypto.subtle.importKey(
      'raw',
      rawMediaKey as BufferSource,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(e2eeMedia.iv) as BufferSource },
      aesKey,
      encryptedBuffer,
    );
    return {
      ok: true,
      blob: new Blob([plainBuf], { type: e2eeMedia.mime || 'application/octet-stream' }),
    };
  } catch {
    return { ok: false, reason: 'decrypt_failed' };
  }
}

/**
 * Optimizes large gallery photos client-side (max 1920px longest side, 0.85 JPEG quality)
 * while leaving GIFs, videos, documents, and already-compact images untouched.
 */
export async function optimizeImageFile(file: File, maxDimension = 1920, quality = 0.85): Promise<{ blob: Blob; mimeType: string; filename: string }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return { blob: file, mimeType: file.type || 'application/octet-stream', filename: file.name };
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function' || file.size < 220_000) {
    return { blob: file, mimeType: file.type, filename: file.name };
  }

  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bmp.width, bmp.height));
    const targetW = Math.max(1, Math.round(bmp.width * scale));
    const targetH = Math.max(1, Math.round(bmp.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return { blob: file, mimeType: file.type, filename: file.name };
    }
    ctx.drawImage(bmp, 0, 0, targetW, targetH);
    bmp.close();

    const targetMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, targetMime, quality));
    if (outBlob && outBlob.size < file.size) {
      const ext = targetMime === 'image/webp' ? '.webp' : '.jpg';
      const base = file.name.replace(/\.[^.]+$/, '');
      return { blob: outBlob, mimeType: targetMime, filename: `${base}${ext}` };
    }
  } catch {
    // Fallback to original file cleanly
  }
  return { blob: file, mimeType: file.type, filename: file.name };
}

/**
 * Computes normalized waveform peak bars (0.14..1.0) from an audio Blob for WhatsApp-style
 * voice message playback visualization. Falls back safely if AudioContext is unavailable.
 */
export async function extractWaveformPeaksFromBlob(blob: Blob, barCount = 28): Promise<number[]> {
  const fallback = Array.from({ length: barCount }, (_, i) => {
    const v = 0.25 + 0.55 * Math.abs(Math.sin((i + 1) * 0.65) * Math.cos(i * 0.31));
    return Number(v.toFixed(2));
  });
  try {
    const AudioCtx = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (!AudioCtx) return fallback;
    const ctx = new AudioCtx();
    try {
      const ab = await readBlobAsArrayBuffer(blob);
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      const channel = decoded.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(channel.length / barCount));
      const peaks: number[] = [];
      let maxVal = 0.01;
      for (let i = 0; i < barCount; i++) {
        let sum = 0;
        const start = i * blockSize;
        const end = Math.min(channel.length, start + blockSize);
        for (let j = start; j < end; j++) {
          sum += Math.abs(channel[j]);
        }
        const avg = sum / Math.max(1, end - start);
        peaks.push(avg);
        if (avg > maxVal) maxVal = avg;
      }
      return peaks.map((p) => Number(Math.max(0.14, Math.min(1, p / maxVal)).toFixed(2)));
    } finally {
      void ctx.close().catch(() => {});
    }
  } catch {
    return fallback;
  }
}

export function formatMediaDuration(ms: number | null | undefined): string {
  const totalSec = Math.max(0, Math.round((ms ?? 0) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
