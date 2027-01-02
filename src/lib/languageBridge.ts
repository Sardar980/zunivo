/**
 * ZUNIVO v4.0.0 Live Language Bridge Engine
 * - Real-time text translation via ZUNIVO's server-side `ai-assistant` Edge Function
 *   (strictly free-first; never fabricates translations or exposes API keys if unconfigured)
 * - Browser Web Speech API live captions & voice-to-text where supported
 * - Client-side speech playback (`speechSynthesis`) for accessibility & live voice translation
 */
import { callEdgeFunction } from './supabase';

export interface LanguageOption {
  code: string;
  label: string;
  speechLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', speechLocale: 'en-US' },
  { code: 'ur', label: 'Urdu (اردو)', speechLocale: 'ur-PK' },
  { code: 'ar', label: 'Arabic (العربية)', speechLocale: 'ar-SA' },
  { code: 'es', label: 'Spanish (Español)', speechLocale: 'es-ES' },
  { code: 'fr', label: 'French (Français)', speechLocale: 'fr-FR' },
  { code: 'de', label: 'German (Deutsch)', speechLocale: 'de-DE' },
  { code: 'tr', label: 'Turkish (Türkçe)', speechLocale: 'tr-TR' },
  { code: 'hi', label: 'Hindi (हिन्दी)', speechLocale: 'hi-IN' },
  { code: 'zh', label: 'Chinese (中文)', speechLocale: 'zh-CN' },
  { code: 'ja', label: 'Japanese (日本語)', speechLocale: 'ja-JP' },
  { code: 'ko', label: 'Korean (한국어)', speechLocale: 'ko-KR' },
  { code: 'pt', label: 'Portuguese (Português)', speechLocale: 'pt-BR' },
];

export interface TranslationResult {
  ok: boolean;
  translatedText?: string;
  provider?: string;
  notice?: string;
}

export async function translateTextLive(
  text: string,
  targetLangCode: string,
  sourceLangCode = 'auto',
): Promise<TranslationResult> {
  const clean = text.trim();
  if (!clean) return { ok: false, notice: 'Enter text to translate.' };

  const target = SUPPORTED_LANGUAGES.find((l) => l.code === targetLangCode)?.label ?? targetLangCode;
  const sourceLabel =
    sourceLangCode === 'auto'
      ? 'auto-detected language'
      : (SUPPORTED_LANGUAGES.find((l) => l.code === sourceLangCode)?.label ?? sourceLangCode);

  const res = await callEdgeFunction<{ reply?: string; provider?: string; error?: string }>(
    'ai-assistant',
    {
      mode: 'translate',
      prompt: `Translate the following text from ${sourceLabel} into ${target}. Output ONLY the translated text with zero preamble:\n\n${clean}`,
    },
    true,
  );

  if (!res.ok || !res.data?.reply) {
    return {
      ok: false,
      notice:
        res.error ||
        'Live AI translation provider is not configured on the backend yet. Configure a free-tier AI secret (e.g. GEMINI_API_KEY or GROQ_API_KEY) on Supabase Edge Functions — ZUNIVO never fabricates translations.',
    };
  }

  return {
    ok: true,
    translatedText: res.data.reply.trim(),
    provider: res.data.provider ?? 'ai-assistant',
  };
}

export function isWebSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function speakTranslatedText(text: string, langCode: string): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const match = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
    utter.lang = match?.speechLocale ?? 'en-US';
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}
