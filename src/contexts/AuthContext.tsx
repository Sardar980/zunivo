import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { getOrCreateDeviceIdentity, type DeviceIdentityKeys } from '../lib/e2ee';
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
  e2eeKeys: DeviceIdentityKeys | null;
  loading: boolean;
  isOnline: boolean;
  refreshProfile: () => Promise<void>;
  signOutCurrent: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  profile: null,
  deviceId: null,
  e2eeKeys: null,
  loading: true,
  isOnline: true,
  refreshProfile: async () => {},
  signOutCurrent: async () => {},
  signOutAllDevices: async () => {},
});

const SESSION_ROW_KEY = 'zunivo.auth.session_row_id';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [e2eeKeys, setE2eeKeys] = useState<DeviceIdentityKeys | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const sessionRowIdRef = useRef<string | null>(
    typeof window !== 'undefined' ? sessionStorage.getItem(SESSION_ROW_KEY) : null,
  );
  const syncedUidRef = useRef<string | null>(null);
  const deepLinkListenerBoundRef = useRef(false);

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

  const syncDeviceAndKeys = useCallback(async (uid: string) => {
    try {
      const keys = await getOrCreateDeviceIdentity(uid);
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

      const devId = (dev as { id?: string } | null)?.id ?? null;
      if (devId) {
        setDeviceId(devId);
        const nowIso = new Date().toISOString();

        // Check if Primary Device approved a link session with an ECDH-encrypted recent history key bundle for this device
        void supabase
          .from('device_link_sessions')
          .select('id, encrypted_key_sync_bundle')
          .eq('user_id', uid)
          .eq('requesting_device_id', devId)
          .eq('status', 'approved')
          .not('encrypted_key_sync_bundle', 'is', null)
          .order('updated_at', { ascending: false })
          .limit(3)
          .then(async ({ data: bundles }) => {
            if (!bundles?.length) return;
            const { decryptEncryptedHistoryKeyBundle, rememberMessageCek } = await import('../lib/e2ee');
            for (const row of bundles) {
              const dec = await decryptEncryptedHistoryKeyBundle(
                keys.privateKey,
                devId,
                row.encrypted_key_sync_bundle as never,
              );
              if (dec) {
                for (const [mid, cek] of Object.entries(dec)) {
                  await rememberMessageCek(uid, mid, cek);
                }
                await supabase
                  .from('device_link_sessions')
                  .update({ status: 'completed', updated_at: new Date().toISOString() })
                  .eq('id', row.id);
              }
            }
          });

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
              p_app_version: '3.1.0',
            });
          },
          (deepLinkPath) => {
            if (deepLinkPath.startsWith('/')) {
              window.history.pushState({}, document.title, deepLinkPath);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }
          },
        );
      }
    } catch {
      // Non-blocking in constrained environments
    }
  }, []);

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
          p_app_version: '3.1.0',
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
      setE2eeKeys(null);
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

    return () => {
      cancelled = true;
    };
  }, [user?.id, fetchProfile, syncDeviceAndKeys]);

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
      await Promise.all([
        supabase.rpc('unregister_push_token', { p_device_fingerprint: '' }),
        supabase
          .from('user_sessions')
          .update({ is_current: false, revoked_at: nowIso })
          .eq('user_id', user.id)
          .is('revoked_at', null),
        supabase
          .from('user_devices')
          .update({ revoked_at: nowIso })
          .eq('user_id', user.id),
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
        e2eeKeys,
        loading,
        isOnline,
        refreshProfile,
        signOutCurrent,
        signOutAllDevices,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
