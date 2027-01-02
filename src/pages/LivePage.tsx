import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, MessageSquare, Radio, Send, Shield, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { EmptyState, LoadingBlock } from '../components/StatusViews';
import type { LiveStream } from '../types/database';

export const LivePage: React.FC = () => {
  const { user } = useAuth();
  const [streams, setStreams] = useState<LiveStream[]>([]);
  const [activeStream, setActiveStream] = useState<LiveStream | null>(null);
  const [chatMsgs, setChatMsgs] = useState<Array<{ id: string; content: string; created_at: string; sender?: { username: string } }>>([]);
  const [chatText, setChatText] = useState('');
  const [loading, setLoading] = useState(true);
  const hasLoadedOnceRef = useRef(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Technology');
  const [visibility, setVisibility] = useState<'public' | 'private' | 'followers'>('public');
  const [scheduledAt, setScheduledAt] = useState('');

  const loadStreams = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedOnceRef.current) setLoading(true);
    const { data } = await supabase.from('live_streams').select('*').order('created_at', { ascending: false }).limit(20);
    const rows = (data ?? []) as unknown as LiveStream[];
    const profMap = await fetchPublicProfilesMap(rows.map((r) => r.host_id));
    setStreams(rows.map((r) => ({ ...r, host: profMap[r.host_id] as unknown as LiveStream['host'] })));
    hasLoadedOnceRef.current = true;
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadStreams(false);
  }, [loadStreams]);

  const activeStreamId = activeStream?.id ?? null;

  useEffect(() => {
    if (!activeStreamId) return;
    const loadChat = async () => {
      const { data } = await supabase
        .from('live_chat_messages')
        .select('id, sender_id, content, created_at')
        .eq('stream_id', activeStreamId)
        .order('created_at', { ascending: true })
        .limit(100);
      const rows = (data ?? []) as Array<{ id: string; sender_id: string; content: string; created_at: string }>;
      const profMap = await fetchPublicProfilesMap(rows.map((r) => r.sender_id));
      setChatMsgs(rows.map((r) => ({ id: r.id, content: r.content, created_at: r.created_at, sender: profMap[r.sender_id] })));
    };
    void loadChat();
    const ch = supabase
      .channel(`live-chat:${activeStreamId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat_messages', filter: `stream_id=eq.${activeStreamId}` }, loadChat)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [activeStreamId]);

  const handleCreateBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !title.trim()) return;
    const { data } = await supabase
      .from('live_streams')
      .insert({
        host_id: user.id,
        title: title.trim(),
        category,
        visibility,
        status: scheduledAt ? 'scheduled' : 'live',
        ingest_protocol: 'whip_hls',
        scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        started_at: scheduledAt ? null : new Date().toISOString(),
      })
      .select('*')
      .single();

    setTitle('');
    setScheduledAt('');
    loadStreams();
    if (data) setActiveStream(data as unknown as LiveStream);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !activeStream || !chatText.trim()) return;
    await supabase.from('live_chat_messages').insert({
      stream_id: activeStream.id,
      sender_id: user.id,
      message_type: 'chat',
      content: chatText.trim(),
    });
    setChatText('');
  };

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="z-alert info">
        <Radio size={18} style={{ flexShrink: 0, color: 'var(--brand-cobalt-bright)' }} />
        <div style={{ fontSize: 'var(--text-xs)' }}>
          <strong>Dedicated Broadcast Architecture:</strong> ZUNIVO Live Streaming uses one-to-many WHIP/RTMP → HLS/LL-HLS broadcast delivery (architecturally separate from interactive 100-person WebRTC SFU calls). Live Realtime chat, scheduling, and moderation are active now; HLS CDN video ingest requires configuring a live media ingest endpoint (LiveKit Egress / Mux / Cloudflare Stream).
        </div>
      </div>

      <div className="z-grid-2">
        {user && (
          <form onSubmit={handleCreateBroadcast} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>Start or Schedule Live Broadcast</h2>
            <div>
              <label className="z-label">Broadcast Title</label>
              <input className="z-input" required placeholder="ZUNIVO Creator Q&A" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="z-grid-2" style={{ gap: 8 }}>
              <div>
                <label className="z-label">Category</label>
                <select className="z-select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="Technology">Technology</option>
                  <option value="Education">Education</option>
                  <option value="Gaming">Gaming</option>
                  <option value="Community">Community</option>
                  <option value="Music & Arts">Music &amp; Arts</option>
                </select>
              </div>
              <div>
                <label className="z-label">Audience</label>
                <select className="z-select" value={visibility} onChange={(e) => setVisibility(e.target.value as LiveStream['visibility'])}>
                  <option value="public">Public Broadcast</option>
                  <option value="followers">Followers Only</option>
                  <option value="private">Private Session</option>
                </select>
              </div>
            </div>
            <div>
              <label className="z-label"><Calendar size={12} /> Schedule (Optional)</label>
              <input type="datetime-local" className="z-input" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
            </div>
            <button type="submit" className="z-btn z-btn-primary">
              <Radio size={15} /> {scheduledAt ? 'Schedule Broadcast' : 'Create Live Session'}
            </button>
          </form>
        )}

        {/* Active Live Room & Realtime Chat */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <MessageSquare size={16} /> Live Broadcast Stage &amp; Chat
          </h3>
          {activeStream ? (
            <>
              <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{activeStream.title}</strong>
                  <span className={`z-pill ${activeStream.status === 'live' ? 'danger' : 'info'}`}>{activeStream.status.toUpperCase()}</span>
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', gap: 10 }}>
                  <span><Users size={12} /> {activeStream.viewer_count} viewers</span>
                  <span><Shield size={12} /> Ingest: {activeStream.ingest_protocol}</span>
                </div>
                {!activeStream.playback_url && (
                  <div className="z-alert warning" style={{ padding: 8, fontSize: '11.5px' }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    HLS playback stream awaits ingest CDN configuration; Realtime audience chat is live below.
                  </div>
                )}
              </div>

              <div style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: 8, background: 'var(--bg-input)', borderRadius: 10 }}>
                {chatMsgs.length === 0 ? (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>No live chat messages yet.</div>
                ) : (
                  chatMsgs.map((m) => (
                    <div key={m.id} style={{ fontSize: 'var(--text-xs)' }}>
                      <strong>@{m.sender?.username ?? 'viewer'}:</strong> {m.content}
                    </div>
                  ))
                )}
              </div>

              {user && (
                <form onSubmit={handleSendChat} style={{ display: 'flex', gap: 6 }}>
                  <input className="z-input" placeholder="Send live chat message..." value={chatText} onChange={(e) => setChatText(e.target.value)} />
                  <button type="submit" className="z-btn z-btn-primary z-btn-sm"><Send size={14} /></button>
                </form>
              )}
            </>
          ) : (
            <EmptyState icon={<Radio size={28} />} title="Select a live broadcast" description="Choose an active or scheduled stream below to join live chat." />
          )}
        </div>
      </div>

      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>Live &amp; Scheduled Broadcasts</h3>
        {loading ? (
          <LoadingBlock rows={2} />
        ) : streams.length === 0 ? (
          <EmptyState title="No live broadcasts yet" description="Launch or schedule the first live broadcast above." />
        ) : (
          <div className="z-grid-3">
            {streams.map((st) => (
              <button key={st.id} type="button" className="z-card-elevated" onClick={() => setActiveStream(st)} style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`z-pill ${st.status === 'live' ? 'danger' : 'info'}`}>{st.status}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{st.category}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{st.title}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Host: @{st.host?.username ?? 'creator'}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
