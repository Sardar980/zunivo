import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Check,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { supabase } from '../lib/supabase';
import { BrandFooter } from '../components/BrandMark';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { CallHistoryItem, FriendsHubData, PublicProfile } from '../types/database';

function formatHistoryDuration(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const CallsPage: React.FC = () => {
  const { user } = useAuth();
  const { startDirectCall, startGroupCall, acceptIncomingCall, callState } = useCall();
  const [searchParams, setSearchParams] = useSearchParams();

  const [friends, setFriends] = useState<PublicProfile[]>([]);
  const [history, setHistory] = useState<CallHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'missed' | 'group'>('all');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Group Call Picker Modal
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [groupSelected, setGroupSelected] = useState<PublicProfile[]>([]);
  const [groupTitle, setGroupTitle] = useState('');

  const loadData = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: hubData }, { data: histData }] = await Promise.all([
      supabase.rpc('get_friends_hub_data'),
      supabase.rpc('get_my_call_history', { p_limit: 35 }),
    ]);
    const hub = hubData as FriendsHubData | null;
    setFriends((hub?.friends ?? []).map((f) => f.profile));
    setHistory((histData ?? []) as CallHistoryItem[]);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Refresh call history automatically when a call ends
  useEffect(() => {
    if (callState === 'idle' && user?.id) {
      void loadData();
    }
  }, [callState, user?.id, loadData]);

  // Handle Android FCM or notification deep-link answering (?callId=...&action=answer)
  useEffect(() => {
    const callId = searchParams.get('callId');
    const action = searchParams.get('action');
    if (callId && action === 'answer' && user?.id) {
      setSearchParams({}, { replace: true });
      void acceptIncomingCall(callId);
    }
  }, [searchParams, setSearchParams, user?.id, acceptIncomingCall]);

  const filteredFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter(
      (f) =>
        f.display_name.toLowerCase().includes(q) ||
        f.username.toLowerCase().includes(q) ||
        f.zunivo_uid.toLowerCase().includes(q),
    );
  }, [friends, search]);

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (historyFilter === 'missed' && !['missed', 'declined', 'busy'].includes(item.status)) return false;
      if (historyFilter === 'group' && !item.is_group) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const names = item.peers.map((p) => `${p.display_name} ${p.username}`).join(' ').toLowerCase();
        return names.includes(q) || (item.title ?? '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [history, historyFilter, search]);

  const handleCallFriend = async (friend: PublicProfile, mode: 'voice' | 'video') => {
    setFeedback(null);
    const res = await startDirectCall(friend, mode);
    if (!res.ok && res.error) setFeedback(res.error);
  };

  const handleLaunchGroupCall = async (mode: 'voice' | 'video') => {
    if (groupSelected.length === 0) return;
    setFeedback(null);
    setGroupPickerOpen(false);
    const targets = [...groupSelected];
    const title = groupTitle.trim() || undefined;
    setGroupSelected([]);
    setGroupTitle('');
    const res = await startGroupCall(targets, mode, title);
    if (!res.ok && res.error) setFeedback(res.error);
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 960, margin: '0 auto' }}>
        <PermissionDeniedState
          title="Sign in for Direct Voice & Video Calling"
          description="Call your ZUNIVO friends directly with one tap — encrypted WebRTC audio & video, group calls, screen sharing, and incoming call alerts with zero room codes."
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1040, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header Banner */}
      <div
        className="z-card"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          background: 'linear-gradient(135deg, rgba(59,130,246,0.14) 0%, rgba(99,102,241,0.08) 60%, var(--bg-surface) 100%)',
        }}
      >
        <div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <PhoneCall size={20} style={{ color: 'var(--brand-cobalt-bright)' }} /> Direct Voice &amp; Video Calls
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 3 }}>
            Tap any friend to ring them directly with encrypted WebRTC audio or HD video — no room codes required.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="z-btn z-btn-primary z-btn-sm"
            onClick={() => setGroupPickerOpen(true)}
            disabled={friends.length === 0}
          >
            <Users size={15} /> New Group Call
          </button>
          <Link to="/friends" className="z-btn z-btn-secondary z-btn-sm">
            <UserPlus size={15} /> Find Friends
          </Link>
        </div>
      </div>

      {feedback && (
        <div className="z-alert warning" role="status">
          <span style={{ fontSize: 'var(--text-xs)', flex: 1 }}>{feedback}</span>
          <button type="button" className="z-btn-icon" style={{ width: 26, height: 26 }} onClick={() => setFeedback(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Search Bar */}
      <div style={{ position: 'relative' }}>
        <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }} />
        <input
          type="search"
          className="z-input"
          style={{ paddingLeft: 36 }}
          placeholder="Search friends or recent calls by name or @username..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* Direct Call Friends List */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
            Friends Ready to Call ({filteredFriends.length})
          </h3>
          <span className="z-pill success">
            <ShieldCheck size={12} /> DTLS-SRTP Encrypted
          </span>
        </div>

        {loading ? (
          <LoadingBlock rows={2} />
        ) : filteredFriends.length === 0 ? (
          <EmptyState
            icon={<Users size={28} />}
            title={search ? 'No matching friends' : 'Add friends to start direct calls'}
            description="Search for people by @username or permanent ZUNIVO ID in Friends to place instant 1:1 and group voice or video calls."
            action={
              <Link to="/friends" className="z-btn z-btn-primary z-btn-sm">
                <UserPlus size={14} /> Open Friends Hub
              </Link>
            }
          />
        ) : (
          <div className="z-grid-2" style={{ gap: 10 }}>
            {filteredFriends.map((f) => (
              <div
                key={f.id}
                className="z-card-elevated"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
              >
                <Link
                  to={`/u/${encodeURIComponent(f.username)}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}
                >
                  <UserAvatar name={f.display_name} src={f.avatar_url} size={42} online={f.is_online} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                      {f.display_name}
                    </div>
                    <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      @{f.username} • {f.is_online ? 'Online' : 'Offline'}
                    </div>
                  </div>
                </Link>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={() => void handleCallFriend(f, 'voice')}
                    aria-label={`Voice call ${f.display_name}`}
                    title="Direct Voice Call"
                  >
                    <PhoneCall size={14} /> Voice
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-primary z-btn-sm"
                    onClick={() => void handleCallFriend(f, 'video')}
                    aria-label={`Video call ${f.display_name}`}
                    title="Direct Video Call"
                  >
                    <Video size={14} /> Video
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Call History */}
      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
            Recent Calls ({filteredHistory.length})
          </h3>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['all', 'missed', 'group'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`z-pill ${historyFilter === f ? 'info' : ''}`}
                style={{ cursor: 'pointer', textTransform: 'capitalize' }}
                onClick={() => setHistoryFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingBlock rows={2} />
        ) : filteredHistory.length === 0 ? (
          <EmptyState
            icon={<PhoneCall size={26} />}
            title="No call history yet"
            description="Your incoming, outgoing, missed, and group voice & video calls will appear here automatically."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredHistory.map((item) => {
              const primaryPeer = item.peers[0];
              const isMissed = item.status === 'missed' || item.status === 'declined' || item.status === 'busy';
              const isVid = item.call_type.includes('video');
              const label = item.is_group
                ? item.title || item.peers.map((p) => p.display_name).join(', ') || 'Group Call'
                : primaryPeer?.display_name || item.title || 'ZUNIVO Contact';
              const dur = formatHistoryDuration(item.duration_seconds);

              return (
                <div
                  key={item.id}
                  className="z-card-elevated"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <UserAvatar
                      name={label}
                      src={primaryPeer?.avatar_url}
                      size={40}
                      online={primaryPeer?.is_online}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{label}</span>
                        {item.is_group && <span className="z-pill info" style={{ fontSize: 10, padding: '1px 6px' }}>Group</span>}
                      </div>
                      <div
                        style={{
                          fontSize: 'var(--text-xs)',
                          color: isMissed ? 'var(--status-danger)' : 'var(--text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          flexWrap: 'wrap',
                        }}
                      >
                        {isMissed ? (
                          <PhoneMissed size={12} />
                        ) : item.direction === 'outgoing' ? (
                          <PhoneOutgoing size={12} />
                        ) : (
                          <PhoneIncoming size={12} />
                        )}
                        <span style={{ textTransform: 'capitalize' }}>
                          {item.status === 'ended' ? item.direction : item.status} {isVid ? 'video' : 'voice'}
                        </span>
                        {dur && <span>• {dur}</span>}
                        <span>• {new Date(item.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>

                  {primaryPeer && (
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="z-btn-icon"
                        onClick={() =>
                          item.is_group && item.peers.length > 1
                            ? void startGroupCall(item.peers, 'voice', item.title ?? undefined)
                            : void handleCallFriend(primaryPeer, 'voice')
                        }
                        title="Call back (Voice)"
                        aria-label={`Voice call ${label}`}
                      >
                        <PhoneCall size={16} />
                      </button>
                      <button
                        type="button"
                        className="z-btn-icon"
                        onClick={() =>
                          item.is_group && item.peers.length > 1
                            ? void startGroupCall(item.peers, 'video', item.title ?? undefined)
                            : void handleCallFriend(primaryPeer, 'video')
                        }
                        title="Call back (Video)"
                        aria-label={`Video call ${label}`}
                      >
                        <Video size={16} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Group Call Modal */}
      {groupPickerOpen && (
        <div className="z-modal-backdrop" onClick={() => setGroupPickerOpen(false)}>
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Start Group Call
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setGroupPickerOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <input
              className="z-input"
              placeholder="Optional group call label (e.g. Family Catch-Up)"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
            />

            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Select up to 7 friends to ring simultaneously ({groupSelected.length} selected):
            </div>

            <div style={{ maxHeight: 250, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {friends.map((f) => {
                const picked = groupSelected.some((x) => x.id === f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    className="z-card-elevated"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      borderColor: picked ? 'var(--brand-cobalt)' : undefined,
                      background: picked ? 'rgba(59,130,246,0.12)' : undefined,
                    }}
                    onClick={() =>
                      setGroupSelected((prev) =>
                        picked ? prev.filter((x) => x.id !== f.id) : prev.length < 7 ? [...prev, f] : prev,
                      )
                    }
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <UserAvatar name={f.display_name} src={f.avatar_url} size={34} online={f.is_online} />
                      <div style={{ textAlign: 'left', minWidth: 0 }}>
                        <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{f.display_name}</div>
                        <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>@{f.username}</div>
                      </div>
                    </div>
                    {picked && <span className="z-pill info"><Check size={12} /> Selected</span>}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="z-btn z-btn-secondary"
                disabled={groupSelected.length === 0}
                onClick={() => void handleLaunchGroupCall('voice')}
              >
                <PhoneCall size={15} /> Group Voice
              </button>
              <button
                type="button"
                className="z-btn z-btn-primary"
                disabled={groupSelected.length === 0}
                onClick={() => void handleLaunchGroupCall('video')}
              >
                <Video size={15} /> Group Video
              </button>
            </div>
          </div>
        </div>
      )}

      <BrandFooter />
    </div>
  );
};
