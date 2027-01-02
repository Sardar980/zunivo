import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  Check,
  Copy,
  Info,
  Lock,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Plus,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { supabase } from '../lib/supabase';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { BrandFooter } from '../components/BrandMark';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { CallHistoryItem, CallRecord, FriendsHubData, PublicProfile } from '../types/database';

type CallsSectionTab = 'direct' | 'group' | 'meetings';

function formatHistoryDuration(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const CallsPage: React.FC<{ initialTab?: CallsSectionTab }> = ({ initialTab = 'direct' }) => {
  const { user } = useAuth();
  const { startDirectCall, startGroupCall, joinMeetingRoom, acceptIncomingCall, callState } = useCall();
  const [searchParams, setSearchParams] = useSearchParams();

  const [sectionTab, setSectionTab] = useState<CallsSectionTab>(initialTab);
  const [friends, setFriends] = useState<PublicProfile[]>([]);
  const [history, setHistory] = useState<CallHistoryItem[]>([]);
  const [meetings, setMeetings] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const hasLoadedOnceRef = useRef(false);
  const [search, setSearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'missed' | 'group'>('all');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Group Call Picker State
  const [groupSelected, setGroupSelected] = useState<PublicProfile[]>([]);
  const [groupTitle, setGroupTitle] = useState('');

  // Independent Meeting Room Creator State
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingType, setMeetingType] = useState<'group_video' | 'group_voice' | 'audio_room'>('group_video');
  const [meetingWaitingRoom, setMeetingWaitingRoom] = useState(true);
  const [meetingReusable, setMeetingReusable] = useState(true);
  const [meetingScheduledAt, setMeetingScheduledAt] = useState('');
  const [creatingMeeting, setCreatingMeeting] = useState(false);

  // Keep section tab aligned when navigating directly between /calls and /meetings
  useEffect(() => {
    setSectionTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    const silent = opts?.silent ?? hasLoadedOnceRef.current;
    if (!silent) setLoading(true);
    const [{ data: hubData }, { data: histData }, { data: roomRows }] = await Promise.all([
      supabase.rpc('get_friends_hub_data'),
      supabase.rpc('get_my_call_history', { p_limit: 35 }),
      supabase
        .from('calls')
        .select('*')
        .is('conversation_id', null)
        .in('call_type', ['group_video', 'group_voice', 'audio_room'])
        .in('status', ['scheduled', 'active', 'ringing'])
        .order('created_at', { ascending: false })
        .limit(20),
    ]);
    const hub = hubData as FriendsHubData | null;
    setFriends((hub?.friends ?? []).map((f) => f.profile));
    setHistory((histData ?? []) as CallHistoryItem[]);
    setMeetings((roomRows ?? []) as unknown as CallRecord[]);
    hasLoadedOnceRef.current = true;
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadData({ silent: false });
  }, [loadData]);

  useEffect(() => {
    if (callState === 'idle' && user?.id && hasLoadedOnceRef.current) {
      void loadData({ silent: true });
    }
  }, [callState, user?.id, loadData]);

  // Handle Android FCM / notification deep-link answering or meeting room invite link (?meetingId=...)
  useEffect(() => {
    const callId = searchParams.get('callId');
    const action = searchParams.get('action');
    const meetingId = searchParams.get('meetingId');
    if (callId && action === 'answer' && user?.id) {
      setSearchParams({}, { replace: true });
      void acceptIncomingCall(callId);
    } else if (meetingId && user?.id) {
      setSectionTab('meetings');
      setSearchParams({}, { replace: true });
      void joinMeetingRoom(meetingId).then((res) => {
        if (!res.ok && res.error) setFeedback(res.error);
      });
    }
  }, [searchParams, setSearchParams, user?.id, acceptIncomingCall, joinMeetingRoom]);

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
    const targets = [...groupSelected];
    const title = groupTitle.trim() || undefined;
    setGroupSelected([]);
    setGroupTitle('');
    const res = await startGroupCall(targets, mode, title);
    if (!res.ok && res.error) setFeedback(res.error);
  };

  const handleCreateMeetingRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    setCreatingMeeting(true);
    setFeedback(null);
    const { data, error } = await supabase.rpc('create_meeting_room', {
      p_title: meetingTitle.trim() || 'ZUNIVO Meeting Room',
      p_call_type: meetingType,
      p_waiting_room: meetingWaitingRoom,
      p_is_reusable: meetingReusable,
      p_scheduled_at: meetingScheduledAt ? new Date(meetingScheduledAt).toISOString() : null,
      p_max_participants: 50,
    });
    setCreatingMeeting(false);
    if (error || !data) {
      setFeedback(error?.message ?? 'Could not create meeting room.');
      return;
    }
    const created = data as CallRecord;
    setMeetingTitle('');
    setMeetingScheduledAt('');
    await loadData();
    if (!meetingScheduledAt) {
      const joined = await joinMeetingRoom(created.id);
      if (!joined.ok && joined.error) setFeedback(joined.error);
    } else {
      setFeedback(`Scheduled meeting "${created.title}" created. Share the invite link below.`);
    }
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 960, margin: '0 auto' }}>
        <PermissionDeniedState
          title="Sign in for Voice, Video & Meeting Rooms"
          description="Place one-tap direct voice & video calls, start instant group calls, or host independent Zoom-style Meeting Rooms with full host moderation."
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1060, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Clean 3-Mode Communication Hub Header */}
      <div
        className="z-card"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          background: 'linear-gradient(135deg, rgba(59,130,246,0.14) 0%, rgba(99,102,241,0.08) 60%, var(--bg-surface) 100%)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <PhoneCall size={20} style={{ color: 'var(--brand-cobalt-bright)' }} /> Calls &amp; Meeting Rooms
            </h2>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              Direct 1:1 Calls, Instant Group Calls, and Independent Zoom-Style Meeting Rooms — cleanly separated.
            </p>
          </div>
          <Link to="/friends" className="z-btn z-btn-secondary z-btn-sm">
            <UserPlus size={14} /> Find Friends
          </Link>
        </div>

        <div className="z-hscroll" style={{ gap: 8 }}>
          <button
            type="button"
            className={`z-btn z-btn-sm ${sectionTab === 'direct' ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => setSectionTab('direct')}
          >
            <PhoneCall size={14} /> Direct Calls
          </button>
          <button
            type="button"
            className={`z-btn z-btn-sm ${sectionTab === 'group' ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => setSectionTab('group')}
          >
            <Users size={14} /> Group Calls
          </button>
          <button
            type="button"
            className={`z-btn z-btn-sm ${sectionTab === 'meetings' ? 'z-btn-primary' : 'z-btn-secondary'}`}
            onClick={() => setSectionTab('meetings')}
          >
            <CalendarClock size={14} /> Meeting Rooms ({meetings.length})
          </button>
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

      {/* TAB 1: DIRECT 1:1 CALLS & CALL HISTORY (ZERO ROOM CODES!) */}
      {sectionTab === 'direct' && (
        <>
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="z-input"
              style={{ paddingLeft: 36 }}
              placeholder="Search friends or recent calls..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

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
                title={search ? 'No matching friends' : 'Add friends to place direct calls'}
                description="Tap any friend once added to ring them directly with encrypted audio or HD video."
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
                        <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{f.display_name}</div>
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
                      >
                        <PhoneCall size={14} /> Voice
                      </button>
                      <button
                        type="button"
                        className="z-btn z-btn-primary z-btn-sm"
                        onClick={() => void handleCallFriend(f, 'video')}
                        aria-label={`Video call ${f.display_name}`}
                      >
                        <Video size={14} /> Video
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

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
              <EmptyState icon={<PhoneCall size={26} />} title="No call history yet" description="Your incoming, outgoing, missed, and group calls appear here automatically." />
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
                    <div key={item.id} className="z-card-elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                        <UserAvatar name={label} src={primaryPeer?.avatar_url} size={40} online={primaryPeer?.is_online} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{label}</span>
                            {item.is_group && <span className="z-pill info" style={{ fontSize: 10, padding: '1px 6px' }}>Group</span>}
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)', color: isMissed ? 'var(--status-danger)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            {isMissed ? <PhoneMissed size={12} /> : item.direction === 'outgoing' ? <PhoneOutgoing size={12} /> : <PhoneIncoming size={12} />}
                            <span style={{ textTransform: 'capitalize' }}>{item.status === 'ended' ? item.direction : item.status} {isVid ? 'video' : 'voice'}</span>
                            {dur && <span>• {dur}</span>}
                            <span>• {new Date(item.created_at).toLocaleString()}</span>
                          </div>
                        </div>
                      </div>
                      {primaryPeer && (
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                          <button type="button" className="z-btn-icon" onClick={() => (item.is_group && item.peers.length > 1 ? void startGroupCall(item.peers, 'voice', item.title ?? undefined) : void handleCallFriend(primaryPeer, 'voice'))} title="Call back (Voice)">
                            <PhoneCall size={16} />
                          </button>
                          <button type="button" className="z-btn-icon" onClick={() => (item.is_group && item.peers.length > 1 ? void startGroupCall(item.peers, 'video', item.title ?? undefined) : void handleCallFriend(primaryPeer, 'video'))} title="Call back (Video)">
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
        </>
      )}

      {/* TAB 2: INSTANT DIRECT GROUP CALLS */}
      {sectionTab === 'group' && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Instant Multi-Friend Group Call
          </h3>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            Ring multiple friends simultaneously without creating a permanent group chat.
          </p>
          <input
            className="z-input"
            placeholder="Optional call label (e.g. Weekend Catch-Up)"
            value={groupTitle}
            onChange={(e) => setGroupTitle(e.target.value)}
          />
          <div className="z-grid-2" style={{ gap: 8 }}>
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
                    borderColor: picked ? 'var(--brand-cobalt-bright)' : undefined,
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
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="z-btn z-btn-secondary" disabled={groupSelected.length === 0} onClick={() => void handleLaunchGroupCall('voice')}>
              <PhoneCall size={15} /> Ring {groupSelected.length || ''} (Voice)
            </button>
            <button type="button" className="z-btn z-btn-primary" disabled={groupSelected.length === 0} onClick={() => void handleLaunchGroupCall('video')}>
              <Video size={15} /> Ring {groupSelected.length || ''} (Video)
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: INDEPENDENT ZOOM-STYLE MEETING ROOMS */}
      {sectionTab === 'meetings' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>
            <Info size={16} style={{ flexShrink: 0 }} />
            <span>
              <strong>Transparent Infrastructure Capacity:</strong> Peer-to-peer WebRTC mesh handles 2–8 participants cleanly out-of-the-box at zero cost. Large 50–100 participant meetings use the same Meeting Room &amp; Host Controls workflow and require a self-hosted LiveKit SFU + TURN server (see <span className="font-mono">infra/livekit/</span>) — no paid plan is auto-enabled.
            </span>
          </div>

          <div className="z-grid-2" style={{ alignItems: 'start' }}>
            <form onSubmit={handleCreateMeetingRoom} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Plus size={16} /> Create Independent Meeting Room
              </h3>
              <input
                className="z-input"
                placeholder="Meeting Title (e.g. Product Architecture Review)"
                value={meetingTitle}
                onChange={(e) => setMeetingTitle(e.target.value)}
                required
              />
              <select className="z-select" value={meetingType} onChange={(e) => setMeetingType(e.target.value as 'group_video' | 'group_voice' | 'audio_room')}>
                <option value="group_video">Video Meeting Room (Screen Share + Host Controls)</option>
                <option value="group_voice">Voice Conference Room</option>
                <option value="audio_room">Persistent Audio Space</option>
              </select>
              <div>
                <label className="z-label">Schedule for Later (Optional — leave blank to start now)</label>
                <input
                  type="datetime-local"
                  className="z-input"
                  value={meetingScheduledAt}
                  onChange={(e) => setMeetingScheduledAt(e.target.value)}
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
                <input type="checkbox" checked={meetingWaitingRoom} onChange={(e) => setMeetingWaitingRoom(e.target.checked)} />
                Enable Waiting Room (Host admits participants)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
                <input type="checkbox" checked={meetingReusable} onChange={(e) => setMeetingReusable(e.target.checked)} />
                Reusable invite link with Zoom-style Host Controls (Mute All, Lock, Co-Host, Remove)
              </label>
              <button type="submit" className="z-btn z-btn-primary" disabled={creatingMeeting}>
                <Shield size={15} /> {creatingMeeting ? 'Creating...' : meetingScheduledAt ? 'Schedule Meeting' : 'Launch Meeting Room'}
              </button>
            </form>

            <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                Active &amp; Scheduled Rooms ({meetings.length})
              </h3>
              {meetings.length === 0 ? (
                <EmptyState
                  icon={<CalendarClock size={26} />}
                  title="No active meeting rooms"
                  description="Launch an instant or scheduled Meeting Room on the left to generate a shareable invite link."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {meetings.map((m) => {
                    const inviteUrl = `${window.location.origin}/meetings?meetingId=${encodeURIComponent(m.id)}`;
                    return (
                      <div key={m.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                            {m.title || 'ZUNIVO Meeting'}
                          </span>
                          <span className={`z-pill ${m.is_locked ? 'danger' : 'info'}`} style={{ fontSize: 10 }}>
                            {m.is_locked ? <><Lock size={10} /> Locked</> : m.status}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {m.scheduled_at ? `Scheduled: ${new Date(m.scheduled_at).toLocaleString()}` : `Created ${new Date(m.created_at).toLocaleTimeString()}`}
                          {m.waiting_room_enabled ? ' • Waiting Room On' : ''}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="z-btn z-btn-primary z-btn-sm"
                            onClick={async () => {
                              const res = await joinMeetingRoom(m.id);
                              if (!res.ok && res.error) setFeedback(res.error);
                            }}
                          >
                            <Video size={13} /> Join Room
                          </button>
                          <button
                            type="button"
                            className="z-btn z-btn-secondary z-btn-sm"
                            onClick={async () => {
                              await shareViaNativeSheet({
                                title: m.title || 'ZUNIVO Meeting',
                                text: `Join my ZUNIVO Meeting Room: ${m.title || 'Meeting'}`,
                                url: inviteUrl,
                              });
                            }}
                          >
                            <Share2 size={13} /> Invite Link
                          </button>
                          <button
                            type="button"
                            className="z-btn z-btn-ghost z-btn-sm"
                            onClick={() => {
                              navigator.clipboard?.writeText(inviteUrl);
                              setFeedback('Meeting invite link copied to clipboard.');
                            }}
                          >
                            <Copy size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <BrandFooter />
    </div>
  );
};
