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
}

const ZunivoNative = registerPlugin<ZunivoNativePluginInterface>('ZunivoNative');

export const isNativeAndroid = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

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

export async function getDeviceFingerprint(): Promise<string> {
  const key = 'zunivo_device_fp';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const generated = `znv-${Capacitor.getPlatform()}-${crypto.randomUUID().slice(0, 12)}`;
  localStorage.setItem(key, generated);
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

    await PushNotifications.addListener('registration', (token) => {
      void onToken(token.value);
    });
    await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      const link = action.notification.data?.deepLink;
      if (typeof link === 'string' && onDeepLink) onDeepLink(link);
    });
    await PushNotifications.register();
    return true;
  } catch {
    return false;
  }
}

export async function listenAndroidDeepLinks(onUrl: (url: string) => void): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    const { App } = await import('@capacitor/app');
    await App.addListener('appUrlOpen', ({ url }) => {
      if (url) onUrl(url);
    });
  } catch {
    // ignore on web
  }
}

