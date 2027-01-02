import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Monitor,
  QrCode,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  createEncryptedHistoryKeyBundle,
  createEncryptedKeyRecoveryBackup,
  decryptAndVerifyKeyRecoveryBackup,
  generateStrongRecoveryKey,
  loadRememberedMessageCeks,
  loadRememberedV1ConversationKeys,
  mergeRestoredKeyRecoveryBackup,
} from '../lib/e2ee';
import { getDeviceFingerprint, isNativeAndroid } from '../lib/nativeBridge';
import { QrCodeSvg } from './QrCodeSvg';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState, LoadingBlock } from './StatusViews';
import type { DeviceLinkSession, UserDeviceRecord, UserKeyBackupRecord } from '../types/database';

function getPlatformIcon(platform: string) {
  const p = platform.toLowerCase();
  if (p.includes('android') || p.includes('ios') || p.includes('mobile')) return <Smartphone size={18} />;
  if (p.includes('tablet')) return <Tablet size={18} />;
  if (p.includes('desktop')) return <Laptop size={18} />;
  return <Monitor size={18} />;
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diff = Math.max(0, Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000));
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const LinkedDevicesPanel: React.FC<{
  onStatusMessage?: (msg: string) => void;
}> = ({ onStatusMessage }) => {
  const { user, deviceId, deviceLinkStatus, e2eeKeys, reloadE2eeIdentity, syncKeysToOwnActiveDevices, signOutCurrent, signOutAllDevices } = useAuth();
  const [devices, setDevices] = useState<UserDeviceRecord[]>([]);
  const [pendingSessions, setPendingSessions] = useState<DeviceLinkSession[]>([]);
  const [myActiveRequest, setMyActiveRequest] = useState<DeviceLinkSession | null>(null);
  const [keyBackupRecord, setKeyBackupRecord] = useState<UserKeyBackupRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

  // Pairing UI state (defaults to 'request' automatically when this device is pending_approval)
  const [linkMode, setLinkMode] = useState<'approve' | 'request'>(() =>
    deviceLinkStatus === 'pending_approval' ? 'request' : 'approve',
  );
  const [pairingInput, setPairingInput] = useState('');
  const [includeHistoryKeys, setIncludeHistoryKeys] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<UserDeviceRecord | null>(null);

  // Zero-Knowledge Encrypted Key Backup & Recovery UI state
  const [backupSecret, setBackupSecret] = useState('');
  const [backupSecretConfirm, setBackupSecretConfirm] = useState('');
  const [restoreSecret, setRestoreSecret] = useState('');
  const [promotePrimaryOnRestore, setPromotePrimaryOnRestore] = useState(false);
  const [copiedRecoveryKey, setCopiedRecoveryKey] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanStreamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (deviceLinkStatus === 'pending_approval') {
      setLinkMode('request');
    }
  }, [deviceLinkStatus]);

  const emitFeedback = useCallback(
    (type: 'info' | 'success' | 'danger', text: string) => {
      setFeedback({ type, text });
      onStatusMessage?.(text);
    },
    [onStatusMessage],
  );

  const loadDevicesAndRequests = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    const [{ data: devRows }, { data: sessRows }, { data: backupRow }] = await Promise.all([
      supabase
        .from('user_devices')
        .select('*')
        .eq('user_id', user.id)
        .order('is_primary', { ascending: false })
        .order('last_active_at', { ascending: false }),
      supabase
        .from('device_link_sessions')
        .select('*')
        .eq('user_id', user.id)
        .eq('status', 'pending')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('user_key_backups')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);

    setDevices((devRows ?? []) as unknown as UserDeviceRecord[]);
    const pending = (sessRows ?? []) as unknown as DeviceLinkSession[];
    setPendingSessions(pending);
    const mine = pending.find((s) => s.requesting_device_id === deviceId) ?? null;
    setMyActiveRequest(mine);
    setKeyBackupRecord((backupRow as unknown as UserKeyBackupRecord) ?? null);
    setLoading(false);
  }, [user?.id, deviceId]);

  useEffect(() => {
    void loadDevicesAndRequests();
  }, [loadDevicesAndRequests]);

  // Live countdown ticker for 5-minute pairing codes
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Realtime updates for device approvals, rejections, and revocations
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`linked-devices:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_devices', filter: `user_id=eq.${user.id}` }, () => {
        void loadDevicesAndRequests();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_link_sessions', filter: `user_id=eq.${user.id}` }, () => {
        void loadDevicesAndRequests();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, loadDevicesAndRequests]);

  // Camera QR Scanner cleanup
  const stopQrScanner = useCallback(() => {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanStreamRef.current?.getTracks().forEach((t) => t.stop());
    scanStreamRef.current = null;
    setScannerOpen(false);
  }, []);

  useEffect(() => () => stopQrScanner(), [stopQrScanner]);

  const handleCreateLinkRequest = async () => {
    if (!user?.id || !e2eeKeys) {
      emitFeedback('danger', 'Device encryption identity is still initializing. Please try again in a moment.');
      return;
    }
    setBusy(true);
    const fp = await getDeviceFingerprint();
    const platform = isNativeAndroid()
      ? 'android'
      : window.innerWidth >= 1024
        ? 'desktop_web'
        : window.innerWidth >= 640
          ? 'tablet_web'
          : 'web';
    const deviceName =
      devices.find((d) => d.id === deviceId)?.device_name ||
      (isNativeAndroid() ? 'ZUNIVO Android Device' : 'ZUNIVO Web Browser');

    const { data, error } = await supabase.rpc('create_device_link_session', {
      p_device_id: deviceId,
      p_device_fingerprint: fp,
      p_device_name: deviceName,
      p_platform: platform,
      p_pub_jwk: e2eeKeys.publicJwk,
      p_key_fingerprint: e2eeKeys.fingerprint,
    });
    setBusy(false);
    if (error || !data) {
      emitFeedback('danger', error?.message ?? 'Could not create pairing code.');
      return;
    }
    setMyActiveRequest(data as unknown as DeviceLinkSession);
    setLinkMode('request');
    emitFeedback('success', 'Waiting for approval from your trusted device — QR code & 8-digit pairing code valid for 5 minutes.');
    await loadDevicesAndRequests();
  };

  const approveSessionWithOptionalHistory = async (target: {
    sessionId?: string;
    pairingCode?: string;
    qrToken?: string;
    requestingDeviceId?: string | null;
    requestingPubJwk?: JsonWebKey | null;
  }) => {
    if (!user?.id || !deviceId || !e2eeKeys) return;
    setBusy(true);

    let keySyncBundle: Record<string, unknown> | null = null;
    try {
      // Resolve target session if approving by manual 8-digit code or scanned QR token
      let reqDevId = target.requestingDeviceId ?? null;
      let reqPub = target.requestingPubJwk ?? null;

      if ((!reqDevId || !reqPub) && (target.pairingCode || target.qrToken)) {
        const cleanDigits = (target.pairingCode ?? '').replace(/[^0-9]/g, '');
        const normCode = cleanDigits.length === 8 ? `${cleanDigits.slice(0, 4)}-${cleanDigits.slice(4)}` : target.pairingCode;
        const matched = pendingSessions.find(
          (s) =>
            (target.qrToken && s.qr_token === target.qrToken.trim()) ||
            (normCode && s.pairing_code === normCode),
        );
        if (matched) {
          reqDevId = matched.requesting_device_id;
          reqPub = matched.requesting_pub_jwk;
        }
      }

      if (includeHistoryKeys && reqDevId && reqPub) {
        const [localCeks, localV1Keys] = await Promise.all([
          loadRememberedMessageCeks(user.id),
          loadRememberedV1ConversationKeys(user.id),
        ]);
        if (Object.keys(localCeks).length > 0 || Object.keys(localV1Keys).length > 0) {
          const bundle = await createEncryptedHistoryKeyBundle(e2eeKeys, reqDevId, reqPub, localCeks, localV1Keys);
          keySyncBundle = bundle as unknown as Record<string, unknown>;
        }
      }

      const { error } = await supabase.rpc('approve_device_link_session', {
        p_approving_device_id: deviceId,
        p_session_id: target.sessionId ?? null,
        p_pairing_code: target.pairingCode ?? null,
        p_qr_token: target.qrToken ?? null,
        p_encrypted_key_sync_bundle: keySyncBundle,
      });

      if (error) {
        emitFeedback('danger', error.message);
      } else {
        setPairingInput('');
        emitFeedback(
          'success',
          keySyncBundle
            ? 'Device successfully linked! Historical chat keys synced end-to-end via ECDH (zero private keys exposed).'
            : 'Device successfully linked and authorized for all future E2EE messages.',
        );
        await loadDevicesAndRequests();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEncryptedKeyBackup = async () => {
    if (!user?.id) return;
    if (backupSecret.trim().length < 8) {
      emitFeedback('danger', 'Recovery passphrase must be at least 8 characters long.');
      return;
    }
    if (backupSecret !== backupSecretConfirm) {
      emitFeedback('danger', 'Recovery passphrases do not match.');
      return;
    }
    setBackupBusy(true);
    try {
      const envelope = await createEncryptedKeyRecoveryBackup(user.id, backupSecret);
      const { error } = await supabase.from('user_key_backups').upsert(
        {
          user_id: user.id,
          ...envelope,
          created_by_device_id: deviceId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
      if (error) {
        emitFeedback('danger', `Could not save encrypted key backup: ${error.message}`);
      } else {
        await supabase.from('security_audit_events').insert({
          user_id: user.id,
          event_type: 'key_backup_saved',
          summary: `Encrypted key backup updated (${envelope.key_count} device keys, ${envelope.cek_count} message keys, PBKDF2-SHA-256 310k).`,
          device_label: devices.find((d) => d.id === deviceId)?.device_name ?? 'Current Device',
          metadata: { key_count: envelope.key_count, cek_count: envelope.cek_count, kdf_iterations: envelope.kdf_iterations },
        });
        setBackupSecret('');
        setBackupSecretConfirm('');
        emitFeedback(
          'success',
          `Encrypted Key Backup saved on-device & synced (${envelope.key_count} key version${envelope.key_count === 1 ? '' : 's'}, ${envelope.cek_count} message keys). Keep your recovery secret safe — ZUNIVO servers cannot read or reset it.`,
        );
        await loadDevicesAndRequests();
      }
    } catch (e) {
      emitFeedback('danger', e instanceof Error ? e.message : 'Failed to create encrypted key backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreEncryptedKeyBackup = async () => {
    if (!user?.id || !keyBackupRecord) return;
    if (restoreSecret.trim().length < 8) {
      emitFeedback('danger', 'Enter your recovery passphrase (at least 8 characters).');
      return;
    }
    setBackupBusy(true);
    try {
      const payload = await decryptAndVerifyKeyRecoveryBackup(keyBackupRecord, restoreSecret, user.id);
      const merged = await mergeRestoredKeyRecoveryBackup(user.id, payload);

      // Authorize this device on Supabase using the verified restored key fingerprint
      if (deviceId) {
        const { error: authErr } = await supabase.rpc('authorize_device_via_recovery_backup', {
          p_device_id: deviceId,
          p_restored_pub_jwk: merged.activeRestoredKey.publicJwk,
          p_restored_key_fingerprint: merged.activeRestoredKey.fingerprint,
          p_make_primary: promotePrimaryOnRestore,
        });
        if (authErr) {
          emitFeedback('danger', `Keys decrypted locally, but device authorization failed: ${authErr.message}`);
          setBackupBusy(false);
          return;
        }
      }

      setRestoreSecret('');
      await reloadE2eeIdentity();
      await loadDevicesAndRequests();
      emitFeedback(
        'success',
        `Previous key restored! Unlocked ${merged.restoredKeyCount} device key(s), ${merged.restoredCekCount} message key(s), and ${merged.restoredV1ConvCount} legacy conversation key(s). Historical chats are now readable.`,
      );
    } catch (e) {
      emitFeedback('danger', e instanceof Error ? e.message : 'Recovery unavailable — could not decrypt key backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRejectSession = async (sessionId: string) => {
    setBusy(true);
    const { error } = await supabase.rpc('reject_device_link_session', { p_session_id: sessionId });
    setBusy(false);
    if (error) emitFeedback('danger', error.message);
    else {
      emitFeedback('info', 'Pairing request rejected.');
      await loadDevicesAndRequests();
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    const isSelf = revokeTarget.id === deviceId;
    const { error } = await supabase.rpc('revoke_linked_device', { p_target_device_id: revokeTarget.id });
    setBusy(false);
    setRevokeTarget(null);
    if (error) {
      emitFeedback('danger', error.message);
      return;
    }
    emitFeedback('success', `Revoked "${revokeTarget.device_name}". Future E2EE messages & pushes will exclude this device.`);
    if (isSelf) {
      await signOutCurrent();
    } else {
      await loadDevicesAndRequests();
    }
  };

  const startQrScanner = async () => {
    setScannerStatus(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setScannerStatus('Camera access is unavailable in this browser. Paste the QR token or enter the 8-digit code below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      scanStreamRef.current = stream;
      setScannerOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });

      const BarcodeDetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
        };
      }).BarcodeDetector;

      if (!BarcodeDetectorCtor) {
        setScannerStatus('Camera active. Live QR auto-decode requires Chrome/Android BarcodeDetector — or enter the 8-digit code manually below.');
        return;
      }

      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      scanTimerRef.current = window.setInterval(async () => {
        if (!videoRef.current || videoRef.current.readyState < 2) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const hit = codes.find((c) => c.rawValue?.startsWith('zunivo-link:'));
          if (hit?.rawValue) {
            stopQrScanner();
            await approveSessionWithOptionalHistory({ qrToken: hit.rawValue });
          }
        } catch {
          // ignore transient frame read errors
        }
      }, 450);
    } catch {
      setScannerStatus('Camera permission denied or camera unavailable. Use the 8-digit numeric pairing code below.');
    }
  };

  const activeDevices = devices.filter((d) => !d.revoked_at && d.link_status === 'active');
  const pendingDevices = devices.filter((d) => !d.revoked_at && d.link_status === 'pending_approval');
  const revokedDevices = devices.filter((d) => Boolean(d.revoked_at) || d.link_status === 'revoked');
  const currentDevice = devices.find((d) => d.id === deviceId) ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Multi-Device E2EE Overview Banner */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={18} style={{ color: 'var(--status-success)' }} /> Linked Devices &amp; Encryption Recovery
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Every authorized device holds its own non-extractable ECDH P-256 keyring preserved across logout/login in secure on-device storage{isNativeAndroid() ? ' (Android Keystore + IndexedDB)' : ''}. Private keys and recovery passphrases never leave your device in plaintext.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {activeDevices.length > 1 && deviceLinkStatus === 'active' && (
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const count = await syncKeysToOwnActiveDevices();
                  setBusy(false);
                  if (count > 0) {
                    emitFeedback(
                      'success',
                      `Synced encrypted historical chat keys via ECDH to ${count} other active device${count === 1 ? '' : 's'}! Open Chats on that device to read synced history.`,
                    );
                  } else {
                    emitFeedback(
                      'info',
                      'No additional historical keys cached on this device yet. Open your older chats here first, then tap Sync Keys to Devices.',
                    );
                  }
                }}
              >
                <KeyRound size={13} /> Sync Keys to Devices
              </button>
            )}
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void loadDevicesAndRequests()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        {deviceLinkStatus === 'pending_approval' && (
          <div className="z-alert warning" style={{ fontSize: 'var(--text-xs)' }}>
            <KeyRound size={15} />
            <span style={{ flex: 1 }}>
              <strong>Waiting for approval from your trusted device.</strong> Generate a QR / 8-digit pairing code below and approve it on your Primary Device, or restore your Encrypted Key Backup if your previous device is unavailable.
            </span>
          </div>
        )}

        {currentDevice && (
          <div className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div style={{ width: 38, height: 38, borderRadius: 12, background: 'rgba(59,130,246,0.14)', color: 'var(--brand-cobalt-bright)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                {getPlatformIcon(currentDevice.platform)}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 'var(--text-sm)' }}>{currentDevice.device_name}</strong>
                  <span className="z-pill info">This Device</span>
                  {currentDevice.is_primary && currentDevice.link_status === 'active' && (
                    <span className="z-pill success">Primary Device</span>
                  )}
                  {currentDevice.link_status === 'pending_approval' && (
                    <span className="z-pill warning">Awaiting Approval</span>
                  )}
                  {!currentDevice.is_primary && currentDevice.link_status === 'active' && (
                    <span className="z-pill success">Device Successfully Linked</span>
                  )}
                </div>
                <div className="font-mono truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Key v{e2eeKeys?.keyVersion ?? currentDevice.key_version ?? 1} ({e2eeKeys?.keyringCount ?? 1} local key{(e2eeKeys?.keyringCount ?? 1) === 1 ? '' : 's'}) • {e2eeKeys?.fingerprint?.slice(0, 29) ?? currentDevice.e2ee_key_fingerprint?.slice(0, 29) ?? 'Active'}
                </div>
              </div>
            </div>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void signOutCurrent()}>
              <LogOut size={13} /> Log Out This Device
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} style={{ fontSize: 'var(--text-xs)' }}>
          <span style={{ flex: 1 }}>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {/* Pair & Approve Panel (QR Code + 8-Digit Numeric Code + Main Device Approval Queue) */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
            <QrCode size={16} style={{ color: 'var(--brand-cobalt-bright)' }} /> Link a Device (QR Scan or 8-Digit Code)
          </h4>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`z-btn z-btn-sm ${linkMode === 'approve' ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => setLinkMode('approve')}
            >
              Approve on Main Device
            </button>
            <button
              type="button"
              className={`z-btn z-btn-sm ${linkMode === 'request' ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => setLinkMode('request')}
            >
              Show QR / Pairing Code
            </button>
          </div>
        </div>

        {linkMode === 'approve' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={includeHistoryKeys}
                onChange={(e) => setIncludeHistoryKeys(e.target.checked)}
              />
              Sync recent chat decryption keys securely via ECDH when approving (encrypted specifically for the new device&apos;s public key)
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => (scannerOpen ? stopQrScanner() : void startQrScanner())}>
                <Camera size={14} /> {scannerOpen ? 'Close QR Scanner' : 'Scan Device QR Code'}
              </button>
              <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 210 }}>
                <input
                  className="z-input font-mono"
                  placeholder="Enter 8-digit code (e.g. 4829-1047) or QR token"
                  value={pairingInput}
                  onChange={(e) => setPairingInput(e.target.value)}
                />
                <button
                  type="button"
                  className="z-btn z-btn-primary z-btn-sm"
                  disabled={busy || pairingInput.trim().length < 8}
                  onClick={() => {
                    const val = pairingInput.trim();
                    if (val.startsWith('zunivo-link:')) {
                      void approveSessionWithOptionalHistory({ qrToken: val });
                    } else {
                      void approveSessionWithOptionalHistory({ pairingCode: val });
                    }
                  }}
                >
                  <Check size={14} /> Approve
                </button>
              </div>
            </div>

            {scannerStatus && (
              <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>
                {scannerStatus}
              </div>
            )}

            {scannerOpen && (
              <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ width: '100%', maxWidth: 340, maxHeight: 240, borderRadius: 12, background: '#000', objectFit: 'cover' }}
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Point camera at the QR code shown on your secondary ZUNIVO device.
                </div>
              </div>
            )}

            {/* Live Pending Approval Queue */}
            {pendingSessions.filter((s) => s.requesting_device_id !== deviceId).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--brand-cobalt-bright)' }}>
                  Pending Pairing Requests ({pendingSessions.filter((s) => s.requesting_device_id !== deviceId).length})
                </div>
                {pendingSessions
                  .filter((s) => s.requesting_device_id !== deviceId)
                  .map((req) => (
                    <div key={req.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                          {req.requesting_device_name} ({req.requesting_platform})
                        </div>
                        <div className="font-mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Code: {req.pairing_code} • Expires in {formatCountdown(req.expires_at, nowMs)}
                        </div>
                        {req.requesting_key_fingerprint && (
                          <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                            Key: {req.requesting_key_fingerprint.slice(0, 29)}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="z-btn z-btn-primary z-btn-sm"
                          disabled={busy}
                          onClick={() =>
                            void approveSessionWithOptionalHistory({
                              sessionId: req.id,
                              requestingDeviceId: req.requesting_device_id,
                              requestingPubJwk: req.requesting_pub_jwk,
                            })
                          }
                        >
                          <CheckCircle2 size={13} /> Approve
                        </button>
                        <button
                          type="button"
                          className="z-btn z-btn-danger z-btn-sm"
                          disabled={busy}
                          onClick={() => void handleRejectSession(req.id)}
                        >
                          <X size={13} /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center', padding: '8px 0' }}>
            {myActiveRequest ? (
              <>
                <QrCodeSvg value={myActiveRequest.qr_token} size={184} label="ZUNIVO Device Linking QR Code" />
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>8-Digit Pairing Code (expires in {formatCountdown(myActiveRequest.expires_at, nowMs)})</div>
                  <div className="font-mono" style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: '0.16em', marginTop: 2 }}>
                    {myActiveRequest.pairing_code}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(myActiveRequest.pairing_code);
                      emitFeedback('info', '8-digit pairing code copied.');
                    }}
                  >
                    <Copy size={13} /> Copy Code
                  </button>
                  <button type="button" className="z-btn z-btn-ghost z-btn-sm" disabled={busy} onClick={() => void handleCreateLinkRequest()}>
                    <RefreshCw size={13} /> Generate Fresh Code
                  </button>
                </div>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', maxWidth: 420 }}>
                  Open <strong>Settings → Linked Devices</strong> on your Primary Device, scan this QR code or enter the 8-digit code, and tap <strong>Approve</strong> to sync your device keys securely.
                </p>
              </>
            ) : (
              <>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', maxWidth: 440 }}>
                  Generate a time-limited QR code and 8-digit numeric code on this device, then approve it from your Primary ZUNIVO device to authorize and sync recent encrypted chat keys.
                </p>
                <button type="button" className="z-btn z-btn-primary" disabled={busy} onClick={() => void handleCreateLinkRequest()}>
                  <KeyRound size={15} /> {busy ? 'Generating...' : 'Generate QR & 8-Digit Pairing Code'}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Zero-Knowledge Encrypted Key Backup & Recovery */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={15} style={{ color: 'var(--brand-cobalt-bright)' }} /> Encrypted Key Backup &amp; Recovery
            </h4>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Protect your historical E2EE keys against phone loss or reinstall. Keys are encrypted strictly on your device using PBKDF2-SHA-256 (310,000 iterations) + AES-256-GCM + HMAC-SHA-256. ZUNIVO servers never see your passphrase or plaintext private keys.
            </p>
          </div>
          {keyBackupRecord ? (
            <span className="z-pill success">Backup Active ({keyBackupRecord.key_count} key{keyBackupRecord.key_count === 1 ? '' : 's'})</span>
          ) : (
            <span className="z-pill">No Cloud Backup Yet</span>
          )}
        </div>

        {keyBackupRecord && (
          <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div>
              <strong>Encrypted Backup Status:</strong> {keyBackupRecord.key_count} device key version(s) &amp; {keyBackupRecord.cek_count} message key(s) • Updated {new Date(keyBackupRecord.updated_at).toLocaleString()}
            </div>
            <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              Cipher: AES-256-GCM • KDF: {keyBackupRecord.kdf_algorithm} ({keyBackupRecord.kdf_iterations.toLocaleString()} iterations) • Integrity: HMAC-SHA-256
            </div>
          </div>
        )}

        <div className="z-grid-2" style={{ gap: 12 }}>
          {/* Save / Update Backup */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Upload size={13} /> {keyBackupRecord ? 'Update Encrypted Key Backup' : 'Create Encrypted Key Backup'}
            </div>
            <input
              type="password"
              className="z-input"
              placeholder="Recovery passphrase or key (8+ chars)"
              value={backupSecret}
              onChange={(e) => setBackupSecret(e.target.value)}
            />
            <input
              type="password"
              className="z-input"
              placeholder="Confirm recovery passphrase"
              value={backupSecretConfirm}
              onChange={(e) => setBackupSecretConfirm(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => {
                  const gen = generateStrongRecoveryKey();
                  setBackupSecret(gen);
                  setBackupSecretConfirm(gen);
                  void navigator.clipboard?.writeText(gen);
                  setCopiedRecoveryKey(true);
                  setTimeout(() => setCopiedRecoveryKey(false), 3000);
                  emitFeedback('info', 'Generated a 24-character recovery key and copied it to your clipboard. Save it in a password manager before saving your backup.');
                }}
              >
                {copiedRecoveryKey ? <Check size={13} /> : <Copy size={13} />} {copiedRecoveryKey ? 'Copied Recovery Key' : 'Generate Recovery Key'}
              </button>
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                disabled={backupBusy || backupSecret.trim().length < 8}
                onClick={() => void handleSaveEncryptedKeyBackup()}
              >
                <ShieldCheck size={13} /> {backupBusy ? 'Encrypting…' : 'Encrypt & Save Backup'}
              </button>
            </div>
          </div>

          {/* Restore Backup */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <KeyRound size={13} /> Restore Previous Device Keys
            </div>
            {keyBackupRecord ? (
              <>
                <input
                  type="password"
                  className="z-input"
                  placeholder="Enter your recovery passphrase / key"
                  value={restoreSecret}
                  onChange={(e) => setRestoreSecret(e.target.value)}
                />
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={promotePrimaryOnRestore}
                    onChange={(e) => setPromotePrimaryOnRestore(e.target.checked)}
                  />
                  Set this device as my new Primary Device (use if old phone was lost/reset)
                </label>
                <button
                  type="button"
                  className="z-btn z-btn-primary z-btn-sm"
                  disabled={backupBusy || restoreSecret.trim().length < 8}
                  onClick={() => void handleRestoreEncryptedKeyBackup()}
                >
                  <KeyRound size={13} /> {backupBusy ? 'Verifying & Restoring…' : 'Verify & Restore Keys'}
                </button>
              </>
            ) : (
              <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Recovery unavailable — no encrypted key backup exists for this account yet. Create a backup on a trusted device that holds your keys, or pair via QR/8-digit code above. Existing encrypted messages remain preserved intact.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Pending Approval Devices */}
      {pendingDevices.length > 0 && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>
            Waiting for Trusted Device Approval ({pendingDevices.length})
          </h4>
          {pendingDevices.map((d) => (
            <div key={d.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 'var(--text-sm)' }}>{d.device_name}</strong>
                  <span className="z-pill warning" style={{ fontSize: 10 }}>Pending Approval</span>
                  {d.id === deviceId && <span className="z-pill info" style={{ fontSize: 10 }}>Current</span>}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {d.platform} • Registered {new Date(d.created_at).toLocaleString()}
                </div>
              </div>
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={() => setRevokeTarget(d)}>
                <Trash2 size={13} /> Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Authorized Active Devices List */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h4 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>
            Authorized Devices ({activeDevices.length})
          </h4>
          <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={() => void signOutAllDevices()}>
            <Shield size={13} /> Log Out All Devices
          </button>
        </div>

        {loading ? (
          <LoadingBlock rows={2} />
        ) : activeDevices.length === 0 ? (
          <EmptyState icon={<Laptop size={26} />} title="No active devices registered" description="Sign in on Android or desktop to register your E2EE device identity." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {activeDevices.map((d) => {
              const isSelf = d.id === deviceId;
              return (
                <div key={d.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      {getPlatformIcon(d.platform)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 'var(--text-sm)' }}>{d.device_name}</strong>
                        {d.is_primary ? (
                          <span className="z-pill success" style={{ fontSize: 10 }}>Primary</span>
                        ) : (
                          <span className="z-pill" style={{ fontSize: 10 }}>Linked</span>
                        )}
                        {isSelf && <span className="z-pill info" style={{ fontSize: 10 }}>Current</span>}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {d.platform} • Last active {new Date(d.last_active_at).toLocaleString()}
                      </div>
                      {d.e2ee_key_fingerprint && (
                        <div className="font-mono truncate" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                          E2EE Key: {d.e2ee_key_fingerprint.slice(0, 29)}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="z-btn z-btn-danger z-btn-sm"
                    onClick={() => setRevokeTarget(d)}
                  >
                    <Trash2 size={13} /> {isSelf ? 'Revoke & Sign Out' : 'Revoke'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {revokedDevices.length > 0 && (
          <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)' }}>
            Revoked devices ({revokedDevices.length}): excluded from all new E2EE message envelopes and push notifications.
          </div>
        )}
      </div>

      {revokeTarget && (
        <ConfirmDialog
          open
          title={`Revoke "${revokeTarget.device_name}"?`}
          description="This device will be signed out and excluded from all future end-to-end encrypted messages and push notifications."
          confirmLabel="Revoke Device"
          danger
          busy={busy}
          onConfirm={() => void handleConfirmRevoke()}
          onCancel={() => setRevokeTarget(null)}
        />
      )}
    </div>
  );
};
