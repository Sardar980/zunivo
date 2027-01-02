import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Calculator,
  Calendar,
  CheckSquare,
  Clock,
  ExternalLink,
  Film,
  Gamepad2,
  Grid,
  Layers,
  Lock,
  Play,
  Plus,
  QrCode,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  Vault,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { BrandFooter } from '../components/BrandMark';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { EmptyState, LoadingBlock, PermissionDeniedState } from '../components/StatusViews';
import type { CollabBoard, CollabItem, ScheduledMessage, VaultItem, ZunivoSpace } from '../types/database';

type HubTab = 'vault' | 'capsule' | 'collab' | 'spaces' | 'watch' | 'play' | 'events' | 'miniapps';

const TRIVIA_BANK = [
  { q: 'Which encryption cipher secures ZUNIVO direct messages on-device?', opts: ['AES-256-GCM', 'MD5', 'ROT13', 'DES'], ans: 0 },
  { q: 'Which protocol carries encrypted WebRTC audio and video streams?', opts: ['HTTP/1.0', 'DTLS-SRTP', 'FTP', 'Telnet'], ans: 1 },
  { q: 'What is the capital city of Pakistan?', opts: ['Lahore', 'Karachi', 'Islamabad', 'Peshawar'], ans: 2 },
  { q: 'Which standard defines ISO QR Code symbols?', opts: ['ISO/IEC 18004', 'ISO 9001', 'RFC 822', 'IEEE 802.3'], ans: 0 },
  { q: 'Which planet in our solar system has the largest rings?', opts: ['Mars', 'Saturn', 'Venus', 'Mercury'], ans: 1 },
];

export const EcosystemHubPage: React.FC<{ initialTab?: HubTab }> = ({ initialTab = 'vault' }) => {
  const { user, profile } = useAuth();
  const [tab, setTab] = useState<HubTab>(initialTab);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

  // Digital Vault state
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultFolder, setVaultFolder] = useState('Personal');
  const [vaultNotes, setVaultNotes] = useState('');
  const [vaultFile, setVaultFile] = useState<File | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);

  // Time Capsule state
  const [scheduled, setScheduled] = useState<ScheduledMessage[]>([]);

  // Live Collaboration state
  const [boards, setBoards] = useState<CollabBoard[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [boardItems, setBoardItems] = useState<CollabItem[]>([]);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [newBoardType, setNewBoardType] = useState<'checklist' | 'tasks' | 'note'>('checklist');
  const [newItemLabel, setNewItemLabel] = useState('');

  // ZUNIVO Spaces state
  const [spaces, setSpaces] = useState<ZunivoSpace[]>([]);
  const [spaceName, setSpaceName] = useState('');
  const [spaceDesc, setSpaceDesc] = useState('');

  // Watch Together state (Supabase Realtime synchronized player for legally supplied URLs)
  const [watchRoomCode, setWatchRoomCode] = useState('zunivo-cinema-1');
  const [watchUrl, setWatchUrl] = useState('');
  const [watchReactions, setWatchReactions] = useState<string[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Play Together state (Trivia + real game_scores leaderboard)
  const [triviaIdx, setTriviaIdx] = useState(0);
  const [triviaScore, setTriviaScore] = useState(0);
  const [triviaFinished, setTriviaFinished] = useState(false);
  const [leaderboard, setLeaderboard] = useState<Array<{ id: string; score: number; game_key: string; created_at: string }>>([]);

  // Events state
  const [events, setEvents] = useState<Array<{ id: string; title: string; description: string | null; starts_at: string; location_or_link: string | null }>>([]);

  // Mini Apps state
  const [calcExpr, setCalcExpr] = useState('');
  const [calcResult, setCalcResult] = useState<string>('0');
  const [scratchpad, setScratchpad] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('zunivo_mini_scratchpad') || '' : '',
  );
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [vRes, sRes, bRes, spRes, lbRes, evRes] = await Promise.all([
      supabase.from('vault_items').select('*').eq('owner_id', user.id).order('created_at', { ascending: false }),
      supabase.from('scheduled_messages').select('*').eq('sender_id', user.id).order('scheduled_for', { ascending: true }),
      supabase.from('collab_boards').select('*').order('updated_at', { ascending: false }).limit(25),
      supabase.from('zunivo_spaces').select('*').order('created_at', { ascending: false }).limit(25),
      supabase.from('game_scores').select('id,score,game_key,created_at').order('score', { ascending: false }).limit(10),
      supabase.from('community_events').select('id,title,description,starts_at,location_or_link').order('starts_at', { ascending: true }).limit(15),
    ]);
    setVaultItems((vRes.data ?? []) as unknown as VaultItem[]);
    setScheduled((sRes.data ?? []) as unknown as ScheduledMessage[]);
    setBoards((bRes.data ?? []) as unknown as CollabBoard[]);
    setSpaces((spRes.data ?? []) as unknown as ZunivoSpace[]);
    setLeaderboard((lbRes.data ?? []) as unknown as Array<{ id: string; score: number; game_key: string; created_at: string }>);
    setEvents((evRes.data ?? []) as unknown as Array<{ id: string; title: string; description: string | null; starts_at: string; location_or_link: string | null }>);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Load items for selected collab board + live realtime updates
  useEffect(() => {
    if (!activeBoardId) {
      setBoardItems([]);
      return;
    }
    const fetchItems = async () => {
      const { data } = await supabase
        .from('collab_items')
        .select('*')
        .eq('board_id', activeBoardId)
        .order('created_at', { ascending: true });
      setBoardItems((data ?? []) as unknown as CollabItem[]);
    };
    void fetchItems();
    const ch = supabase
      .channel(`collab-board:${activeBoardId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collab_items', filter: `board_id=eq.${activeBoardId}` }, () => {
        void fetchItems();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [activeBoardId]);

  // Watch Together realtime sync
  useEffect(() => {
    if (tab !== 'watch' || !watchRoomCode.trim() || !user?.id) return;
    const ch = supabase
      .channel(`watch-together:${watchRoomCode.trim().toLowerCase()}`)
      .on('broadcast', { event: 'playback' }, ({ payload }) => {
        const el = videoRef.current;
        if (!el) return;
        if (typeof payload.time === 'number' && Math.abs(el.currentTime - payload.time) > 1.2) {
          el.currentTime = payload.time;
        }
        if (payload.action === 'play') void el.play().catch(() => {});
        if (payload.action === 'pause') el.pause();
      })
      .on('broadcast', { event: 'reaction' }, ({ payload }) => {
        const emoji = String(payload?.emoji ?? '');
        if (emoji) setWatchReactions((prev) => [...prev.slice(-11), emoji]);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [tab, watchRoomCode, user?.id]);

  const handleUploadVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !vaultTitle.trim()) return;
    setVaultBusy(true);
    let storagePath: string | null = null;
    let mimeType: string | null = null;
    let sizeBytes = 0;

    if (vaultFile) {
      storagePath = `${user.id}/vault/${Date.now()}_${vaultFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('documents').upload(storagePath, vaultFile);
      if (upErr) {
        setVaultBusy(false);
        setFeedback({ type: 'danger', text: `Vault upload failed: ${upErr.message}` });
        return;
      }
      mimeType = vaultFile.type || 'application/octet-stream';
      sizeBytes = vaultFile.size;
    }

    const { error } = await supabase.from('vault_items').insert({
      owner_id: user.id,
      title: vaultTitle.trim(),
      folder: vaultFolder.trim() || 'Personal',
      storage_path: storagePath,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      notes: vaultNotes.trim(),
    });
    setVaultBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setVaultTitle('');
    setVaultNotes('');
    setVaultFile(null);
    setFeedback({ type: 'success', text: 'Saved privately to ZUNIVO Digital Vault (owner-only RLS + signed URLs).' });
    await loadAll();
  };

  const openVaultSignedFile = async (path: string) => {
    const { data, error } = await supabase.storage.from('documents').createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not generate short-lived signed URL.' });
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDeliverDueCapsules = async () => {
    const { data, error } = await supabase.rpc('deliver_due_scheduled_messages');
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setFeedback({ type: 'success', text: `Checked Time Capsules — delivered ${Number(data ?? 0)} due message(s).` });
      await loadAll();
    }
  };

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !newBoardTitle.trim()) return;
    const { data, error } = await supabase
      .from('collab_boards')
      .insert({ owner_id: user.id, title: newBoardTitle.trim(), board_type: newBoardType })
      .select('*')
      .single();
    if (error || !data) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not create board.' });
      return;
    }
    setNewBoardTitle('');
    await loadAll();
    setActiveBoardId(data.id);
  };

  const handleAddBoardItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !activeBoardId || !newItemLabel.trim()) return;
    const { error } = await supabase.from('collab_items').insert({
      board_id: activeBoardId,
      author_id: user.id,
      label: newItemLabel.trim(),
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else setNewItemLabel('');
  };

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !spaceName.trim()) return;
    const { error } = await supabase.from('zunivo_spaces').insert({
      owner_id: user.id,
      name: spaceName.trim(),
      description: spaceDesc.trim(),
      member_ids: [user.id],
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setSpaceName('');
      setSpaceDesc('');
      setFeedback({ type: 'success', text: 'ZUNIVO Space created.' });
      await loadAll();
    }
  };

  const handleAnswerTrivia = async (optIdx: number) => {
    const q = TRIVIA_BANK[triviaIdx];
    const nextScore = optIdx === q.ans ? triviaScore + 100 : triviaScore;
    setTriviaScore(nextScore);
    if (triviaIdx + 1 < TRIVIA_BANK.length) {
      setTriviaIdx(triviaIdx + 1);
    } else {
      setTriviaFinished(true);
      if (user?.id) {
        await supabase.from('game_scores').insert({
          user_id: user.id,
          game_key: 'global_trivia',
          score: nextScore,
        });
        await loadAll();
      }
    }
  };

  const evalSafeMath = (expr: string) => {
    const cleaned = expr.replace(/[^0-9+\-*/().\s]/g, '');
    if (!cleaned.trim()) return '0';
    try {
      const fn = new Function(`return (${cleaned})`);
      const out = fn();
      return typeof out === 'number' && Number.isFinite(out) ? String(Number(out.toFixed(6))) : 'Error';
    } catch {
      return 'Error';
    }
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 980, margin: '0 auto' }}>
        <PermissionDeniedState
          title="Sign in to access ZUNIVO Next-Gen Hub"
          description="Unlock Private Digital Vault, Message Time Capsules, Live Collaboration, Spaces, Watch Together, Play Together Trivia, Profile QR Studio, and Mini Apps."
        />
      </div>
    );
  }

  const profileShareUrl = `${window.location.origin}/u/${encodeURIComponent(profile?.username || user.id)}`;

  return (
    <div style={{ maxWidth: 1140, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Hero Banner & Tab Strip */}
      <div
        className="z-card"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          background: 'linear-gradient(135deg, rgba(59,130,246,0.16) 0%, rgba(16,185,129,0.08) 55%, var(--bg-surface) 100%)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={20} style={{ color: 'var(--brand-cobalt-bright)' }} /> ZUNIVO Next-Gen Ecosystem Hub
            </h2>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Digital Vault, Time Capsules, Live Collaboration, Spaces, Watch Together, Friendly Trivia, Events, Profile QR &amp; Mini Apps.
            </p>
          </div>
          <Link to="/meetings" className="z-btn z-btn-secondary z-btn-sm">
            Open Meeting Rooms
          </Link>
        </div>

        <div className="z-hscroll" style={{ gap: 6 }}>
          {(
            [
              { id: 'vault', label: 'Digital Vault', icon: <Vault size={13} /> },
              { id: 'capsule', label: 'Time Capsule', icon: <Clock size={13} /> },
              { id: 'collab', label: 'Live Collab', icon: <CheckSquare size={13} /> },
              { id: 'spaces', label: 'Spaces', icon: <Layers size={13} /> },
              { id: 'watch', label: 'Watch Together', icon: <Film size={13} /> },
              { id: 'play', label: 'Play Together', icon: <Gamepad2 size={13} /> },
              { id: 'events', label: 'Events', icon: <Calendar size={13} /> },
              { id: 'miniapps', label: 'QR & Mini Apps', icon: <Grid size={13} /> },
            ] as Array<{ id: HubTab; label: string; icon: React.ReactNode }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              className={`z-btn z-btn-sm ${tab === t.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
              style={{ flexShrink: 0 }}
              onClick={() => setTab(t.id)}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} style={{ fontSize: 'var(--text-xs)' }}>
          <span style={{ flex: 1 }}>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {loading ? (
        <LoadingBlock rows={3} />
      ) : (
        <>
          {/* 1. ZUNIVO DIGITAL VAULT (Private Owner-Only Storage + Signed URLs Only) */}
          {tab === 'vault' && (
            <div className="z-grid-2" style={{ alignItems: 'start' }}>
              <form onSubmit={handleUploadVault} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Lock size={16} style={{ color: 'var(--status-success)' }} /> Private Digital Vault
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Protected by strict owner-only Postgres RLS and private Supabase Storage signed URLs (never exposed via public URLs).
                </p>
                <input className="z-input" placeholder="Document / Note Title (e.g. Passport Scan, Travel Plan)" value={vaultTitle} onChange={(e) => setVaultTitle(e.target.value)} required />
                <input className="z-input" placeholder="Folder (Personal, Finance, Work, Travel)" value={vaultFolder} onChange={(e) => setVaultFolder(e.target.value)} />
                <textarea className="z-textarea" rows={2} placeholder="Private notes..." value={vaultNotes} onChange={(e) => setVaultNotes(e.target.value)} />
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> {vaultFile ? vaultFile.name : 'Attach Private File (Optional)'}
                  <input type="file" hidden onChange={(e) => setVaultFile(e.target.files?.[0] ?? null)} />
                </label>
                <button type="submit" className="z-btn z-btn-primary" disabled={vaultBusy}>
                  <Shield size={14} /> {vaultBusy ? 'Encrypting & Saving...' : 'Save to Private Vault'}
                </button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                  My Vault Items ({vaultItems.length})
                </h3>
                {vaultItems.length === 0 ? (
                  <EmptyState icon={<Vault size={28} />} title="Your Vault is empty" description="Store important files and private notes accessible only to your signed-in account." />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {vaultItems.map((item) => (
                      <div key={item.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{item.title}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {item.folder} • {new Date(item.created_at).toLocaleDateString()}
                          </div>
                          {item.notes && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>{item.notes}</div>}
                        </div>
                        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                          {item.storage_path && (
                            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void openVaultSignedFile(item.storage_path!)}>
                              <ExternalLink size={12} /> Open
                            </button>
                          )}
                          <button
                            type="button"
                            className="z-btn z-btn-danger z-btn-sm"
                            onClick={async () => {
                              await supabase.from('vault_items').delete().eq('id', item.id);
                              await loadAll();
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. MESSAGE TIME CAPSULE */}
          {tab === 'capsule' && (
            <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Message Time Capsules ({scheduled.length})</h3>
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                    Schedule future chat messages directly from any conversation&apos;s + Attachment menu.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => void handleDeliverDueCapsules()}>
                    <Send size={13} /> Deliver Due Now
                  </button>
                  <Link to="/chats" className="z-btn z-btn-secondary z-btn-sm">Schedule in Chat</Link>
                </div>
              </div>
              {scheduled.length === 0 ? (
                <EmptyState icon={<Clock size={28} />} title="No scheduled messages" description="Open any chat, tap +, and pick Schedule to create a Message Time Capsule." />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {scheduled.map((sm) => (
                    <div key={sm.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{sm.body}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Scheduled for: {new Date(sm.scheduled_for).toLocaleString()} • Status: <strong>{sm.status}</strong>
                        </div>
                      </div>
                      {sm.status === 'pending' && (
                        <button
                          type="button"
                          className="z-btn z-btn-danger z-btn-sm"
                          onClick={async () => {
                            await supabase.from('scheduled_messages').update({ status: 'cancelled' }).eq('id', sm.id);
                            await loadAll();
                          }}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. LIVE COLLABORATION (Shared Notes, Checklists & Task Boards) */}
          {tab === 'collab' && (
            <div className="z-grid-2" style={{ alignItems: 'start' }}>
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Live Collaboration Boards</h3>
                <form onSubmit={handleCreateBoard} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input className="z-input" style={{ flex: 1, minWidth: 160 }} placeholder="New board title..." value={newBoardTitle} onChange={(e) => setNewBoardTitle(e.target.value)} required />
                  <select className="z-select" style={{ width: 120 }} value={newBoardType} onChange={(e) => setNewBoardType(e.target.value as 'checklist' | 'tasks' | 'note')}>
                    <option value="checklist">Checklist</option>
                    <option value="tasks">Tasks</option>
                    <option value="note">Note</option>
                  </select>
                  <button type="submit" className="z-btn z-btn-primary z-btn-sm"><Plus size={14} /> Create</button>
                </form>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className="z-card-elevated"
                      style={{ textAlign: 'left', borderColor: activeBoardId === b.id ? 'var(--brand-cobalt-bright)' : undefined }}
                      onClick={() => setActiveBoardId(b.id)}
                    >
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{b.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'capitalize' }}>{b.board_type}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                  {activeBoardId ? boards.find((b) => b.id === activeBoardId)?.title : 'Select a Board'}
                </h3>
                {activeBoardId ? (
                  <>
                    <form onSubmit={handleAddBoardItem} style={{ display: 'flex', gap: 6 }}>
                      <input className="z-input" placeholder="Add checklist item or task..." value={newItemLabel} onChange={(e) => setNewItemLabel(e.target.value)} required />
                      <button type="submit" className="z-btn z-btn-primary z-btn-sm"><Plus size={14} /> Add</button>
                    </form>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {boardItems.map((it) => (
                        <div key={it.id} className="z-card-elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                            <input
                              type="checkbox"
                              checked={it.is_done}
                              onChange={async () => {
                                await supabase
                                  .from('collab_items')
                                  .update({ is_done: !it.is_done, status: !it.is_done ? 'done' : 'todo' })
                                  .eq('id', it.id);
                              }}
                            />
                            <span style={{ textDecoration: it.is_done ? 'line-through' : 'none', opacity: it.is_done ? 0.65 : 1, fontSize: 'var(--text-sm)' }}>
                              {it.label}
                            </span>
                          </label>
                          <button
                            type="button"
                            className="z-btn z-btn-ghost z-btn-sm"
                            onClick={async () => {
                              await supabase.from('collab_items').delete().eq('id', it.id);
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <EmptyState icon={<CheckSquare size={26} />} title="Pick or create a board" description="Collaborate on real-time checklists and task lists synced instantly via Supabase Realtime." />
                )}
              </div>
            </div>
          )}

          {/* 4. ZUNIVO SPACES */}
          {tab === 'spaces' && (
            <div className="z-grid-2" style={{ alignItems: 'start' }}>
              <form onSubmit={handleCreateSpace} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Create a ZUNIVO Space</h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Unify chat, media, voice rooms, and shared boards under one dedicated space.
                </p>
                <input className="z-input" placeholder="Space Name (e.g. Mobeen Product Team)" value={spaceName} onChange={(e) => setSpaceName(e.target.value)} required />
                <textarea className="z-textarea" rows={2} placeholder="Space purpose & guidelines..." value={spaceDesc} onChange={(e) => setSpaceDesc(e.target.value)} />
                <button type="submit" className="z-btn z-btn-primary"><Plus size={14} /> Create Space</button>
              </form>
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>My Spaces ({spaces.length})</h3>
                {spaces.length === 0 ? (
                  <EmptyState icon={<Layers size={26} />} title="No Spaces yet" description="Create your first ZUNIVO Space to organize teams, study groups, or family hubs." />
                ) : (
                  spaces.map((sp) => (
                    <div key={sp.id} className="z-card-elevated">
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{sp.name}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>{sp.description || 'Unified ZUNIVO Space'}</div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                        <Link to="/chats" className="z-btn z-btn-secondary z-btn-sm">Chats</Link>
                        <Link to="/meetings" className="z-btn z-btn-secondary z-btn-sm">Voice Room</Link>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 5. WATCH TOGETHER (Synchronized Playback for Legal User-Supplied Media) */}
          {tab === 'watch' && (
            <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Film size={16} /> Watch Together (Synchronized Playback Room)
              </h3>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                Paste any direct legal HTML5/MP4/WebM video URL you own or have permission to watch. Play, pause, seek, and emoji reactions sync live across everyone in the same room code.
              </p>
              <div className="z-grid-2" style={{ gap: 8 }}>
                <input className="z-input" placeholder="Room Code (e.g. zunivo-cinema-1)" value={watchRoomCode} onChange={(e) => setWatchRoomCode(e.target.value)} />
                <input className="z-input" placeholder="Direct MP4 / WebM video URL..." value={watchUrl} onChange={(e) => setWatchUrl(e.target.value)} />
              </div>
              {watchUrl ? (
                <video
                  ref={videoRef}
                  src={watchUrl}
                  controls
                  style={{ width: '100%', maxHeight: 340, borderRadius: 14, background: '#000' }}
                  onPlay={() => {
                    void supabase.channel(`watch-together:${watchRoomCode.trim().toLowerCase()}`).send({
                      type: 'broadcast',
                      event: 'playback',
                      payload: { action: 'play', time: videoRef.current?.currentTime ?? 0 },
                    });
                  }}
                  onPause={() => {
                    void supabase.channel(`watch-together:${watchRoomCode.trim().toLowerCase()}`).send({
                      type: 'broadcast',
                      event: 'playback',
                      payload: { action: 'pause', time: videoRef.current?.currentTime ?? 0 },
                    });
                  }}
                />
              ) : (
                <div className="z-card-elevated" style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
                  <Play size={28} style={{ margin: '0 auto 8px', opacity: 0.6 }} />
                  Enter a direct MP4/WebM link above to start synchronized Watch Together playback.
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {['🔥', '😂', '👏', '❤️', '🍿', '🤯'].map((em) => (
                  <button
                    key={em}
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={() => {
                      setWatchReactions((prev) => [...prev.slice(-11), em]);
                      void supabase.channel(`watch-together:${watchRoomCode.trim().toLowerCase()}`).send({
                        type: 'broadcast',
                        event: 'reaction',
                        payload: { emoji: em },
                      });
                    }}
                  >
                    {em}
                  </button>
                ))}
                {watchReactions.length > 0 && <span style={{ fontSize: 18, marginLeft: 8 }}>{watchReactions.join(' ')}</span>}
              </div>
            </div>
          )}

          {/* 6. PLAY TOGETHER (Friendly Trivia + Real Leaderboard — Zero Gambling) */}
          {tab === 'play' && (
            <div className="z-grid-2" style={{ alignItems: 'start' }}>
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Gamepad2 size={16} /> Play Together — Global Tech &amp; World Trivia
                </h3>
                {triviaFinished ? (
                  <div className="z-card-elevated" style={{ textAlign: 'center', padding: 18 }}>
                    <div className="font-display" style={{ fontSize: '1.3rem', fontWeight: 800 }}>Score: {triviaScore} / {TRIVIA_BANK.length * 100}</div>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 4 }}>Your score was saved to the ZUNIVO friendly leaderboard!</p>
                    <button
                      type="button"
                      className="z-btn z-btn-primary z-btn-sm"
                      style={{ marginTop: 10 }}
                      onClick={() => {
                        setTriviaIdx(0);
                        setTriviaScore(0);
                        setTriviaFinished(false);
                      }}
                    >
                      Play Again
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Question {triviaIdx + 1} of {TRIVIA_BANK.length} • Current Score: {triviaScore}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{TRIVIA_BANK[triviaIdx].q}</div>
                    {TRIVIA_BANK[triviaIdx].opts.map((opt, idx) => (
                      <button key={opt} type="button" className="z-btn z-btn-secondary" style={{ justifyContent: 'flex-start' }} onClick={() => void handleAnswerTrivia(idx)}>
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Trophy size={16} style={{ color: 'var(--status-warning)' }} /> Friendly Leaderboard
                </h3>
                {leaderboard.length === 0 ? (
                  <EmptyState title="No scores yet" description="Finish a trivia round to post the first score." />
                ) : (
                  leaderboard.map((row, idx) => (
                    <div key={row.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)' }}>
                      <span>#{idx + 1} • {row.game_key.replace('_', ' ')}</span>
                      <strong>{row.score} pts</strong>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 7. EVENTS & INVITATIONS */}
          {tab === 'events' && (
            <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Upcoming ZUNIVO Events ({events.length})</h3>
                <Link to="/communities" className="z-btn z-btn-primary z-btn-sm">Manage in Communities</Link>
              </div>
              {events.length === 0 ? (
                <EmptyState icon={<Calendar size={26} />} title="No upcoming events" description="Create community meetups and RSVP invitations inside Communities or Meeting Rooms." />
              ) : (
                <div className="z-grid-2">
                  {events.map((ev) => (
                    <div key={ev.id} className="z-card-elevated">
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{ev.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {new Date(ev.starts_at).toLocaleString()} {ev.location_or_link ? `• ${ev.location_or_link}` : ''}
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 4 }}>{ev.description}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 8. PROFILE QR STUDIO & BUILT-IN MINI APPS */}
          {tab === 'miniapps' && (
            <div className="z-grid-2" style={{ alignItems: 'start' }}>
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <QrCode size={16} /> My Scannable ZUNIVO Profile QR
                </h3>
                <QrCodeSvg value={profileShareUrl} size={184} label={`QR code for @${profile?.username ?? 'profile'}`} />
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  @{profile?.username} • <span className="font-mono">{profile?.zunivo_uid}</span>
                </div>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(profileShareUrl);
                    setFeedback({ type: 'success', text: 'Public profile link copied!' });
                  }}
                >
                  Copy Profile URL
                </button>
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calculator size={16} /> Built-In Mini Apps (Sandboxed Local Tools)
                </h3>
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Quick Calculator</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="z-input font-mono"
                      placeholder="e.g. (2500 * 1.15) / 4"
                      value={calcExpr}
                      onChange={(e) => {
                        setCalcExpr(e.target.value);
                        setCalcResult(evalSafeMath(e.target.value));
                      }}
                    />
                    <span className="z-pill info font-mono" style={{ minWidth: 68, justifyContent: 'center' }}>= {calcResult}</span>
                  </div>
                </div>
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Instant Offline Scratchpad</div>
                  <textarea
                    className="z-textarea"
                    rows={3}
                    placeholder="Jot quick notes locally on-device..."
                    value={scratchpad}
                    onChange={(e) => {
                      setScratchpad(e.target.value);
                      try {
                        localStorage.setItem('zunivo_mini_scratchpad', e.target.value);
                      } catch {
                        // ignore
                      }
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <BrandFooter />
    </div>
  );
};
