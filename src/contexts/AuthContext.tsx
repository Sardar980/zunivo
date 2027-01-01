import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { getOrCreateDeviceIdentity, type DeviceIdentityKeys } from '../lib/e2ee';
import { getDeviceFingerprint, isNativeAndroid } from '../lib/nativeBridge';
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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [e2eeKeys, setE2eeKeys] = useState<DeviceIdentityKeys | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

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
        await supabase.from('user_sessions').insert({
          user_id: uid,
          device_id: dev.id,
          user_agent: (navigator.userAgent || '').slice(0, 240),
          is_current: true,
          last_seen_at: new Date().toISOString(),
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
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      setUser(data.session?.user ?? null);
      if (data.session?.user) {
        await Promise.all([
          fetchProfile(data.session.user.id),
          syncDeviceAndKeys(data.session.user.id),
        ]);
      }
      if (active) setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        await Promise.all([
          fetchProfile(nextSession.user.id),
          syncDeviceAndKeys(nextSession.user.id),
        ]);
      } else {
        setProfile(null);
        setDeviceId(null);
        setE2eeKeys(null);
      }
      if (active) setLoading(false);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [fetchProfile, syncDeviceAndKeys]);

  const signOutCurrent = async () => {
    if (user?.id) {
      await supabase
        .from('profiles')
        .update({ is_online: false, last_seen_at: new Date().toISOString() })
        .eq('id', user.id);
    }
    await supabase.auth.signOut({ scope: 'local' });
  };

  const signOutAllDevices = async () => {
    if (user?.id) {
      await supabase
        .from('user_devices')
        .update({ revoked_at: new Date().toISOString() })
        .eq('user_id', user.id);
      await supabase
        .from('profiles')
        .update({ is_online: false, last_seen_at: new Date().toISOString() })
        .eq('id', user.id);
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
