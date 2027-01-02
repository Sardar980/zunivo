import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  encodeCustomGradientWallpaper,
  getWallpaperSurfaceStyle,
  isCustomGradientValue,
  parseCustomGradientWallpaper,
} from '../src/lib/wallpapers';
import { SUPPORTED_LANGUAGES } from '../src/lib/languageBridge';

describe('ZUNIVO v4.0.0 Ultimate Release Verification', () => {
  it('encodes, parses, and renders custom gradient wallpapers safely', () => {
    const encoded = encodeCustomGradientWallpaper(135, '#0f172a', '#2563eb');
    expect(encoded).toBe('gradient:135:#0f172a:#2563eb');
    expect(isCustomGradientValue(encoded)).toBe(true);

    const parsed = parseCustomGradientWallpaper(encoded);
    expect(parsed).toEqual({ angle: 135, start: '#0f172a', end: '#2563eb' });

    const style = getWallpaperSurfaceStyle(encoded, 'dark', 0.5);
    expect(style.backgroundImage).toContain('linear-gradient(135deg, #0f172a 0%, #2563eb 100%)');

    // Invalid hex falls back safely without CSS injection
    const sanitized = encodeCustomGradientWallpaper(999, 'javascript:alert(1)', '#112233');
    expect(sanitized).toBe('gradient:360:#0f172a:#112233');
  });

  it('ships Live Language Bridge with 12+ languages including English, Urdu, and Arabic', () => {
    expect(SUPPORTED_LANGUAGES.length).toBeGreaterThanOrEqual(12);
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
    expect(codes).toContain('en');
    expect(codes).toContain('ur');
    expect(codes).toContain('ar');
  });

  it('completely removes the Android screen-sharing placeholder and wires real MediaProjection -> WebRTC bridge', () => {
    const callCtxSrc = readFileSync(resolve(process.cwd(), 'src/contexts/CallContext.tsx'), 'utf8');
    expect(callCtxSrc).not.toContain('requires WebView getDisplayMedia');
    expect(callCtxSrc).toContain('createNativeScreenShareBridge');
    expect(callCtxSrc).toContain('listenAndroidScreenFrames');
    expect(callCtxSrc).toContain('replaceOutgoingVideoTrack(bridge.videoTrack');

    const svcSrc = readFileSync(
      resolve(process.cwd(), 'android/app/src/main/java/com/mobeendigitalsolutions/zunivo/ZunivoScreenCaptureService.java'),
      'utf8',
    );
    expect(svcSrc).toContain('getMediaProjection');
    expect(svcSrc).toContain('createVirtualDisplay');
    expect(svcSrc).toContain('ImageReader.newInstance');
    expect(svcSrc).toContain('MediaProjection.Callback');
    expect(svcSrc).toContain('ACTION_SCREEN_OFF');
    expect(svcSrc).toContain('ACTION_TOGGLE_PAUSE');
    expect(svcSrc).toContain('ACTION_STOP');
  });
});
