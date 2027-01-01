import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SOUND_SELECTION,
  STUDIO_SOUNDS,
  resolveSoundSrc,
} from '../src/lib/soundStudio';
import { normalizeNotificationPrefs } from '../src/lib/notifications';
import { QUICK_REACTIONS, loadFrequentEmojis, recordFrequentEmoji } from '../src/components/EmojiPickerPopover';
import { parseZunivoDeepLink } from '../src/lib/nativeBridge';

describe('ZUNIVO v2.0.0 — Sound Studio, Direct Call Deep-Links, Emojis & 3D Creator Branding', () => {
  it('ships all 12 original studio WAV assets across all 4 categories in both web and Android res/raw', () => {
    const byCat = {
      voice_ringtone: STUDIO_SOUNDS.filter((s) => s.category === 'voice_ringtone'),
      video_ringtone: STUDIO_SOUNDS.filter((s) => s.category === 'video_ringtone'),
      message_tone: STUDIO_SOUNDS.filter((s) => s.category === 'message_tone'),
      group_tone: STUDIO_SOUNDS.filter((s) => s.category === 'group_tone'),
    };
    expect(byCat.voice_ringtone.length).toBeGreaterThanOrEqual(4);
    expect(byCat.video_ringtone.length).toBeGreaterThanOrEqual(3);
    expect(byCat.message_tone.length).toBeGreaterThanOrEqual(3);
    expect(byCat.group_tone.length).toBeGreaterThanOrEqual(2);

    for (const s of STUDIO_SOUNDS) {
      const filename = path.basename(s.src);
      const webPath = path.resolve(process.cwd(), 'public/sounds', filename);
      const androidPath = path.resolve(process.cwd(), 'android/app/src/main/res/raw', filename);
      expect(fs.existsSync(webPath), `Missing web sound ${webPath}`).toBe(true);
      expect(fs.existsSync(androidPath), `Missing Android raw sound ${androidPath}`).toBe(true);
      expect(fs.statSync(webPath).size).toBeGreaterThan(10_000);
    }
  });

  it('resolves selected sound presets and safely falls back for unknown IDs', () => {
    expect(resolveSoundSrc('zunivo_ring_titanium', DEFAULT_SOUND_SELECTION.voice_ringtone)).toBe(
      '/sounds/zunivo_ring_titanium.wav',
    );
    expect(resolveSoundSrc('non_existent_tone', DEFAULT_SOUND_SELECTION.message_tone)).toBe(
      '/sounds/zunivo_msg_crystal.wav',
    );
  });

  it('preserves Sound Studio preferences during notification preference normalization', () => {
    const normalized = normalizeNotificationPrefs({
      voice_ringtone: 'zunivo_ring_celestial',
      video_ringtone: 'zunivo_video_prism',
      message_tone: 'zunivo_msg_feather',
      group_tone: 'zunivo_grp_ripple',
    });
    expect(normalized.voice_ringtone).toBe('zunivo_ring_celestial');
    expect(normalized.video_ringtone).toBe('zunivo_video_prism');
    expect(normalized.message_tone).toBe('zunivo_msg_feather');
    expect(normalized.group_tone).toBe('zunivo_grp_ripple');
  });

  it('records and deduplicates frequently used emojis cleanly', () => {
    expect(QUICK_REACTIONS.length).toBeGreaterThanOrEqual(6);
    const updated = recordFrequentEmoji('🚀');
    expect(updated[0]).toBe('🚀');
    const loaded = loadFrequentEmojis();
    expect(loaded[0]).toBe('🚀');
    expect(loaded.filter((e) => e === '🚀').length).toBe(1);
  });

  it('parses direct incoming-call answer deep links without requiring manual room codes', () => {
    const res = parseZunivoDeepLink('zunivo://calls?callId=11111111-2222-3333-4444-555555555555&action=answer');
    expect(res.kind).toBe('route');
    expect(res.routePath).toBe('/calls?callId=11111111-2222-3333-4444-555555555555&action=answer');
  });

  it('removes manual Create Room / Join by Room Code UI from CallsPage', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/CallsPage.tsx'), 'utf8');
    expect(src).not.toContain('Join by Room Code');
    expect(src).not.toContain('Launch Call Room');
    expect(src).toContain('startDirectCall');
    expect(src).toContain('startGroupCall');
  });

  it('contains exact required 3D Creator Branding strings in BrandMark.tsx', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/components/BrandMark.tsx'), 'utf8');
    expect(src).toContain('DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN');
    expect(src).toContain('CRAFTING DIGITAL EXPERIENCES • CONNECTING THE WORLD');
    expect(src).toContain('MOBEEN DIGITAL SOLUTIONS');
  });
});
