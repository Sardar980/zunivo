import { Capacitor, registerPlugin } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

interface ZunivoNativePluginInterface {
  saveSecureValue(options: { key: string; value: string }): Promise<{ saved: boolean }>;
  getSecureValue(options: { key: string }): Promise<{ value: string | null }>;
  startCallForegroundService(options: { title: string; roomCode: string; isVideo: boolean }): Promise<{ started: boolean }>;
  stopCallForegroundService(): Promise<{ stopped: boolean }>;
  getDeviceCapabilities(): Promise<{
    platform: string;
    sdkInt: number;
    manufacturer: string;
    model: string;
    isTablet: boolean;
  }>;
  getPendingShareIntent(): Promise<{ text?: string; uri?: string; mimeType?: string }>;
  openNotificationSettings(): Promise<{ opened: boolean }>;
  getNotificationPermissionStatus(): Promise<{ systemEnabled: boolean; runtimeGranted: boolean; sdkInt: number }>;
  setActiveConversation(options: { conversationId: string }): Promise<{ ok: boolean }>;
  dismissCallNotification(options: { callId: string }): Promise<{ ok: boolean }>;
  consumePendingNativeState(): Promise<{ refreshedFcmToken: string | null; declinedCallId: string | null }>;
  requestAndroidScreenCapture(): Promise<{
    granted: boolean;
    serviceStarted?: boolean;
    streamingNativeFrames?: boolean;
    singleAppPickerSupported?: boolean;
    alreadyRunning?: boolean;
    sdkInt?: number;
    reason?: string;
  }>;
  pauseAndroidScreenCapture(): Promise<{ paused: boolean }>;
  resumeAndroidScreenCapture(): Promise<{ paused: boolean }>;
  stopAndroidScreenCapture(): Promise<{ stopped: boolean }>;
  addListener(
    eventName: 'androidScreenFrame',
    listenerFunc: (data: { jpegBase64: string; width: number; height: number; ts: number }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'androidScreenShareState',
    listenerFunc: (data: { state: string; reason?: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const ZunivoNative = registerPlugin<ZunivoNativePluginInterface>('ZunivoNative');

let pushListenersBound = false;

export const isNativeAndroid = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export interface ParsedDeepLink {
  kind: 'auth_code' | 'auth_tokens' | 'auth_otp' | 'auth_reset' | 'auth_error' | 'route' | 'ignored';
  code?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenHash?: string;
  otpType?: 'signup' | 'email' | 'email_change';
  routePath?: string;
  errorQuery?: string;
}

/**
 * Pure parser for ZUNIVO custom scheme (`zunivo://...`) and verified HTTPS App Links (`https://zunivo-lake.vercel.app/...`).
 */
export function parseZunivoDeepLink(rawUrl: string): ParsedDeepLink {
  try {
    const parsed = new URL(rawUrl);
    const scheme = parsed.protocol.replace(':', '').toLowerCase();
    const isCustomScheme = scheme === 'zunivo';
    const isVerifiedHost = scheme === 'https' && parsed.hostname.toLowerCase() === 'zunivo-lake.vercel.app';
    if (!isCustomScheme && !isVerifiedHost) {
      return { kind: 'ignored' };
    }

    const fullPath = isCustomScheme
      ? `/${[parsed.host, parsed.pathname.replace(/^\/+/, '')].filter(Boolean).join('/')}`
      : parsed.pathname || '/';
    const normalizedPath = fullPath.replace(/\/+/g, '/');
    const lowerPath = normalizedPath.toLowerCase();

    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    const type = parsed.searchParams.get('type') || hashParams.get('type') || '';
    const errDesc =
      parsed.searchParams.get('error_description') ||
      hashParams.get('error_description') ||
      parsed.searchParams.get('error') ||
      hashParams.get('error');

    if (lowerPath.includes('reset-password') || type === 'recovery') {
      return {
        kind: 'auth_reset',
        routePath: `/auth/reset-password${parsed.search}${parsed.hash}`,
      };
    }

    if (errDesc) {
      return {
        kind: 'auth_error',
        errorQuery: parsed.search || `?error_description=${encodeURIComponent(errDesc)}`,
      };
    }

    const code = parsed.searchParams.get('code');
    if (code) {
      return { kind: 'auth_code', code };
    }

    const accessToken = hashParams.get('access_token') || parsed.searchParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token') || parsed.searchParams.get('refresh_token');
    if (accessToken && refreshToken) {
      return { kind: 'auth_tokens', accessToken, refreshToken };
    }

    const tokenHash = parsed.searchParams.get('token_hash');
    if (tokenHash && (type === 'signup' || type === 'email' || type === 'email_change')) {
      return { kind: 'auth_otp', tokenHash, otpType: type };
    }

    if (normalizedPath && !lowerPath.startsWith('/auth/callback')) {
      return {
        kind: 'route',
        routePath: `${normalizedPath}${parsed.search}`,
      };
    }

    return { kind: 'ignored' };
  } catch {
    return { kind: 'ignored' };
  }
}

export async function triggerHaptic(light = true): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.impact({ style: light ? ImpactStyle.Light : ImpactStyle.Medium });
    }
  } catch {
    // Web fallback no-op
  }
}

export async function shareViaNativeSheet(params: {
  title: string;
  text: string;
  url?: string;
}): Promise<{ shared: boolean; method: 'capacitor_android' | 'web_share_api' | 'clipboard_fallback'; error?: string }> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({
        title: params.title,
        text: params.text,
        url: params.url,
        dialogTitle: 'Share from ZUNIVO',
      });
      return { shared: true, method: 'capacitor_android' };
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return { shared: true, method: 'web_share_api' };
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText([params.text, params.url].filter(Boolean).join('\n'));
      return { shared: true, method: 'clipboard_fallback' };
    }
    return { shared: false, method: 'clipboard_fallback', error: 'Share API unavailable in this browser.' };
  } catch (err) {
    return {
      shared: false,
      method: Capacitor.isNativePlatform() ? 'capacitor_android' : 'web_share_api',
      error: err instanceof Error ? err.message : 'Share canceled',
    };
  }
}

export async function startAndroidCallService(title: string, roomCode: string, isVideo: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await ZunivoNative.startCallForegroundService({ title, roomCode, isVideo });
    return res.started;
  } catch {
    return false;
  }
}

export async function stopAndroidCallService(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.stopCallForegroundService();
  } catch {
    // ignore
  }
}

export async function saveNativeSecureValue(key: string, value: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await ZunivoNative.saveSecureValue({ key, value });
    return Boolean(res?.saved);
  } catch {
    return false;
  }
}

export async function getNativeSecureValue(key: string): Promise<string | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await ZunivoNative.getSecureValue({ key });
    return typeof res?.value === 'string' && res.value.length > 0 ? res.value : null;
  } catch {
    return null;
  }
}

export async function getDeviceFingerprint(): Promise<string> {
  const key = 'zunivo_device_fp';
  // 1. On native Android, prefer the hardware-backed Android Keystore vault so WebView cache/storage clears never rotate the device fingerprint
  if (isNativeAndroid()) {
    const nativeFp = await getNativeSecureValue(key);
    if (nativeFp) {
      try {
        localStorage.setItem(key, nativeFp);
      } catch {
        // ignore storage quota errors
      }
      return nativeFp;
    }
  }

  // 2. Check browser/WebView localStorage
  let existing: string | null = null;
  try {
    existing = localStorage.getItem(key);
  } catch {
    existing = null;
  }
  if (existing) {
    if (isNativeAndroid()) {
      void saveNativeSecureValue(key, existing);
    }
    return existing;
  }

  // 3. First-time generation: persist to BOTH localStorage and Android Keystore
  const generated = `znv-${Capacitor.getPlatform()}-${crypto.randomUUID().slice(0, 12)}`;
  try {
    localStorage.setItem(key, generated);
  } catch {
    // ignore storage quota errors
  }
  if (isNativeAndroid()) {
    void saveNativeSecureValue(key, generated);
  }
  return generated;
}

export async function registerAndroidPushToken(
  onToken: (token: string) => void | Promise<void>,
  onDeepLink?: (path: string) => void,
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return false;

    if (!pushListenersBound) {
      pushListenersBound = true;
      await PushNotifications.addListener('registration', (token) => {
        void onToken(token.value);
      });
      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const link = action.notification.data?.deepLink;
        if (typeof link === 'string' && link.startsWith('/') && onDeepLink) {
          onDeepLink(link);
        }
      });
    }
    await PushNotifications.register();
    return true;
  } catch {
    // Safe fallback when Firebase google-services.json is not yet provisioned
    return false;
  }
}

export async function listenAndroidDeepLinks(onUrl: (url: string) => void): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  const handledUrls = new Set<string>();
  const dispatchOnce = (url?: string | null) => {
    if (!url || handledUrls.has(url)) return;
    handledUrls.add(url);
    onUrl(url);
  };

  try {
    const { App } = await import('@capacitor/app');
    // Handle cold-start deep link (e.g., Android killed app during Chrome Custom Tab OAuth)
    const launch = await App.getLaunchUrl();
    if (launch?.url) {
      dispatchOnce(launch.url);
    }
    // Handle warm deep links while app is in memory
    const handle = await App.addListener('appUrlOpen', ({ url }) => {
      dispatchOnce(url);
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}

export async function listenAndroidBackButton(onBack: (canGoBack: boolean) => void): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('backButton', ({ canGoBack }) => {
      onBack(canGoBack);
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}

export async function minimizeOrExitAndroidApp(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    const { App } = await import('@capacitor/app');
    await App.minimizeApp();
  } catch {
    try {
      const { App } = await import('@capacitor/app');
      await App.exitApp();
    } catch {
      // ignore
    }
  }
}

export async function listenAndroidAppState(onActiveChange: (isActive: boolean) => void): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('appStateChange', ({ isActive }) => {
      onActiveChange(isActive);
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}

/**
 * Toggles `.z-keyboard-open` on <html> so mobile chat hides the bottom tab bar and keeps
 * the composer docked cleanly above the soft keyboard on both Capacitor Android and mobile browsers.
 */
export function bindMobileKeyboardClass(): () => void {
  if (typeof window === 'undefined') return () => {};
  const root = document.documentElement;
  const cleanups: Array<() => void> = [];

  const setOpen = (open: boolean) => {
    root.classList.toggle('z-keyboard-open', open);
  };

  if (isNativeAndroid()) {
    let disposed = false;
    void import('@capacitor/keyboard')
      .then(async ({ Keyboard }) => {
        if (disposed) return;
        const h1 = await Keyboard.addListener('keyboardWillShow', () => setOpen(true));
        const h2 = await Keyboard.addListener('keyboardDidShow', () => setOpen(true));
        const h3 = await Keyboard.addListener('keyboardWillHide', () => setOpen(false));
        const h4 = await Keyboard.addListener('keyboardDidHide', () => setOpen(false));
        cleanups.push(() => {
          void h1.remove();
          void h2.remove();
          void h3.remove();
          void h4.remove();
        });
      })
      .catch(() => {
        // fallback to visualViewport below
      });
    cleanups.push(() => {
      disposed = true;
    });
  }

  const vv = window.visualViewport;
  if (vv) {
    let baseHeight = Math.max(window.innerHeight, vv.height);
    const onResize = () => {
      if (window.innerWidth >= 640) {
        setOpen(false);
        return;
      }
      if (vv.height > baseHeight) baseHeight = vv.height;
      const heightDrop = baseHeight - vv.height;
      setOpen(heightDrop > 140);
    };
    vv.addEventListener('resize', onResize);
    cleanups.push(() => vv.removeEventListener('resize', onResize));
  }

  return () => {
    setOpen(false);
    cleanups.forEach((fn) => fn());
  };
}

export async function openAndroidNotificationSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await ZunivoNative.openNotificationSettings();
    return Boolean(res.opened);
  } catch {
    return false;
  }
}

export async function getAndroidNotificationPermissionStatus(): Promise<{
  platform: 'android' | 'web';
  systemEnabled: boolean;
  runtimeGranted: boolean;
  webPermission?: NotificationPermission | 'unsupported';
}> {
  if (isNativeAndroid()) {
    try {
      const res = await ZunivoNative.getNotificationPermissionStatus();
      return { platform: 'android', systemEnabled: res.systemEnabled, runtimeGranted: res.runtimeGranted };
    } catch {
      return { platform: 'android', systemEnabled: false, runtimeGranted: false };
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    const p = Notification.permission;
    return {
      platform: 'web',
      systemEnabled: p === 'granted',
      runtimeGranted: p === 'granted',
      webPermission: p,
    };
  }
  return { platform: 'web', systemEnabled: false, runtimeGranted: false, webPermission: 'unsupported' };
}

export async function setAndroidActiveConversation(conversationId: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.setActiveConversation({ conversationId });
  } catch {
    // ignore
  }
}

export async function dismissAndroidCallNotification(callId: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.dismissCallNotification({ callId });
  } catch {
    // ignore
  }
}

export async function consumePendingNativeAndroidState(): Promise<{
  refreshedFcmToken: string | null;
  declinedCallId: string | null;
}> {
  if (!isNativeAndroid()) return { refreshedFcmToken: null, declinedCallId: null };
  try {
    return await ZunivoNative.consumePendingNativeState();
  } catch {
    return { refreshedFcmToken: null, declinedCallId: null };
  }
}

export async function requestAndroidScreenCapture(): Promise<{
  granted: boolean;
  serviceStarted?: boolean;
  streamingNativeFrames?: boolean;
  singleAppPickerSupported?: boolean;
  alreadyRunning?: boolean;
  sdkInt?: number;
  reason?: string;
}> {
  if (!isNativeAndroid()) {
    return { granted: false, reason: 'Not running inside native Android container.' };
  }
  try {
    return await ZunivoNative.requestAndroidScreenCapture();
  } catch (err) {
    return {
      granted: false,
      reason: err instanceof Error ? err.message : 'Android MediaProjection request failed.',
    };
  }
}

export async function pauseAndroidScreenCapture(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.pauseAndroidScreenCapture();
  } catch {
    // ignore
  }
}

export async function resumeAndroidScreenCapture(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.resumeAndroidScreenCapture();
  } catch {
    // ignore
  }
}

export async function stopAndroidScreenCapture(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ZunivoNative.stopAndroidScreenCapture();
  } catch {
    // ignore
  }
}

export async function listenAndroidScreenFrames(
  onFrame: (frame: { jpegBase64: string; width: number; height: number; ts: number }) => void,
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  try {
    const handle = await ZunivoNative.addListener('androidScreenFrame', onFrame);
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}

export async function listenAndroidScreenShareState(
  onState: (ev: { state: string; reason?: string }) => void,
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  try {
    const handle = await ZunivoNative.addListener('androidScreenShareState', onState);
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}


