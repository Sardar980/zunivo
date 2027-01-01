import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MessageSquare,
  Phone,
  Search,
  Send,
  ShieldOff,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { supabase } from '../lib/supabase';
import { dispatchVerifiedNotification } from '../lib/notifications';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { FriendDirectoryUser, FriendsHubData, PublicProfile } from '../types/database';

type FriendsTab = 'friends' | 'incoming' | 'sent' | 'recent' | 'blocked';

const EMPTY_HUB: FriendsHubData = {
  friends: [],
  incoming: [],
  sent: [],
  blocked: [],
  recent: [],
};

export const FriendsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { startDirectCall } = useCall();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = (searchParams.get('tab') as FriendsTab | null) ?? 'friends';
  const [tab, setTab] = useState<FriendsTab>(
    ['friends', 'incoming', 'sent', 'recent', 'blocked'].includes(initialTab) ? initialTab : 'friends',
  );

  const [hub, setHub] = useState<FriendsHubData>(EMPTY_HUB);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<FriendDirectoryUser[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'id' | 'link' | null>(null);

  const loadHub = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    const { data, error } = await supabase.rpc('get_friends_hub_data');
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
    } else if (data) {
      setHub(data as FriendsHubData);
    }
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    loadHub();
  }, [loadHub]);

  // Real-time updates for incoming/outgoing friend requests and accepted friendships
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`friends-hub:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' }, () => {
        loadHub();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => {
        loadHub();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, loadHub]);

  // Debounced server-side safe People Search (exact @username, partial username, exact ZNV-... ID)
  const runSearch = useCallback(
    async (raw: string) => {
      if (!user?.id) return;
      const trimmed = raw.trim();
      if (trimmed.replace(/^@+/, '').length < 2 && !/^ZNV-[A-Z0-9]{6,16}$/i.test(trimmed)) {
        setSearchResults([]);
        setSearching(false);
        return;
      }
      setSearching(true);
      const { data, error } = await supabase.rpc('search_users_directory', {
        p_query: trimmed,
        p_limit: 15,
      });
      setSearching(false);
      if (error) {
        setFeedback({ type: 'danger', text: error.message });
        return;
      }
      setSearchResults((data ?? []) as FriendDirectoryUser[]);
    },
    [user?.id],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      runSearch(query);
    }, 260);
    return () => clearTimeout(t);
  }, [query, runSearch]);

  const switchTab = (next: FriendsTab) => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const runAction = async (
    key: string,
    fn: () => Promise<{ error: { message: string } | null }>,
    successMsg: string,
  ) => {
    setBusyId(key);
    setFeedback(null);
    const { error } = await fn();
    setBusyId(null);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setFeedback({ type: 'success', text: successMsg });
    await Promise.all([loadHub(), query.trim() ? runSearch(query) : Promise.resolve()]);
  };

  const handleStartDirectChat = async (targetId: string) => {
    setBusyId(`dm:${targetId}`);
    setFeedback(null);
    const { data, error } = await supabase.rpc('start_direct_conversation', { p_target_id: targetId });
    setBusyId(null);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    const convId = (data as { conversation_id?: string } | null)?.conversation_id;
    navigate(convId ? `/chats?c=${convId}` : '/chats');
  };

  const handleStartDirectCall = async (targetId: string, callType: 'voice_1to1' | 'video_1to1') => {
    setBusyId(`call:${callType}:${targetId}`);
    setFeedback(null);
    const found: PublicProfile | undefined =
      hub.friends.find((f) => f.profile.id === targetId)?.profile ??
      hub.recent.find((r) => r.profile.id === targetId)?.profile ??
      searchResults.find((u) => u.id === targetId);
    const target: PublicProfile = found ?? {
      id: targetId,
      zunivo_uid: '',
      username: 'contact',
      display_name: 'ZUNIVO Contact',
      bio: '',
      avatar_url: null,
      is_verified: false,
      is_online: false,
    };
    const res = await startDirectCall(target, callType === 'video_1to1' ? 'video' : 'voice');
    setBusyId(null);
    if (!res.ok && res.error) {
      setFeedback({ type: 'danger', text: res.error });
    }
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 920, margin: '0 auto' }}>
        <PermissionDeniedState
          title="Sign in to access ZUNIVO Friends & People Search"
          description="Search verified users by @username or permanent ZUNIVO ID, manage friend requests, recent contacts, and privacy controls."
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1020, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Identity Card + Copy Permanent ZUNIVO ID */}
      {profile && (
        <div className="z-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <UserAvatar name={profile.display_name} src={profile.avatar_url} size={46} online />
            <div style={{ minWidth: 0 }}>
              <div className="font-display truncate" style={{ fontWeight: 800, fontSize: 'var(--text-base)' }}>
                {profile.display_name}
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                @{profile.username} • Permanent ID: <span className="font-mono">{profile.zunivo_uid}</span>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(profile.zunivo_uid);
                setCopiedKey('id');
                setTimeout(() => setCopiedKey(null), 1800);
              }}
            >
              <Copy size={13} /> {copiedKey === 'id' ? 'ID Copied' : 'Copy ZUNIVO ID'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(`${window.location.origin}/u/${profile.username}`);
                setCopiedKey('link');
                setTimeout(() => setCopiedKey(null), 1800);
              }}
            >
              <Copy size={13} /> {copiedKey === 'link' ? 'Link Copied' : 'Share Profile Link'}
            </button>
          </div>
        </div>
      )}

      {/* People Search Card */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Search size={16} /> Find People by @username or Exact ZUNIVO ID
          </h2>
          <span className="z-pill info">Zero-PII Safe Search</span>
        </div>
        <div style={{ position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-muted)' }} />
          <input
            id="friends-people-search"
            type="search"
            className="z-input"
            style={{ paddingLeft: 34 }}
            placeholder="Search @username, partial name, or exact ZNV-XXXXXXXXXX..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {searching && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Searching directory...</div>}

        {!searching && query.trim().length >= 2 && searchResults.length === 0 && (
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', padding: '6px 2px' }}>
            No matching ZUNIVO accounts found for &ldquo;{query.trim()}&rdquo;. Check spelling or enter an exact permanent ZUNIVO ID (e.g. ZNV-...).
          </div>
        )}

        {searchResults.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {searchResults.map((u) => (
              <div
                key={u.id}
                className="z-card-elevated"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}
              >
                <Link
                  to={`/u/${encodeURIComponent(u.username)}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, textDecoration: 'none', color: 'inherit' }}
                >
                  <UserAvatar name={u.display_name} src={u.avatar_url} size={40} online={u.is_online} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                      {u.display_name} {u.is_verified && <span className="z-pill info" style={{ marginLeft: 4 }}>Verified</span>}
                    </div>
                    <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      @{u.username} • <span className="font-mono">{u.zunivo_uid}</span>
                    </div>
                  </div>
                </Link>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {u.relationship_status === 'none' && (
                    <button
                      type="button"
                      className="z-btn z-btn-primary z-btn-sm"
                      disabled={busyId === `send:${u.id}`}
                      onClick={() =>
                        runAction(
                          `send:${u.id}`,
                          async () => await supabase.rpc('send_friend_request', { p_target_id: u.id }),
                          `Friend request sent to @${u.username}.`,
                        )
                      }
                    >
                      <UserPlus size={14} /> Add Friend
                    </button>
                  )}
                  {u.relationship_status === 'outgoing_pending' && u.request_id && (
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      disabled={busyId === `cancel:${u.request_id}`}
                      onClick={() =>
                        runAction(
                          `cancel:${u.request_id}`,
                          async () => await supabase.rpc('cancel_friend_request', { p_request_id: u.request_id, p_mode: 'cancelled' }),
                          `Cancelled friend request to @${u.username}.`,
                        )
                      }
                    >
                      <X size={14} /> Cancel Request
                    </button>
                  )}
                  {u.relationship_status === 'incoming_pending' && u.request_id && (
                    <>
                      <button
                        type="button"
                        className="z-btn z-btn-primary z-btn-sm"
                        disabled={busyId === `acc:${u.request_id}`}
                        onClick={() =>
                          runAction(
                            `acc:${u.request_id}`,
                            async () => await supabase.rpc('accept_friend_request', { p_request_id: u.request_id }),
                            `You are now friends with @${u.username}!`,
                          )
                        }
                      >
                        <Check size={14} /> Accept
                      </button>
                      <button
                        type="button"
                        className="z-btn z-btn-secondary z-btn-sm"
                        disabled={busyId === `rej:${u.request_id}`}
                        onClick={() =>
                          runAction(
                            `rej:${u.request_id}`,
                            async () => await supabase.rpc('reject_friend_request', { p_request_id: u.request_id }),
                            `Declined request from @${u.username}.`,
                          )
                        }
                      >
                        <X size={14} /> Reject
                      </button>
                    </>
                  )}
                  {u.relationship_status === 'friends' && (
                    <>
                      <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => handleStartDirectChat(u.id)}>
                        <MessageSquare size={14} /> Chat
                      </button>
                      <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleStartDirectCall(u.id, 'voice_1to1')}>
                        <Phone size={14} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    title="Block user"
                    disabled={busyId === `blk:${u.id}`}
                    onClick={() =>
                      runAction(
                        `blk:${u.id}`,
                        async () => await supabase.rpc('block_user', { p_target_id: u.id }),
                        `Blocked @${u.username}. Pending requests and friendships were removed.`,
                      )
                    }
                  >
                    <Ban size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} role="status">
          {feedback.type === 'success' ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <AlertCircle size={16} style={{ flexShrink: 0 }} />}
          <span style={{ fontSize: 'var(--text-xs)' }}>{feedback.text}</span>
        </div>
      )}

      {/* Friends Hub Tabs */}
      <div className="z-hscroll" role="tablist">
        {([
          { id: 'friends', label: `Friends (${hub.friends.length})`, icon: <Users size={14} /> },
          { id: 'incoming', label: `Incoming (${hub.incoming.length})`, icon: <UserCheck size={14} /> },
          { id: 'sent', label: `Sent (${hub.sent.length})`, icon: <Send size={14} /> },
          { id: 'recent', label: `Recent Contacts (${hub.recent.length})`, icon: <Clock size={14} /> },
          { id: 'blocked', label: `Blocked (${hub.blocked.length})`, icon: <ShieldOff size={14} /> },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`z-btn z-btn-sm ${tab === t.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => switchTab(t.id)}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingBlock rows={3} />
      ) : (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* FRIENDS LIST */}
          {tab === 'friends' && (
            hub.friends.length === 0 ? (
              <EmptyState
                icon={<Users size={26} />}
                title="No friends connected yet"
                description="Use People Search above to find friends by @username or ZUNIVO ID and send your first friend request."
              />
            ) : (
              hub.friends.map((f) => (
                <div key={f.friendship_id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}>
                  <Link to={`/u/${encodeURIComponent(f.profile.username)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
                    <UserAvatar name={f.profile.display_name} src={f.profile.avatar_url} size={42} online={f.profile.is_online} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{f.profile.display_name}</div>
                      <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        @{f.profile.username} • <span className="font-mono">{f.profile.zunivo_uid}</span>
                      </div>
                    </div>
                  </Link>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => handleStartDirectChat(f.profile.id)}>
                      <MessageSquare size={14} /> Message
                    </button>
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleStartDirectCall(f.profile.id, 'voice_1to1')} title="Voice Call">
                      <Phone size={14} />
                    </button>
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleStartDirectCall(f.profile.id, 'video_1to1')} title="Video Call">
                      <Video size={14} />
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-ghost z-btn-sm"
                      disabled={busyId === `unf:${f.profile.id}`}
                      onClick={() =>
                        runAction(
                          `unf:${f.profile.id}`,
                          async () => await supabase.rpc('unfriend_user', { p_target_id: f.profile.id }),
                          `Removed @${f.profile.username} from your friends list.`,
                        )
                      }
                    >
                      <UserMinus size={14} /> Unfriend
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-danger z-btn-sm"
                      disabled={busyId === `blk:${f.profile.id}`}
                      onClick={() =>
                        runAction(
                          `blk:${f.profile.id}`,
                          async () => await supabase.rpc('block_user', { p_target_id: f.profile.id }),
                          `Blocked @${f.profile.username}.`,
                        )
                      }
                    >
                      <Ban size={14} /> Block
                    </button>
                  </div>
                </div>
              ))
            )
          )}

          {/* INCOMING REQUESTS */}
          {tab === 'incoming' && (
            hub.incoming.length === 0 ? (
              <EmptyState
                icon={<UserCheck size={26} />}
                title="No pending incoming requests"
                description="When someone sends you a friend request, it appears here in real time with Accept and Reject controls."
              />
            ) : (
              hub.incoming.map((req) => (
                <div key={req.request_id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}>
                  <Link to={`/u/${encodeURIComponent(req.profile.username)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
                    <UserAvatar name={req.profile.display_name} src={req.profile.avatar_url} size={42} online={req.profile.is_online} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{req.profile.display_name}</div>
                      <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        @{req.profile.username} • <span className="font-mono">{req.profile.zunivo_uid}</span>
                      </div>
                    </div>
                  </Link>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="z-btn z-btn-primary z-btn-sm"
                      disabled={busyId === `acc:${req.request_id}`}
                      onClick={() =>
                        runAction(
                          `acc:${req.request_id}`,
                          async () => await supabase.rpc('accept_friend_request', { p_request_id: req.request_id }),
                          `Accepted friend request from @${req.profile.username}!`,
                        )
                      }
                    >
                      <Check size={14} /> Accept
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      disabled={busyId === `rej:${req.request_id}`}
                      onClick={() =>
                        runAction(
                          `rej:${req.request_id}`,
                          async () => await supabase.rpc('reject_friend_request', { p_request_id: req.request_id }),
                          `Declined request from @${req.profile.username}.`,
                        )
                      }
                    >
                      <X size={14} /> Reject
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-danger z-btn-sm"
                      disabled={busyId === `blk:${req.profile.id}`}
                      onClick={() =>
                        runAction(
                          `blk:${req.profile.id}`,
                          async () => await supabase.rpc('block_user', { p_target_id: req.profile.id }),
                          `Blocked @${req.profile.username}.`,
                        )
                      }
                    >
                      <Ban size={14} /> Block
                    </button>
                  </div>
                </div>
              ))
            )
          )}

          {/* SENT REQUESTS */}
          {tab === 'sent' && (
            hub.sent.length === 0 ? (
              <EmptyState
                icon={<Send size={26} />}
                title="No pending sent requests"
                description="Requests you send will stay here until accepted, declined, cancelled, or withdrawn."
              />
            ) : (
              hub.sent.map((req) => (
                <div key={req.request_id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}>
                  <Link to={`/u/${encodeURIComponent(req.profile.username)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
                    <UserAvatar name={req.profile.display_name} src={req.profile.avatar_url} size={42} online={req.profile.is_online} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{req.profile.display_name}</div>
                      <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        @{req.profile.username} • Sent {new Date(req.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </Link>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      disabled={busyId === `can:${req.request_id}`}
                      onClick={() =>
                        runAction(
                          `can:${req.request_id}`,
                          async () => await supabase.rpc('cancel_friend_request', { p_request_id: req.request_id, p_mode: 'withdrawn' }),
                          `Withdrew request sent to @${req.profile.username}.`,
                        )
                      }
                    >
                      <X size={14} /> Withdraw / Cancel
                    </button>
                  </div>
                </div>
              ))
            )
          )}

          {/* RECENT CONTACTS */}
          {tab === 'recent' && (
            hub.recent.length === 0 ? (
              <EmptyState
                icon={<Clock size={26} />}
                title="No recent contacts yet"
                description="People you exchange direct messages or 1:1 calls with appear here automatically."
              />
            ) : (
              hub.recent.map((c) => (
                <div key={c.profile.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}>
                  <Link to={`/u/${encodeURIComponent(c.profile.username)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
                    <UserAvatar name={c.profile.display_name} src={c.profile.avatar_url} size={40} online={c.profile.is_online} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                        {c.profile.display_name} {c.is_friend && <span className="z-pill success" style={{ marginLeft: 4 }}>Friend</span>}
                      </div>
                      <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        @{c.profile.username} • Recent {c.source}
                      </div>
                    </div>
                  </Link>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => handleStartDirectChat(c.profile.id)}>
                      <MessageSquare size={14} /> Chat
                    </button>
                    {!c.is_friend && (
                      <button
                        type="button"
                        className="z-btn z-btn-secondary z-btn-sm"
                        onClick={() =>
                          runAction(
                            `addrec:${c.profile.id}`,
                            async () => await supabase.rpc('send_friend_request', { p_target_id: c.profile.id }),
                            `Friend request sent to @${c.profile.username}.`,
                          )
                        }
                      >
                        <UserPlus size={14} /> Add Friend
                      </button>
                    )}
                  </div>
                </div>
              ))
            )
          )}

          {/* BLOCKED USERS */}
          {tab === 'blocked' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Need advanced Blacklist Management, search, or user reporting?
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Link to="/blocked?tab=blocked" className="z-btn z-btn-secondary z-btn-sm">
                    <ShieldOff size={13} /> Open Blocked Users
                  </Link>
                  <Link to="/blocked?tab=blacklist" className="z-btn z-btn-danger z-btn-sm">
                    <Ban size={13} /> Blacklist Management
                  </Link>
                </div>
              </div>
              {hub.blocked.length === 0 ? (
                <EmptyState
                  icon={<ShieldOff size={26} />}
                  title="No blocked users"
                  description="Users you block cannot view your profile, send friend requests, message you, share media, or call you."
                />
              ) : (
                hub.blocked.map((b) => (
                  <div key={b.block_id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <UserAvatar name={b.profile.display_name} src={b.profile.avatar_url} size={40} />
                      <div style={{ minWidth: 0 }}>
                        <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{b.profile.display_name}</div>
                        <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                          @{b.profile.username} • Blocked {new Date(b.blocked_at).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      disabled={busyId === `unblk:${b.profile.id}`}
                      onClick={() => {
                        if (!window.confirm(`Unblock @${b.profile.username}? Deleted conversations will not be restored.`)) return;
                        runAction(
                          `unblk:${b.profile.id}`,
                          async () => await supabase.rpc('unblock_user', { p_target_id: b.profile.id }),
                          `Unblocked @${b.profile.username}.`,
                        );
                      }}
                    >
                      Unblock
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
