import { describe, expect, it } from 'vitest';
import {
  COUNTRIES,
  findCountryByCode,
  formatPhoneToE164,
  isoToFlag,
  POPULAR_COUNTRY_CODES,
  searchCountries,
} from '../src/lib/countries';
import {
  ACCENT_THEMES,
  BUILTIN_WALLPAPERS,
  getWallpaperSurfaceStyle,
  isCustomWallpaperValue,
  resolveWallpaperPreset,
} from '../src/lib/wallpapers';

describe('ZUNIVO v1.3.0 Complete International Country Directory', () => {
  it('includes 190+ international countries with emoji flags and required priority dialing codes', () => {
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(190);
    expect(POPULAR_COUNTRY_CODES).toEqual(['PK', 'QA', 'SA', 'AE', 'US', 'GB']);

    const expected: Array<[string, string]> = [
      ['PK', '+92'],
      ['QA', '+974'],
      ['SA', '+966'],
      ['AE', '+971'],
      ['US', '+1'],
      ['GB', '+44'],
      ['TR', '+90'],
      ['DE', '+49'],
      ['JP', '+81'],
    ];

    for (const [iso, dial] of expected) {
      const c = findCountryByCode(iso);
      expect(c.code).toBe(iso);
      expect(c.dial).toBe(dial);
      expect(c.flag).toBe(isoToFlag(iso));
      expect(c.flag.length).toBeGreaterThan(0);
    }
  });

  it('searches countries by name, ISO code, and dial code', () => {
    expect(searchCountries('qatar').some((c) => c.code === 'QA')).toBe(true);
    expect(searchCountries('+966').some((c) => c.code === 'SA')).toBe(true);
    expect(searchCountries('971').some((c) => c.code === 'AE')).toBe(true);
    expect(searchCountries('gb').some((c) => c.code === 'GB')).toBe(true);
  });

  it('formats international numbers to E.164 while preserving strict Pakistan mobile validation', () => {
    expect(formatPhoneToE164(findCountryByCode('PK'), '0300 1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(formatPhoneToE164(findCountryByCode('PK'), '1234567890').valid).toBe(false);
    expect(formatPhoneToE164(findCountryByCode('QA'), '5512 3456')).toEqual({ valid: true, e164: '+97455123456' });
    expect(formatPhoneToE164(findCountryByCode('SA'), '050 123 4567')).toEqual({ valid: true, e164: '+966501234567' });
    expect(formatPhoneToE164(findCountryByCode('AE'), '050 123 4567')).toEqual({ valid: true, e164: '+971501234567' });
    expect(formatPhoneToE164(findCountryByCode('US'), '(415) 555-0199')).toEqual({ valid: true, e164: '+14155550199' });
    expect(formatPhoneToE164(findCountryByCode('GB'), '07700 900123')).toEqual({ valid: true, e164: '+447700900123' });
  });
});

describe('ZUNIVO v1.3.0 Wallpapers & Appearance Themes', () => {
  it('provides original built-in wallpapers across nature, abstract, gradients, architecture, minimal, dark, and light', () => {
    expect(BUILTIN_WALLPAPERS.length).toBeGreaterThanOrEqual(17);
    const categories = new Set(BUILTIN_WALLPAPERS.map((w) => w.category));
    for (const cat of ['nature', 'abstract', 'gradients', 'architecture', 'minimal', 'dark', 'light']) {
      expect(categories.has(cat as never)).toBe(true);
    }
    expect(ACCENT_THEMES.length).toBe(6);
  });

  it('renders valid CSS surface styles for built-in image, gradient, custom URL, and default presets', () => {
    expect(getWallpaperSurfaceStyle('default', 'dark')).toEqual({});

    const imgStyle = getWallpaperSurfaceStyle('obsidian-silk', 'dark', 0.4);
    expect(String(imgStyle.backgroundImage)).toContain('/wallpapers/obsidian-silk.jpg');

    const gradStyle = getWallpaperSurfaceStyle('grad-midnight-cobalt', 'dark', 0.5);
    expect(String(gradStyle.backgroundImage)).toContain('radial-gradient');

    const customUrl = 'https://rhtdnscduxkvgqmshkje.supabase.co/storage/v1/object/public/wallpapers/u1/wp.webp';
    expect(isCustomWallpaperValue(customUrl)).toBe(true);
    expect(String(getWallpaperSurfaceStyle(customUrl, 'light', 0.5).backgroundImage)).toContain(customUrl);
    expect(resolveWallpaperPreset('aurora-fjord')?.name).toBe('Aurora Fjord');
  });
});
