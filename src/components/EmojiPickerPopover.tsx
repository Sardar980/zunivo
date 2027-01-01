import React, { useMemo, useState } from 'react';
import { Clock, Search, X } from 'lucide-react';

export const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏', '🔥', '👏'] as const;

const FREQUENT_KEY = 'zunivo_frequent_emojis_v2';

const EMOJI_CATEGORIES: Array<{
  id: string;
  label: string;
  icon: string;
  items: Array<{ char: string; kw: string }>;
}> = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    items: [
      { char: '😀', kw: 'grin happy smile' }, { char: '😂', kw: 'laugh joy lol' }, { char: '🤣', kw: 'rofl laugh' },
      { char: '😊', kw: 'blush smile' }, { char: '😍', kw: 'heart eyes love' }, { char: '🥰', kw: 'love hearts' },
      { char: '😘', kw: 'kiss love' }, { char: '😎', kw: 'cool sunglasses' }, { char: '🤩', kw: 'star struck' },
      { char: '🥳', kw: 'party celebrate' }, { char: '🤔', kw: 'think hmm' }, { char: '😮', kw: 'wow surprised' },
      { char: '😢', kw: 'cry sad tear' }, { char: '😭', kw: 'sob cry' }, { char: '😤', kw: 'huff' },
      { char: '😡', kw: 'angry mad' }, { char: '🤗', kw: 'hug warm' }, { char: '🫡', kw: 'salute respect' },
      { char: '😴', kw: 'sleep tired' }, { char: '🤯', kw: 'mind blown' }, { char: '😇', kw: 'angel innocent' },
      { char: '😉', kw: 'wink' }, { char: '😌', kw: 'relieved calm' }, { char: '🙌', kw: 'raise hands hooray' },
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: '👍',
    items: [
      { char: '👍', kw: 'thumbs up yes ok' }, { char: '👎', kw: 'thumbs down no' }, { char: '👏', kw: 'clap bravo' },
      { char: '🙏', kw: 'pray thanks please' }, { char: '🤝', kw: 'handshake deal' }, { char: '💪', kw: 'strong muscle' },
      { char: '✌️', kw: 'peace victory' }, { char: '👌', kw: 'ok perfect' }, { char: '👋', kw: 'wave hello hi' },
      { char: '🫶', kw: 'heart hands love' }, { char: '🤞', kw: 'fingers crossed luck' }, { char: '☝️', kw: 'point up' },
    ],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: '❤️',
    items: [
      { char: '❤️', kw: 'red heart love' }, { char: '💙', kw: 'blue heart cobalt' }, { char: '💜', kw: 'purple heart' },
      { char: '💚', kw: 'green heart' }, { char: '🤍', kw: 'white heart' }, { char: '🖤', kw: 'black heart' },
      { char: '💖', kw: 'sparkling heart' }, { char: '💝', kw: 'gift heart' }, { char: '✨', kw: 'sparkles shine' },
      { char: '🔥', kw: 'fire hot lit' }, { char: '💯', kw: '100 hundred perfect' }, { char: '⭐', kw: 'star favorite' },
    ],
  },
  {
    id: 'world',
    label: 'Global',
    icon: '🌍',
    items: [
      { char: '🌍', kw: 'world earth globe' }, { char: '🇵🇰', kw: 'pakistan flag' }, { char: '🇶🇦', kw: 'qatar flag' },
      { char: '🇸🇦', kw: 'saudi arabia flag' }, { char: '🇦🇪', kw: 'uae flag' }, { char: '🇺🇸', kw: 'usa flag' },
      { char: '🇬🇧', kw: 'uk flag' }, { char: '🇹🇷', kw: 'turkey flag' }, { char: '🇨🇦', kw: 'canada flag' },
      { char: '🌙', kw: 'crescent moon' }, { char: '☀️', kw: 'sun morning' }, { char: '🌟', kw: 'glowing star' },
    ],
  },
  {
    id: 'objects',
    label: 'Activity',
    icon: '🎉',
    items: [
      { char: '🎉', kw: 'party confetti' }, { char: '🎊', kw: 'celebrate' }, { char: '🎁', kw: 'gift present' },
      { char: '🏆', kw: 'trophy win' }, { char: '📱', kw: 'phone mobile' }, { char: '💻', kw: 'laptop code' },
      { char: '📞', kw: 'call phone' }, { char: '🎥', kw: 'video camera' }, { char: '🎵', kw: 'music note' },
      { char: '☕', kw: 'coffee tea chai' }, { char: '🚀', kw: 'rocket launch' }, { char: '✅', kw: 'check done' },
    ],
  },
];

export function loadFrequentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(FREQUENT_KEY);
    if (!raw) return [...QUICK_REACTIONS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.slice(0, 16) : [...QUICK_REACTIONS];
  } catch {
    return [...QUICK_REACTIONS];
  }
}

export function recordFrequentEmoji(emoji: string): string[] {
  const current = loadFrequentEmojis();
  const next = [emoji, ...current.filter((e) => e !== emoji)].slice(0, 16);
  try {
    localStorage.setItem(FREQUENT_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export const EmojiPickerPopover: React.FC<{
  onSelect: (emoji: string) => void;
  onClose: () => void;
  title?: string;
}> = ({ onSelect, onClose, title = 'Emojis & Reactions' }) => {
  const [tab, setTab] = useState<string>('recent');
  const [search, setSearch] = useState('');
  const [frequent, setFrequent] = useState<string[]>(() => loadFrequentEmojis());

  const handlePick = (emoji: string) => {
    setFrequent(recordFrequentEmoji(emoji));
    onSelect(emoji);
  };

  const displayed = useMemo(() => {
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return EMOJI_CATEGORIES.flatMap((c) => c.items)
        .filter((item) => item.kw.includes(q) || item.char === q)
        .map((i) => i.char);
    }
    if (tab === 'recent') return frequent;
    return EMOJI_CATEGORIES.find((c) => c.id === tab)?.items.map((i) => i.char) ?? [];
  }, [search, tab, frequent]);

  return (
    <div
      role="dialog"
      aria-label={title}
      className="z-card"
      style={{
        width: 'min(92vw, 320px)',
        padding: 10,
        boxShadow: 'var(--shadow-lg)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        zIndex: 90,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>{title}</span>
        <button type="button" className="z-btn-icon" style={{ width: 26, height: 26 }} onClick={onClose} aria-label="Close emoji picker">
          <X size={14} />
        </button>
      </div>

      <div style={{ position: 'relative' }}>
        <Search size={13} style={{ position: 'absolute', left: 9, top: 10, color: 'var(--text-muted)' }} />
        <input
          className="z-input"
          style={{ padding: '6px 10px 6px 28px', fontSize: 'var(--text-xs)' }}
          placeholder="Search emoji (e.g. heart, fire, ok)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {!search.trim() && (
        <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 6 }}>
          <button
            type="button"
            className={`z-btn-icon ${tab === 'recent' ? 'active' : ''}`}
            style={{
              width: 30,
              height: 30,
              background: tab === 'recent' ? 'rgba(59,130,246,0.16)' : undefined,
              color: tab === 'recent' ? 'var(--brand-cobalt-bright)' : undefined,
            }}
            onClick={() => setTab('recent')}
            title="Frequently Used"
          >
            <Clock size={14} />
          </button>
          {EMOJI_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className="z-btn-icon"
              style={{
                width: 30,
                height: 30,
                fontSize: 15,
                background: tab === c.id ? 'rgba(59,130,246,0.16)' : undefined,
              }}
              onClick={() => setTab(c.id)}
              title={c.label}
            >
              {c.icon}
            </button>
          ))}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(8, minmax(0, 1fr))',
          gap: 3,
          maxHeight: 168,
          overflowY: 'auto',
        }}
      >
        {displayed.map((em, idx) => (
          <button
            key={`${em}-${idx}`}
            type="button"
            onClick={() => handlePick(em)}
            style={{
              fontSize: 20,
              height: 34,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background 120ms',
            }}
            className="z-emoji-cell"
            aria-label={`Select emoji ${em}`}
          >
            {em}
          </button>
        ))}
        {displayed.length === 0 && (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', padding: 14 }}>
            No matching emojis.
          </div>
        )}
      </div>
    </div>
  );
};
