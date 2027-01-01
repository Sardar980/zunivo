import React, { useState } from 'react';
import { AlertTriangle, Sparkles, Wand2 } from 'lucide-react';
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

export const AiAssistantPage: React.FC = () => {
  const { user } = useAuth();
  const [task, setTask] = useState('caption');
  const [targetLang, setTargetLang] = useState('Urdu');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [providerMsg, setProviderMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    setOutput(null);
    setProviderMsg(null);

    const res = await callEdgeFunction<{ configured?: boolean; provider?: string; output?: string; setupInstructions?: string }>(
      'ai-assistant',
      { task, input: input.trim(), targetLanguage: targetLang },
      true,
    );
    setBusy(false);

    if (!res.ok) {
      setProviderMsg(
        res.status === 503
          ? `${res.error} ${res.data?.setupInstructions ?? ''}`
          : res.error ?? 'AI request failed.',
      );
      return;
    }
    setOutput(res.data?.output ?? '');
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in to use ZUNIVO AI Assistant"
        description="ZUNIVO AI runs strictly server-side via authenticated Supabase Edge Functions so provider credentials are never exposed in client bundles."
      />
    );
  }

  return (
    <div style={{ maxWidth: 920, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={20} style={{ color: 'var(--brand-cobalt-bright)' }} />
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>ZUNIVO AI Assistant</h2>
        </div>
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
          Configurable server-side AI providers (`GEMINI_API_KEY` or `OPENAI_API_KEY`). If server credentials are not configured yet, ZUNIVO explicitly reports the requirement instead of returning fake AI results.
        </p>

        <form onSubmit={handleRun} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label">AI Capability</label>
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
            <label className="z-label">Input Text / Context</label>
            <textarea
              className="z-textarea"
              rows={4}
              required
              placeholder="Paste a message, draft caption, chat excerpt, or media description..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </div>
          <button type="submit" className="z-btn z-btn-primary" disabled={busy}>
            <Wand2 size={15} /> {busy ? 'Running Server-Side AI...' : 'Run ZUNIVO AI'}
          </button>
        </form>

        {providerMsg && (
          <div className="z-alert warning" role="status">
            <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--status-warning)' }} />
            <div className="break-words" style={{ fontSize: 'var(--text-xs)' }}>
              <strong>Provider Configuration Required:</strong> {providerMsg}
            </div>
          </div>
        )}

        {output && (
          <div className="z-card-elevated" style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--text-sm)' }}>
            {output}
          </div>
        )}
      </div>
    </div>
  );
};
