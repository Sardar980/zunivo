import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  FileText,
  Globe,
  Lock,
  Megaphone,
  Paperclip,
  Pin,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { BrandFooter } from '../components/BrandMark';
import { EmptyState, LoadingBlock, PermissionDeniedState } from '../components/StatusViews';
import type { BroadcastChannel, ChannelPost } from '../types/database';

interface ChannelMembership {
  channel_id: string;
  role: 'owner' | 'admin' | 'subscriber';
  is_muted: boolean;
}

const CHANNEL_REACTIONS = ['🔥', '❤️', '👏', '👍', '🎉'];

export const ChannelsPage: React.FC = () => {
  const { user } = useAuth();
  const [channels, setChannels] = useState<BroadcastChannel[]>([]);
  const [memberships, setMemberships] = useState<Record<string, ChannelMembership>>({});
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [posts, setPosts] = useState<ChannelPost[]>([]);
  const [reactionCounts, setReactionCounts] = useState<Record<string, Record<string, number>>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

  // Create Channel Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPublic, setNewPublic] = useState(true);
  const [creating, setCreating] = useState(false);

  // Publish Broadcast Post
  const [postBody, setPostBody] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [publishing, setPublishing] = useState(false);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    const [{ data: chData }, memRes] = await Promise.all([
      supabase.from('broadcast_channels').select('*').order('subscriber_count', { ascending: false }).limit(60),
      user?.id
        ? supabase.from('channel_members').select('channel_id, role, is_muted').eq('user_id', user.id)
        : Promise.resolve({ data: [] }),
    ]);

    const list = (chData ?? []) as unknown as BroadcastChannel[];
    setChannels(list);
    const map: Record<string, ChannelMembership> = {};
    for (const m of (memRes.data ?? []) as unknown as ChannelMembership[]) {
      map[m.channel_id] = m;
    }
    setMemberships(map);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? null,
    [channels, activeChannelId],
  );

  const myMembership = activeChannelId ? memberships[activeChannelId] ?? null : null;
  const canPublish = Boolean(
    user?.id &&
      activeChannel &&
      (activeChannel.owner_id === user.id || myMembership?.role === 'owner' || myMembership?.role === 'admin'),
  );

  const loadPosts = useCallback(async (channelId: string) => {
    setLoadingPosts(true);
    const { data } = await supabase
      .from('channel_posts')
      .select('*')
      .eq('channel_id', channelId)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(100);
    const list = (data ?? []) as unknown as ChannelPost[];
    setPosts(list);

    if (list.length > 0) {
      const { data: rx } = await supabase
        .from('channel_post_reactions')
        .select('post_id, emoji')
        .in('post_id', list.map((p) => p.id));
      const counts: Record<string, Record<string, number>> = {};
      for (const r of (rx ?? []) as Array<{ post_id: string; emoji: string }>) {
        if (!counts[r.post_id]) counts[r.post_id] = {};
        counts[r.post_id][r.emoji] = (counts[r.post_id][r.emoji] ?? 0) + 1;
      }
      setReactionCounts(counts);
    } else {
      setReactionCounts({});
    }
    setLoadingPosts(false);
  }, []);

  useEffect(() => {
    if (!activeChannelId) {
      setPosts([]);
      return;
    }
    void loadPosts(activeChannelId);
    const ch = supabase
      .channel(`broadcast-channel:${activeChannelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'channel_posts', filter: `channel_id=eq.${activeChannelId}` }, () => {
        void loadPosts(activeChannelId);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [activeChannelId, loadPosts]);

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !newName.trim() || !newUsername.trim()) return;
    const cleanHandle = newUsername.trim().replace(/^@+/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(cleanHandle)) {
      setFeedback({ type: 'danger', text: 'Channel handle must be 3–32 lowercase letters, numbers, or underscores.' });
      return;
    }
    setCreating(true);
    const { data, error } = await supabase
      .from('broadcast_channels')
      .insert({
        owner_id: user.id,
        name: newName.trim(),
        username: cleanHandle,
        description: newDesc.trim(),
        is_public: newPublic,
      })
      .select('*')
      .single();
    if (error || !data) {
      setCreating(false);
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not create channel.' });
      return;
    }
    await supabase.from('channel_members').insert({
      channel_id: data.id,
      user_id: user.id,
      role: 'owner',
    });
    setCreating(false);
    setCreateOpen(false);
    setNewName('');
    setNewUsername('');
    setNewDesc('');
    setFeedback({ type: 'success', text: `Broadcast channel @${cleanHandle} created.` });
    await loadChannels();
    setActiveChannelId(data.id);
  };

  const handleToggleSubscribe = async (ch: BroadcastChannel) => {
    if (!user?.id) return;
    const existing = memberships[ch.id];
    if (existing) {
      if (existing.role === 'owner') {
        setFeedback({ type: 'info', text: 'Channel owners cannot unsubscribe from their own channel.' });
        return;
      }
      await supabase.from('channel_members').delete().eq('channel_id', ch.id).eq('user_id', user.id);
      setFeedback({ type: 'info', text: `Unsubscribed from ${ch.name}.` });
    } else {
      await supabase.from('channel_members').insert({ channel_id: ch.id, user_id: user.id, role: 'subscriber' });
      setFeedback({ type: 'success', text: `Subscribed to ${ch.name}.` });
    }
    await loadChannels();
  };

  const handleToggleMute = async (ch: BroadcastChannel) => {
    if (!user?.id) return;
    const existing = memberships[ch.id];
    if (!existing) return;
    await supabase
      .from('channel_members')
      .update({ is_muted: !existing.is_muted })
      .eq('channel_id', ch.id)
      .eq('user_id', user.id);
    await loadChannels();
  };

  const handlePublishBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !activeChannel || !canPublish) return;
    if (!postBody.trim() && !postFile) return;

    setPublishing(true);
    let mediaUrl: string | null = null;
    let mediaType: 'image' | 'video' | 'document' | null = null;
    let mediaFilename: string | null = null;

    if (postFile) {
      const path = `${user.id}/channels/${activeChannel.id}/${Date.now()}_${postFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('post-media').upload(path, postFile);
      if (upErr) {
        setPublishing(false);
        setFeedback({ type: 'danger', text: `Media upload failed: ${upErr.message}` });
        return;
      }
      const { data: signed } = await supabase.storage.from('post-media').createSignedUrl(path, 60 * 60 * 24 * 30);
      mediaUrl = signed?.signedUrl ?? null;
      mediaFilename = postFile.name;
      mediaType = postFile.type.startsWith('image/')
        ? 'image'
        : postFile.type.startsWith('video/')
          ? 'video'
          : 'document';
    }

    const { error } = await supabase.from('channel_posts').insert({
      channel_id: activeChannel.id,
      author_id: user.id,
      body: postBody.trim(),
      media_url: mediaUrl,
      media_type: mediaType,
      media_filename: mediaFilename,
    });
    setPublishing(false);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setPostBody('');
    setPostFile(null);
    await loadPosts(activeChannel.id);
  };

  const handleReactPost = async (postId: string, emoji: string) => {
    if (!user?.id || !activeChannelId) return;
    const { error } = await supabase.from('channel_post_reactions').insert({
      post_id: postId,
      user_id: user.id,
      emoji,
    });
    if (error) {
      await supabase
        .from('channel_post_reactions')
        .delete()
        .eq('post_id', postId)
        .eq('user_id', user.id)
        .eq('emoji', emoji);
    }
    await loadPosts(activeChannelId);
  };

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [channels, search]);

  if (!user) {
    return (
      <div style={{ maxWidth: 980, margin: '0 auto' }}>
        <PermissionDeniedState
          title="Sign in for ZUNIVO Broadcast Channels"
          description="Follow public or private creator channels, receive announcements, and broadcast to unlimited subscribers — completely separate from personal and group chats."
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1140, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        className="z-card"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          background: 'linear-gradient(135deg, rgba(99,102,241,0.16) 0%, rgba(59,130,246,0.1) 60%, var(--bg-surface) 100%)',
        }}
      >
        <div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Megaphone size={20} style={{ color: 'var(--brand-cobalt-bright)' }} /> ZUNIVO Broadcast Channels
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
            One-to-many Telegram-style public &amp; private channels with admin-only publishing, pinned announcements, and subscriber counts — kept cleanly separate from Chats &amp; Groups.
          </p>
        </div>
        <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setCreateOpen(true)}>
          <Plus size={15} /> Create Channel
        </button>
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} style={{ fontSize: 'var(--text-xs)' }}>
          <span style={{ flex: 1 }}>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      <div className="z-grid-2" style={{ alignItems: 'start' }}>
        {/* Channel Discovery & Subscriptions */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: 11, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="z-input"
              style={{ paddingLeft: 32 }}
              placeholder="Discover channels by name or @handle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {loading ? (
            <LoadingBlock rows={2} />
          ) : filteredChannels.length === 0 ? (
            <EmptyState
              icon={<Megaphone size={28} />}
              title="No channels yet"
              description="Create the first ZUNIVO Broadcast Channel to share updates, announcements, and media with subscribers."
              action={
                <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setCreateOpen(true)}>
                  Create Channel
                </button>
              }
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredChannels.map((ch) => {
                const sub = memberships[ch.id];
                const selected = ch.id === activeChannelId;
                return (
                  <div
                    key={ch.id}
                    className="z-card-elevated"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      borderColor: selected ? 'var(--brand-cobalt-bright)' : undefined,
                      cursor: 'pointer',
                    }}
                    onClick={() => setActiveChannelId(ch.id)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {ch.is_public ? <Globe size={13} style={{ color: 'var(--brand-cobalt-bright)' }} /> : <Lock size={13} style={{ color: 'var(--status-warning)' }} />}
                        <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{ch.name}</span>
                      </div>
                      <div className="truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        @{ch.username} • {ch.subscriber_count} {ch.subscriber_count === 1 ? 'subscriber' : 'subscribers'}
                      </div>
                      {ch.description && (
                        <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                          {ch.description}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={`z-btn z-btn-sm ${sub ? 'z-btn-secondary' : 'z-btn-primary'}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleSubscribe(ch);
                      }}
                    >
                      {sub ? (sub.role === 'owner' ? 'Owner' : <><Check size={12} /> Joined</>) : 'Subscribe'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Active Channel Broadcast Feed */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!activeChannel ? (
            <EmptyState
              icon={<Megaphone size={30} />}
              title="Select a Broadcast Channel"
              description="Open any channel on the left to read announcements, react to posts, or broadcast updates if you are an admin."
            />
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <h3 className="font-display truncate" style={{ fontSize: 'var(--text-lg)', fontWeight: 800 }}>
                    {activeChannel.name}
                  </h3>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>@{activeChannel.username}</span>
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Users size={12} /> {activeChannel.subscriber_count} subscribers
                    </span>
                    <span>•</span>
                    <span>{activeChannel.is_public ? 'Public' : 'Private'}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {myMembership && (
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleToggleMute(activeChannel)}>
                      {myMembership.is_muted ? <><Bell size={13} /> Unmute</> : <><BellOff size={13} /> Mute</>}
                    </button>
                  )}
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={async () => {
                      const inviteUrl = `${window.location.origin}/channels?handle=${encodeURIComponent(activeChannel.username)}`;
                      await shareViaNativeSheet({ title: activeChannel.name, text: `Join @${activeChannel.username} on ZUNIVO Channels`, url: inviteUrl });
                      setFeedback({ type: 'info', text: 'Channel invite link shared / copied.' });
                    }}
                  >
                    <Share2 size={13} /> Share
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(activeChannel.invite_code);
                      setFeedback({ type: 'info', text: `Invite code ${activeChannel.invite_code} copied.` });
                    }}
                    title="Copy Invite Code"
                  >
                    <Copy size={13} />
                  </button>
                </div>
              </div>

              {/* Admin-Only Broadcast Composer */}
              {canPublish ? (
                <form onSubmit={handlePublishBroadcast} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--brand-cobalt-bright)' }}>
                    Admin Broadcast Composer
                  </div>
                  <textarea
                    className="z-textarea"
                    rows={2}
                    placeholder="Broadcast an announcement to all subscribers..."
                    value={postBody}
                    onChange={(e) => setPostBody(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer' }}>
                      <Paperclip size={13} /> {postFile ? postFile.name.slice(0, 18) : 'Attach Media / Doc'}
                      <input type="file" hidden onChange={(e) => setPostFile(e.target.files?.[0] ?? null)} />
                    </label>
                    <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={publishing}>
                      <Send size={13} /> {publishing ? 'Broadcasting...' : 'Broadcast Post'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>
                  Only channel owners and admins can publish broadcasts here. Subscribers can read and react.
                </div>
              )}

              {/* Broadcast Posts Feed */}
              {loadingPosts ? (
                <LoadingBlock rows={2} />
              ) : posts.length === 0 ? (
                <EmptyState title="No broadcasts yet" description="Announcements published to this channel will appear here." />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {posts.map((p) => (
                    <div key={p.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {p.is_pinned && <span className="z-pill info"><Pin size={10} /> Pinned</span>}
                          <span>{new Date(p.created_at).toLocaleString()}</span>
                        </span>
                        {canPublish && (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="z-btn z-btn-ghost z-btn-sm"
                              style={{ padding: '2px 6px' }}
                              onClick={async () => {
                                await supabase.from('channel_posts').update({ is_pinned: !p.is_pinned }).eq('id', p.id);
                                void loadPosts(activeChannel.id);
                              }}
                              title={p.is_pinned ? 'Unpin' : 'Pin announcement'}
                            >
                              <Pin size={12} />
                            </button>
                            <button
                              type="button"
                              className="z-btn z-btn-ghost z-btn-sm"
                              style={{ padding: '2px 6px', color: 'var(--status-danger)' }}
                              onClick={async () => {
                                await supabase.from('channel_posts').delete().eq('id', p.id);
                                void loadPosts(activeChannel.id);
                              }}
                              title="Delete broadcast"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </div>

                      {p.media_type === 'image' && p.media_url && (
                        <img src={p.media_url} alt={p.media_filename ?? 'Broadcast media'} style={{ borderRadius: 10, maxHeight: 280, objectFit: 'cover' }} />
                      )}
                      {p.media_type === 'video' && p.media_url && (
                        <video src={p.media_url} controls style={{ borderRadius: 10, maxHeight: 280, width: '100%' }} />
                      )}
                      {p.media_type === 'document' && p.media_url && (
                        <a href={p.media_url} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'underline', fontSize: 'var(--text-xs)' }}>
                          <FileText size={14} /> {p.media_filename || 'Download Attachment'}
                        </a>
                      )}
                      {p.body && <div className="break-words" style={{ fontSize: 'var(--text-sm)' }}>{p.body}</div>}

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {CHANNEL_REACTIONS.map((em) => {
                          const cnt = reactionCounts[p.id]?.[em] ?? 0;
                          return (
                            <button
                              key={em}
                              type="button"
                              className="z-pill"
                              style={{ cursor: 'pointer', fontSize: 11.5 }}
                              onClick={() => void handleReactPost(p.id, em)}
                            >
                              {em} {cnt > 0 ? cnt : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Create Broadcast Channel Modal */}
      {createOpen && (
        <div className="z-modal-backdrop" onClick={() => setCreateOpen(false)} role="dialog" aria-modal="true">
          <form className="z-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateChannel} style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Create Broadcast Channel</h3>
              <button type="button" className="z-btn-icon" onClick={() => setCreateOpen(false)}><X size={17} /></button>
            </div>
            <input className="z-input" placeholder="Channel Name (e.g. ZUNIVO Official Updates)" value={newName} onChange={(e) => setNewName(e.target.value)} required />
            <input className="z-input" placeholder="Unique @handle (e.g. zunivo_news)" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} required />
            <textarea className="z-textarea" rows={2} placeholder="Channel description..." value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
              <input type="checkbox" checked={newPublic} onChange={(e) => setNewPublic(e.target.checked)} />
              Public channel (searchable by everyone on ZUNIVO)
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={creating}>
                {creating ? 'Creating...' : 'Create Channel'}
              </button>
            </div>
          </form>
        </div>
      )}

      <BrandFooter />
    </div>
  );
};
