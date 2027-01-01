import React, { useEffect, useState } from 'react';
import { AlertTriangle, Cpu, Mic, Sparkles, Wand2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { callEdgeFunction } from '../lib/supabase';
import { PermissionDeniedState } from '../components/StatusViews';

const AI_TASKS = [
  { id: 'translate', label: 'Message Translation' },
  { id: 'caption', label: 'Caption Suggestions' },
  { id: 'smart_reply', label: 'Smart Reply Suggestions' },
  { id: 'transcribe', label: 'Voice Transcript Cleanup' },
  { id: 'chat_summary', label: 'Chat Summary' },
  { id: 'content_description', label: 'Content Description' },
  { id: 'hashtags', label: 'Hashtag Suggestions' },
  { id: 'ai_search', label: 'AI-Powered Search' },
  { id: 'community_summary', label: 'Community Summary' },
  { id: 'accessibility_alt', label: 'Accessibility Alt-Text' },
];

interface ProviderStatus {
  id: string;
  name: string;
  configured: boolean;
  cost: string;
  secret: string;
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'your', 'about', 'into', 'just', 'will', 'what', 'when', 'where', 'they', 'them', 'been', 'were', 'here', 'there']);

function runLocalDeterministicTool(task: string, raw: string): string {
  const clean = raw.trim();
  const words = clean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  const freq = new Map<string, number>();
  words.forEach((w) => freq.set(w, (freq.get(w) ?? 0) + 1));
  const topWords = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w]) => w);

  if (task === 'hashtags') {
    const tags = Array.from(new Set(['zunivo', ...topWords])).map((w) => `#${w}`);
    return `[On-Device Keyword Extractor — Not a Cloud LLM]\n${tags.join(' ')}`;
  }
  if (task === 'chat_summary' || task === 'community_summary') {
    const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
    const wordCount = clean.split(/\s+/).filter(Boolean).length;
    return `[On-Device Extractive Digest — Not a Cloud LLM]\n• Words: ${wordCount} | Sentences: ${sentences.length}\n• Key topics: ${topWords.join(', ') || 'general'}\n• Lead point: ${sentences[0] ?? clean.slice(0, 140)}`;
  }
  if (task === 'accessibility_alt') {
    return `[On-Device WCAG Alt-Text Formatter — Not a Cloud LLM]\nAlt-text draft (${Math.min(clean.length, 125)} chars): ${clean.slice(0, 125)}`;
  }
  return `[On-Device Utility Notice — Not a Cloud LLM]\nTask "${task}" requires a free-tier Cloud LLM (Gemini AI Studio / Groq / OpenRouter :free) or Self-Hosted Ollama configured in Supabase Edge Secrets. ZUNIVO never fabricates fake LLM generations.`;
}

export const AiAssistantPage: React.FC = () => {
  const { user } = useAuth();
  const [task, setTask] = useState('hashtags');
  const [targetLang, setTargetLang] = useState('Urdu');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [providerMsg, setProviderMsg] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    callEdgeFunction<{ providers?: ProviderStatus[] }>('ai-assistant', { action: 'status' }, true).then((res) => {
      if (res.ok && res.data?.providers) setProviders(res.data.providers);
    });
  }, [user]);

  const handleRunCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    setOutput(null);
    setProviderMsg(null);

    const res = await callEdgeFunction<{ provider?: string; output?: string; freeOptionsNoCard?: string[] }>(
      'ai-assistant',
      { action: 'run', task, input: input.trim(), targetLanguage: targetLang },
      true,
    );
    setBusy(false);

    if (!res.ok) {
      setProviderMsg(res.error ?? 'AI provider unavailable.');
      return;
    }
    setOutput(`[Cloud Free Provider: ${res.data?.provider}]\n${res.data?.output ?? ''}`);
  };

  const handleRunLocalUtility = () => {
    if (!input.trim()) return;
    setProviderMsg(null);
    setOutput(runLocalDeterministicTool(task, input));
  };

  const handleBrowserVoiceTranscribe = () => {
    const SpeechRec = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      setProviderMsg('Web Speech API is not supported in this browser. Use Chrome/Android WebView or configure a free cloud key.');
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    };
    rec.lang = 'en-US';
    setListening(true);
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript) setInput((prev) => `${prev} ${transcript}`.trim());
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in to use ZUNIVO Free-First AI Assistant"
        description="Supports 100% free on-device tools + free-tier server-side LLMs (Google Gemini AI Studio, Groq, OpenRouter :free, or Self-Hosted Ollama) with zero automatic paid switching."
      />
    );
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={20} style={{ color: 'var(--brand-cobalt-bright)' }} />
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>ZUNIVO AI Assistant (Free-First)</h2>
          </div>
          <span className="z-pill success">Auto Paid Switching: DISABLED</span>
        </div>
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
          Strictly Free-First policy: prioritizes self-hosted Ollama and no-credit-card free tiers (Gemini AI Studio, Groq, OpenRouter `:free`). Never activates paid billing or fabricates simulated LLM output.
        </p>

        <form onSubmit={handleRunCloud} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label">Task</label>
              <select className="z-select" value={task} onChange={(e) => setTask(e.target.value)}>
                {AI_TASKS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
            {task === 'translate' && (
              <div>
                <label className="z-label">Target Language</label>
                <input className="z-input" value={targetLang} onChange={(e) => setTargetLang(e.target.value)} />
              </div>
            )}
          </div>
          <div>
            <label className="z-label">Input Text / Voice Transcript</label>
            <textarea
              className="z-textarea"
              rows={4}
              required
              placeholder="Enter text or tap Voice Dictation..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="z-btn z-btn-primary" disabled={busy}>
              <Wand2 size={15} /> {busy ? 'Running Free Cloud LLM...' : 'Run Free Cloud LLM'}
            </button>
            <button type="button" className="z-btn z-btn-secondary" onClick={handleRunLocalUtility}>
              <Cpu size={15} /> Run On-Device Utility ($0)
            </button>
            <button type="button" className="z-btn z-btn-secondary" onClick={handleBrowserVoiceTranscribe}>
              <Mic size={15} /> {listening ? 'Listening...' : 'Free Browser Voice-to-Text'}
            </button>
          </div>
        </form>

        {providerMsg && (
          <div className="z-alert warning" role="status">
            <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--status-warning)' }} />
            <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>
              <strong>Truthful Free-Tier Status:</strong> {providerMsg}
            </div>
          </div>
        )}

        {output && (
          <div className="z-card-elevated" style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--text-sm)' }}>
            {output}
          </div>
        )}
      </div>

      {providers.length > 0 && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Server-Side Free AI Provider Status</h3>
          <div className="z-grid-2">
            {providers.map((p) => (
              <div key={p.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <strong>{p.name}</strong>
                  <div style={{ color: 'var(--text-muted)' }}>{p.cost} • Secret: <span className="font-mono">{p.secret}</span></div>
                </div>
                <span className={`z-pill ${p.configured ? 'success' : 'warning'}`}>{p.configured ? 'LIVE' : 'UNSET'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
