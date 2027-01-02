import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import {
  bindDeviceIdToActiveKey,
  createEncryptedHistoryKeyBundle,
  decryptEncryptedHistoryKeyBundleV2,
  getOrCreateDeviceIdentity,
  loadRememberedMessageCeks,
  loadRememberedV1ConversationKeys,
  rememberMessageCek,
  rememberV1ConversationKey,
  type DeviceIdentityKeys,
  type EncryptedHistorySyncBundle,
} from '../lib/e2ee';
import {
  consumePendingNativeAndroidState,
  getDeviceFingerprint,
  isNativeAndroid,
  listenAndroidAppState,
  listenAndroidDeepLinks,
  parseZunivoDeepLink,
  registerAndroidPushToken,
} from '../lib/nativeBridge';
import type { Profile } from '../types/database';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  deviceId: string | null;
  deviceLinkStatus: 'active' | 'pending_approval' | 'revoked' | null;
  isPrimaryDevice: boolean;
  e2eeKeys: DeviceIdentityKeys | null;
  e2eeReady: boolean;
  keySyncVersion: number;
  loading: boolean;
  isOnline: boolean;
  refreshProfile: () => Promise<void>;
  reloadE2eeIdentity: () => Promise<void>;
  syncKeysToOwnActiveDevices: () => Promise<number>;
  signOutCurrent: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  profile: null,
  deviceId: null,
  deviceLinkStatus: null,
  isPrimaryDevice: false,
  e2eeKeys: null,
  e2eeReady: false,
  keySyncVersion: 0,
  loading: true,
  isOnline: true,
  refreshProfile: async () => {},
  reloadE2eeIdentity: async () => {},
  syncKeysToOwnActiveDevices: async () => 0,
  signOutCurrent: async () => {},
  signOutAllDevices: async () => {},
});

const SESSION_ROW_KEY = 'zunivo.auth.session_row_id';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [deviceLinkStatus, setDeviceLinkStatus] = useState<'active' | 'pending_approval' | 'revoked' | null>(null);
  const [isPrimaryDevice, setIsPrimaryDevice] = useState(false);
  const [e2eeKeys, setE2eeKeys] = useState<DeviceIdentityKeys | null>(null);
  const [e2eeReady, setE2eeReady] = useState(false);
  const [keySyncVersion, setKeySyncVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const sessionRowIdRef = useRef<string | null>(
    typeof window !== 'undefined' ? sessionStorage.getItem(SESSION_ROW_KEY) : null,
  );
  const syncedUidRef = useRef<string | null>(null);
  const deepLinkListenerBoundRef = useRef(false);
  const deviceIdRef = useRef<string | null>(null);
  const e2eeKeysRef = useRef<DeviceIdentityKeys | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Register Android custom-scheme & App Link listener once (cold-start + warm OAuth, Email Verify, Password Reset, and in-app routes)
  useEffect(() => {
    if (deepLinkListenerBoundRef.current) return;
    deepLinkListenerBoundRef.current = true;
    let dispose: (() => void) | undefined;

    void listenAndroidDeepLinks(async (url) => {
      try {
        const parsed = parseZunivoDeepLink(url);
        if (parsed.kind === 'ignored') return;

        if (parsed.kind === 'auth_reset' && parsed.routePath) {
          window.history.replaceState({}, document.title, parsed.routePath);
          window.location.assign(parsed.routePath);
          return;
        }
        if (parsed.kind === 'auth_error') {
          const target = `/auth/callback${parsed.errorQuery || ''}`;
          window.history.replaceState({}, document.title, target);
          window.location.assign(target);
          return;
        }
        if (parsed.kind === 'auth_code' && parsed.code) {
          await supabase.auth.exchangeCodeForSession(parsed.code);
          return;
        }
        if (parsed.kind === 'auth_tokens' && parsed.accessToken && parsed.refreshToken) {
          await supabase.auth.setSession({
            access_token: parsed.accessToken,
            refresh_token: parsed.refreshToken,
          });
          return;
        }
        if (parsed.kind === 'auth_otp' && parsed.tokenHash && parsed.otpType) {
          await supabase.auth.verifyOtp({ token_hash: parsed.tokenHash, type: parsed.otpType });
          return;
        }
        if (parsed.kind === 'route' && parsed.routePath && parsed.routePath.startsWith('/')) {
          window.history.pushState({}, document.title, parsed.routePath);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      } catch {
        // ignore malformed deep link
      }
    }).then((cleanup) => {
      dispose = cleanup;
    });

    return () => {
      dispose?.();
    };
  }, []);

  const consumeApprovedKeyBundles = useCallback(
    async (uid: string, devId: string, keys: DeviceIdentityKeys): Promise<boolean> => {
      const [{ data: bundles }, { data: packets }] = await Promise.all([
        supabase
          .from('device_link_sessions')
          .select('id, encrypted_key_sync_bundle')
          .eq('user_id', uid)
          .eq('requesting_device_id', devId)
          .eq('status', 'approved')
          .not('encrypted_key_sync_bundle', 'is', null)
          .order('updated_at', { ascending: false })
          .limit(5),
        supabase
          .from('device_key_sync_packets')
          .select('id, encrypted_bundle')
          .eq('user_id', uid)
          .eq('target_device_id', devId)
          .is('consumed_at', null)
          .order('updated_at', { ascending: false })
          .limit(10),
      ]);

      let importedAny = false;
      const allKeyCandidates = keys.historicalKeys?.length
        ? keys.historicalKeys.map((k) => k.privateKey)
        : [keys.privateKey];

      const tryDecryptAndStore = async (rawBundle: EncryptedHistorySyncBundle): Promise<boolean> => {
        for (const privKey of allKeyCandidates) {
          const dec = await decryptEncryptedHistoryKeyBundleV2(privKey, devId, rawBundle);
          if (dec) {
            for (const [mid, cek] of Object.entries(dec.ceks)) {
              await rememberMessageCek(uid, mid, cek);
            }
            for (const [tag, rawKey] of Object.entries(dec.v1ConvKeys)) {
              const convPart = tag.split(':')[0];
              if (convPart && rawKey) {
                await rememberV1ConversationKey(uid, convPart, null, rawKey);
              }
            }
            return true;
          }
        }
        return false;
      };

      for (const row of bundles ?? []) {
        const ok = await tryDecryptAndStore(row.encrypted_key_sync_bundle as unknown as EncryptedHistorySyncBundle);
        if (ok) {
          await supabase
            .from('device_link_sessions')
            .update({ status: 'completed', updated_at: new Date().toISOString() })
            .eq('id', row.id);
          importedAny = true;
        }
      }

      for (const pkt of packets ?? []) {
        const ok = await tryDecryptAndStore(pkt.encrypted_bundle as unknown as EncryptedHistorySyncBundle);
        if (ok) {
          await supabase
            .from('device_key_sync_packets')
            .update({ consumed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', pkt.id);
          importedAny = true;
        }
      }

      if (importedAny) {
        setKeySyncVersion((v) => v + 1);
      }
      return importedAny;
    },
    [],
  );

  /**
   * Pushes locally held v2 message CEKs & derived v1 conversation keys via ECDH P-256 + AES-256-GCM
   * to all OTHER active, non-revoked devices belonging to the same account (zero private keys leave this device).
   */
  const syncKeysToOwnActiveDevicesInternal = useCallback(
    async (uid: string, myDevId: string, myKeys: DeviceIdentityKeys): Promise<number> => {
      try {
        const [ceks, v1Keys, { data: siblingDevs }] = await Promise.all([
          loadRememberedMessageCeks(uid),
          loadRememberedV1ConversationKeys(uid),
          supabase
            .from('user_devices')
            .select('id, e2ee_identity_pub_jwk')
            .eq('user_id', uid)
            .eq('link_status', 'active')
            .is('revoked_at', null)
            .neq('id', myDevId),
        ]);

        const totalKeys = Object.keys(ceks).length + Object.keys(v1Keys).length;
        if (totalKeys === 0 || !siblingDevs?.length) return 0;

        let syncedDevices = 0;
        for (const sib of siblingDevs) {
          const pub = sib.e2ee_identity_pub_jwk as JsonWebKey | null;
          if (!sib.id || !pub?.x || !pub?.y) continue;
          const bundle = await createEncryptedHistoryKeyBundle(myKeys, sib.id, pub, ceks, v1Keys);
          const { error } = await supabase.from('device_key_sync_packets').upsert(
            {
              user_id: uid,
              source_device_id: myDevId,
              target_device_id: sib.id,
              encrypted_bundle: bundle as unknown as Record<string, unknown>,
              key_count: totalKeys,
              consumed_at: null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'source_device_id,target_device_id' },
          );
          if (!error) syncedDevices += 1;
        }
        return syncedDevices;
      } catch {
        return 0;
      }
    },
    [],
  );

  const syncKeysToOwnActiveDevices = useCallback(async (): Promise<number> => {
    const uid = user?.id;
    const devId = deviceIdRef.current;
    const keys = e2eeKeysRef.current;
    if (!uid || !devId || !keys) return 0;
    return syncKeysToOwnActiveDevicesInternal(uid, devId, keys);
  }, [user?.id, syncKeysToOwnActiveDevicesInternal]);

  const syncDeviceAndKeys = useCallback(async (uid: string) => {
    setE2eeReady(false);
    try {
      const keys = await getOrCreateDeviceIdentity(uid);
      e2eeKeysRef.current = keys;
      setE2eeKeys(keys);
      const fp = await getDeviceFingerprint();
      const platform = isNativeAndroid()
        ? 'android'
        : window.innerWidth >= 1024
          ? 'desktop_web'
          : window.innerWidth >= 640
            ? 'tablet_web'
            : 'web';
      const ua = navigator.userAgent || '';
      const deviceName = isNativeAndroid()
        ? 'ZUNIVO Android Device'
        : /Macintosh|Mac OS/i.test(ua)
          ? 'Mac Browser'
          : /Windows/i.test(ua)
            ? 'Windows Browser'
            : /Linux/i.test(ua)
              ? 'Linux Browser'
              : `${navigator.platform || 'Web'} Browser`;

      const { data: dev } = await supabase.rpc('register_current_device', {
        p_device_fingerprint: fp,
        p_device_name: deviceName,
        p_platform: platform,
        p_e2ee_pub_jwk: keys.publicJwk,
        p_e2ee_fingerprint: keys.fingerprint,
      });

      const devRec = dev as {
        id?: string;
        link_status?: 'active' | 'pending_approval' | 'revoked';
        is_primary?: boolean;
        revoked_at?: string | null;
      } | null;
      const devId = devRec?.id ?? null;

      if (devId) {
        deviceIdRef.current = devId;
        setDeviceId(devId);
        const resolvedStatus: 'active' | 'pending_approval' | 'revoked' =
          devRec?.revoked_at || devRec?.link_status === 'revoked'
            ? 'revoked'
            : devRec?.link_status === 'pending_approval'
              ? 'pending_approval'
              : 'active';
        setDeviceLinkStatus(resolvedStatus);
        setIsPrimaryDevice(Boolean(devRec?.is_primary) && resolvedStatus === 'active');

        await bindDeviceIdToActiveKey(uid, devId, fp);
        // Reload hydrated keyring so historicalKeys carries the bound deviceId
        const boundKeys = await getOrCreateDeviceIdentity(uid);
        e2eeKeysRef.current = boundKeys;
        setE2eeKeys(boundKeys);

        // Consume any ECDH-encrypted history key bundles delivered by Primary or sibling active devices before marking ready
        await consumeApprovedKeyBundles(uid, devId, boundKeys);
        setE2eeReady(true);
        setKeySyncVersion((v) => v + 1);
        if (resolvedStatus === 'active') {
          void syncKeysToOwnActiveDevicesInternal(uid, devId, boundKeys);
        }

        const nowIso = new Date().toISOString();

        // Deduplicate user_sessions per browser tab/login instead of inserting a new row on every token refresh
        if (sessionRowIdRef.current && syncedUidRef.current === uid) {
          await supabase
            .from('user_sessions')
            .update({ is_current: true, last_seen_at: nowIso, revoked_at: null })
            .eq('id', sessionRowIdRef.current)
            .eq('user_id', uid);
        } else {
          const { data: existingSession } = await supabase
            .from('user_sessions')
            .select('id')
            .eq('user_id', uid)
            .eq('device_id', devId)
            .is('revoked_at', null)
            .order('last_seen_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (existingSession?.id) {
            sessionRowIdRef.current = existingSession.id;
            sessionStorage.setItem(SESSION_ROW_KEY, existingSession.id);
            await supabase
              .from('user_sessions')
              .update({
                user_agent: ua.slice(0, 240),
                is_current: true,
                last_seen_at: nowIso,
              })
              .eq('id', existingSession.id)
              .eq('user_id', uid);
          } else {
            const { data: createdSession } = await supabase
              .from('user_sessions')
              .insert({
                user_id: uid,
                device_id: devId,
                user_agent: ua.slice(0, 240),
                is_current: true,
                last_seen_at: nowIso,
              })
              .select('id')
              .maybeSingle();
            if (createdSession?.id) {
              sessionRowIdRef.current = createdSession.id;
              sessionStorage.setItem(SESSION_ROW_KEY, createdSession.id);
            }
          }
          syncedUidRef.current = uid;
        }

        await registerAndroidPushToken(
          async (fcmToken) => {
            await supabase.rpc('register_push_token', {
              p_device_fingerprint: fp,
              p_fcm_token: fcmToken,
              p_platform: 'android',
              p_device_name: deviceName,
              p_app_version: '4.1.0',
            });
          },
          (deepLinkPath) => {
            if (deepLinkPath.startsWith('/')) {
              window.history.pushState({}, document.title, deepLinkPath);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }
          },
        );
      } else {
        setE2eeReady(true);
      }
    } catch {
      // Non-blocking in constrained environments
      setE2eeReady(true);
    }
  }, [consumeApprovedKeyBundles]);

  const reloadE2eeIdentity = useCallback(async () => {
    if (!user?.id) return;
    await syncDeviceAndKeys(user.id);
  }, [user?.id, syncDeviceAndKeys]);

  const fetchProfile = useCallback(async (uid: string) => {
    const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (data) {
      setProfile(data as Profile);
      await supabase
        .from('profiles')
        .update({ is_online: true, last_seen_at: new Date().toISOString() })
        .eq('id', uid);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user?.id) await fetchProfile(user.id);
  }, [user, fetchProfile]);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setUser(data.session?.user ?? null);
      setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      // Avoid replacing `user` object reference on silent TOKEN_REFRESHED when uid is unchanged
      // (prevents unnecessary React re-renders, chat reloads & Realtime resubscriptions on app resume!)
      setUser((prev) => {
        const nextUser = nextSession?.user ?? null;
        if (prev && nextUser && prev.id === nextUser.id && event === 'TOKEN_REFRESHED') {
          return prev;
        }
        return nextUser;
      });
      setLoading(false);

      if (event === 'PASSWORD_RECOVERY' && typeof window !== 'undefined' && window.location.pathname !== '/auth/reset-password') {
        window.history.replaceState({}, document.title, '/auth/reset-password');
        window.location.assign('/auth/reset-password');
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  // Sync Android app foreground/background lifecycle for accurate presence, fresh sessions, refreshed FCM tokens & declined calls
  useEffect(() => {
    const uid = user?.id;
    if (!uid || !isNativeAndroid()) return;
    let dispose: (() => void) | undefined;

    const syncPendingNative = async () => {
      const pending = await consumePendingNativeAndroidState();
      if (pending.refreshedFcmToken) {
        const fp = await getDeviceFingerprint();
        await supabase.rpc('register_push_token', {
          p_device_fingerprint: fp,
          p_fcm_token: pending.refreshedFcmToken,
          p_platform: 'android',
          p_device_name: 'ZUNIVO Android Device',
          p_app_version: '4.1.0',
        });
      }
      if (pending.declinedCallId) {
        await supabase.rpc('update_call_status', {
          p_call_id: pending.declinedCallId,
          p_status: 'declined',
        });
      }
    };

    void syncPendingNative();
    void listenAndroidAppState(async (isActive) => {
      try {
        const nowIso = new Date().toISOString();
        await supabase
          .from('profiles')
          .update({ is_online: isActive, last_seen_at: nowIso })
          .eq('id', uid);
        if (isActive) {
          await supabase.auth.getSession();
          await syncPendingNative();
          window.dispatchEvent(new CustomEvent('zunivo:app-resumed'));
        }
      } catch {
        // ignore transient offline errors on resume
      }
    }).then((cleanup) => {
      dispose = cleanup;
    });

    return () => {
      dispose?.();
    };
  }, [user?.id]);

  // Run profile fetch and device/session sync outside onAuthStateChange to avoid Supabase-js v2 auth lock deadlocks
  useEffect(() => {
    const uid = user?.id;
    if (!uid) {
      setProfile(null);
      setDeviceId(null);
      setDeviceLinkStatus(null);
      setIsPrimaryDevice(false);
      setE2eeKeys(null);
      setE2eeReady(false);
      deviceIdRef.current = null;
      e2eeKeysRef.current = null;
      syncedUidRef.current = null;
      sessionRowIdRef.current = null;
      try {
        sessionStorage.removeItem(SESSION_ROW_KEY);
      } catch {
        // ignore
      }
      return;
    }

    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await Promise.all([fetchProfile(uid), syncDeviceAndKeys(uid)]);
    })();

    // Realtime listener: reacts instantaneously when Primary Device approves linking + delivers ECDH key bundle,
    // OR when Primary Device remotely revokes this device.
    const ch = supabase
      .channel(`auth-device-sync:${uid}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'device_link_sessions', filter: `user_id=eq.${uid}` },
        async (payload) => {
          const row = payload.new as {
            status?: string;
            requesting_device_id?: string | null;
            encrypted_key_sync_bundle?: unknown;
          };
          const myDevId = deviceIdRef.current;
          const myKeys = e2eeKeysRef.current;
          if (!myDevId || !myKeys) return;
          if (row.requesting_device_id === myDevId && row.status === 'approved') {
            setDeviceLinkStatus('active');
            await consumeApprovedKeyBundles(uid, myDevId, myKeys);
            setKeySyncVersion((v) => v + 1);
          }
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'device_key_sync_packets', filter: `user_id=eq.${uid}` },
        async (payload) => {
          const row = payload.new as { target_device_id?: string | null; consumed_at?: string | null };
          const myDevId = deviceIdRef.current;
          const myKeys = e2eeKeysRef.current;
          if (!myDevId || !myKeys) return;
          if (row.target_device_id === myDevId && !row.consumed_at) {
            await consumeApprovedKeyBundles(uid, myDevId, myKeys);
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'user_devices', filter: `user_id=eq.${uid}` },
        (payload) => {
          const row = payload.new as {
            id?: string;
            link_status?: 'active' | 'pending_approval' | 'revoked';
            is_primary?: boolean;
            revoked_at?: string | null;
          };
          if (!row.id || row.id !== deviceIdRef.current) return;
          if (row.revoked_at || row.link_status === 'revoked') {
            setDeviceLinkStatus('revoked');
            setIsPrimaryDevice(false);
            // Enforce remote revocation immediately on this device
            void supabase.auth.signOut({ scope: 'local' });
          } else if (row.link_status === 'active') {
            setDeviceLinkStatus('active');
            setIsPrimaryDevice(Boolean(row.is_primary));
            setKeySyncVersion((v) => v + 1);
          }
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(ch);
    };
  }, [user?.id, fetchProfile, syncDeviceAndKeys, consumeApprovedKeyBundles]);

  const signOutCurrent = async () => {
    const nowIso = new Date().toISOString();
    if (user?.id) {
      try {
        const fp = await getDeviceFingerprint();
        await supabase.rpc('unregister_push_token', { p_device_fingerprint: fp });
      } catch {
        // ignore push cleanup errors on logout
      }
      if (sessionRowIdRef.current) {
        await supabase
          .from('user_sessions')
          .update({ is_current: false, revoked_at: nowIso })
          .eq('id', sessionRowIdRef.current)
          .eq('user_id', user.id);
      } else if (deviceId) {
        await supabase
          .from('user_sessions')
          .update({ is_current: false, revoked_at: nowIso })
          .eq('device_id', deviceId)
          .eq('user_id', user.id)
          .is('revoked_at', null);
      }
      await supabase
        .from('profiles')
        .update({ is_online: false, last_seen_at: nowIso })
        .eq('id', user.id);
    }
    sessionRowIdRef.current = null;
    syncedUidRef.current = null;
    // IMPORTANT: NEVER delete local E2EE keys, Android Keystore vault, or device_fingerprint on normal logout!
    // Re-logging in on this device preserves its identity key so historical messages remain readable.
    try {
      sessionStorage.removeItem(SESSION_ROW_KEY);
      localStorage.removeItem('zunivo_v3_last_route');
    } catch {
      // ignore
    }
    await supabase.auth.signOut({ scope: 'local' });
  };

  const signOutAllDevices = async () => {
    const nowIso = new Date().toISOString();
    if (user?.id) {
      // Revoke all active sessions AND all *other* linked devices while preserving this primary device's
      // key identity so re-logging in on this device keeps historical E2EE messages readable.
      const revokeOtherDevices = deviceId
        ? supabase
            .from('user_devices')
            .update({ revoked_at: nowIso, link_status: 'revoked', is_trusted: false, fcm_token: null })
            .eq('user_id', user.id)
            .neq('id', deviceId)
        : Promise.resolve();

      await Promise.all([
        supabase.rpc('unregister_push_token', { p_device_fingerprint: '' }),
        supabase
          .from('user_sessions')
          .update({ is_current: false, revoked_at: nowIso })
          .eq('user_id', user.id)
          .is('revoked_at', null),
        revokeOtherDevices,
        supabase
          .from('profiles')
          .update({ is_online: false, last_seen_at: nowIso })
          .eq('id', user.id),
      ]);
    }
    sessionRowIdRef.current = null;
    syncedUidRef.current = null;
    try {
      sessionStorage.removeItem(SESSION_ROW_KEY);
    } catch {
      // ignore
    }
    await supabase.auth.signOut({ scope: 'global' });
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        deviceId,
        deviceLinkStatus,
        isPrimaryDevice,
        e2eeKeys,
        e2eeReady,
        keySyncVersion,
        loading,
        isOnline,
        refreshProfile,
        reloadE2eeIdentity,
        syncKeysToOwnActiveDevices,
        signOutCurrent,
        signOutAllDevices,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
