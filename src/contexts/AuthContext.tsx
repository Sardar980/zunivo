import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { getOrCreateDeviceIdentity, type DeviceIdentityKeys } from '../lib/e2ee';
import { getDeviceFingerprint, isNativeAndroid, listenAndroidDeepLinks, registerAndroidPushToken } from '../lib/nativeBridge';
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

  // Register Android custom-scheme deep link listener once (handles OAuth, Email Verification, and Password Reset)
  useEffect(() => {
    if (deepLinkListenerBoundRef.current) return;
    deepLinkListenerBoundRef.current = true;
    listenAndroidDeepLinks(async (url) => {
      try {
        const parsed = new URL(url);
        const path = `${parsed.host}${parsed.pathname}`.toLowerCase();
        const code = parsed.searchParams.get('code');
        const tokenHash = parsed.searchParams.get('token_hash');
        const type = parsed.searchParams.get('type');
        const isReset = path.includes('reset-password') || type === 'recovery';

        if (isReset) {
          const target = `/auth/reset-password${parsed.search}${parsed.hash}`;
          window.history.replaceState({}, document.title, target);
          window.location.assign(target);
          return;
        }
        if (code) {
          await supabase.auth.exchangeCodeForSession(code);
          return;
        }
        if (tokenHash && (type === 'signup' || type === 'email' || type === 'email_change')) {
          await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        }
      } catch {
        // ignore malformed deep link
      }
    });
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
      const deviceName = isNativeAndroid()
        ? 'ZUNIVO Android Device'
        : `${navigator.platform || 'Web'} Browser`;

      const { data: dev } = await supabase
        .from('user_devices')
        .upsert(
          {
            user_id: uid,
            device_fingerprint: fp,
            device_name: deviceName,
            platform,
            e2ee_identity_pub_jwk: keys.publicJwk,
            e2ee_key_fingerprint: keys.fingerprint,
            last_active_at: new Date().toISOString(),
            revoked_at: null,
          },
          { onConflict: 'user_id,device_fingerprint' },
        )
        .select('id')
        .maybeSingle();

      if (dev?.id) {
        setDeviceId(dev.id);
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
            .eq('device_id', dev.id)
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
                user_agent: (navigator.userAgent || '').slice(0, 240),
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
                device_id: dev.id,
                user_agent: (navigator.userAgent || '').slice(0, 240),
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

        await registerAndroidPushToken(async (fcmToken) => {
          await supabase.from('user_devices').update({ fcm_token: fcmToken }).eq('id', dev.id).eq('user_id', uid);
        });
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
      setUser(nextSession?.user ?? null);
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
    } catch {
      // ignore
    }
    await supabase.auth.signOut({ scope: 'local' });
  };

  const signOutAllDevices = async () => {
    const nowIso = new Date().toISOString();
    if (user?.id) {
      await Promise.all([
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
