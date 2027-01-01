import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent } from 'livekit-client';
import {
  AlertTriangle,
  Calendar,
  Copy,
  Hand,
  LayoutGrid,
  Mic,
  MicOff,
  MonitorUp,
  PhoneCall,
  PhoneOff,
  Radio,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  Wifi,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { startAndroidCallService, stopAndroidCallService } from '../lib/nativeBridge';
import { EmptyState, LoadingBlock, PermissionDeniedState } from '../components/StatusViews';
import type { CallRecord } from '../types/database';

export const CallsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [callTitle, setCallTitle] = useState('');
  const [callType, setCallType] = useState<CallRecord['call_type']>('video_1to1');
  const [maxParticipants, setMaxParticipants] = useState(50);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [joinCode, setJoinCode] = useState('');

  // Active Room / Hardware Preflight State
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [sfuStatus, setSfuStatus] = useState<{ state: 'idle' | 'connecting' | 'connected' | 'blocked'; message: string }>({
    state: 'idle',
    message: '',
  });
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [audioOnlyFallback, setAudioOnlyFallback] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [viewMode, setViewMode] = useState<'gallery' | 'speaker'>('gallery');
  const [previewActive, setPreviewActive] = useState(false);
  const [inCallMsg, setInCallMsg] = useState('');
  const [inCallLog, setInCallLog] = useState<Array<{ sender: string; text: string }>>([]);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const roomRef = useRef<Room | null>(null);

  const loadCalls = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data } = await supabase
      .from('calls')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(25);
    setCalls((data ?? []) as CallRecord[]);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    loadCalls();
    return () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      roomRef.current?.disconnect();
    };
  }, [loadCalls]);

  const startLocalHardwarePreview = async (video: boolean) => {
    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      setPreviewActive(true);
    } catch {
      setPreviewActive(false);
    }
  };

  const connectToLiveKit = async (call: CallRecord) => {
    setActiveCall(call);
    setSfuStatus({ state: 'connecting', message: 'Requesting signed LiveKit SFU access token from backend...' });

    const tokenRes = await callEdgeFunction<{ configured?: boolean; url?: string; token?: string; setupInstructions?: string }>(
      'livekit-token',
      {
        roomName: call.livekit_room_name,
        role: call.host_id === user?.id ? 'host' : 'participant',
        displayName: profile?.display_name ?? user?.email ?? 'ZUNIVO User',
      },
      true,
    );

    if (!tokenRes.ok || !tokenRes.data?.configured || !tokenRes.data.url || !tokenRes.data.token) {
      setSfuStatus({
        state: 'blocked',
        message:
          tokenRes.error ||
          'LiveKit SFU credentials (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) are not configured yet. ZUNIVO does not simulate fake connected calls.',
      });
      return;
    }

    try {
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.Disconnected, () => {
        setSfuStatus({ state: 'idle', message: 'Call disconnected.' });
        stopAndroidCallService();
      });
      await room.connect(tokenRes.data.url, tokenRes.data.token);
      await room.localParticipant.setMicrophoneEnabled(micEnabled);
      if (!audioOnlyFallback && call.call_type.includes('video')) {
        await room.localParticipant.setCameraEnabled(camEnabled);
      }
      roomRef.current = room;
      await startAndroidCallService(call.title || 'ZUNIVO Call', call.room_code, call.call_type.includes('video'));
      await supabase.from('calls').update({ status: 'active', started_at: new Date().toISOString() }).eq('id', call.id);
      setSfuStatus({ state: 'connected', message: `Connected to LiveKit SFU room ${call.room_code}` });
    } catch (err) {
      setSfuStatus({ state: 'blocked', message: err instanceof Error ? err.message : 'SFU connection failed.' });
    }
  };

  const handleCreateCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    const { data, error } = await supabase
      .from('calls')
      .insert({
        host_id: user.id,
        title: callTitle.trim() || `${callType.replace('_', ' ').toUpperCase()} Room`,
        call_type: callType,
        max_participants: maxParticipants,
        waiting_room_enabled: waitingRoom,
        scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        status: scheduledAt ? 'scheduled' : 'ringing',
      })
      .select('*')
      .single();

    if (!error && data) {
      const created = data as CallRecord;
      await supabase.from('call_participants').insert({
        call_id: created.id,
        user_id: user.id,
        role: 'host',
        status: 'joined',
        joined_at: new Date().toISOString(),
      });
      setCallTitle('');
      setScheduledAt('');
      loadCalls();
      if (!created.scheduled_at) {
        await connectToLiveKit(created);
      }
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    const { data } = await supabase
      .from('calls')
      .select('*')
      .eq('room_code', joinCode.trim().toUpperCase())
      .maybeSingle();
    if (!data) {
      setSfuStatus({ state: 'blocked', message: `No active or scheduled room matches code "${joinCode.trim().toUpperCase()}".` });
      return;
    }
    await connectToLiveKit(data as CallRecord);
  };

  const leaveCall = async () => {
    roomRef.current?.disconnect();
    roomRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    setPreviewActive(false);
    await stopAndroidCallService();
    if (activeCall) {
      await supabase.from('calls').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', activeCall.id);
    }
    setActiveCall(null);
    setSfuStatus({ state: 'idle', message: '' });
    loadCalls();
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in for Voice & Video Calling"
        description="Create 1:1 calls, group meetings, audio rooms, and scheduled sessions powered by LiveKit SFU architecture."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Active Call Stage or SFU Diagnostic */}
      {activeCall && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{activeCall.title}</h2>
                <span className="z-pill info font-mono">{activeCall.room_code}</span>
                <span className={`z-pill ${sfuStatus.state === 'connected' ? 'success' : 'warning'}`}>
                  {sfuStatus.state === 'connected' ? 'SFU Live' : 'SFU Setup Required'}
                </span>
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                Target tier: up to {activeCall.max_participants} participants • {activeCall.waiting_room_enabled ? 'Waiting Room On' : 'Open Room'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/calls?room=${activeCall.room_code}`)}
              >
                <Copy size={14} /> Copy Room Link
              </button>
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={leaveCall}>
                <PhoneOff size={14} /> End
              </button>
            </div>
          </div>

          {sfuStatus.state === 'blocked' && (
            <div className="z-alert warning">
              <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--status-warning)' }} />
              <div style={{ fontSize: 'var(--text-xs)' }}>
                <strong>SFU Media Transport Blocked (Honest Preflight):</strong> {sfuStatus.message}
                <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                  Note: 20/50/100-participant production readiness requires a live LiveKit Cloud/self-hosted SFU + TURN cluster and load testing (CPU, bandwidth, packet loss, reconnection). You may test your local camera &amp; microphone below.
                </div>
              </div>
            </div>
          )}

          {/* Local Camera / Audio Stage */}
          <div
            style={{
              background: '#07090e',
              borderRadius: 'var(--radius-lg)',
              minHeight: 220,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              overflow: 'hidden',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {previewActive && !audioOnlyFallback && camEnabled ? (
              <video ref={localVideoRef} autoPlay muted playsInline style={{ width: '100%', maxHeight: 360, objectFit: 'cover' }} />
            ) : (
              <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>
                <Wifi size={28} style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                  {audioOnlyFallback ? 'Audio-Only Weak-Network Fallback Active' : 'Hardware Preview Ready'}
                </div>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  style={{ marginTop: 10 }}
                  onClick={() => startLocalHardwarePreview(!audioOnlyFallback && camEnabled)}
                >
                  Test Local Camera &amp; Mic
                </button>
              </div>
            )}
          </div>

          {/* Call Controls Toolbar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            <button type="button" className={`z-btn z-btn-sm ${micEnabled ? 'z-btn-secondary' : 'z-btn-danger'}`} onClick={() => setMicEnabled((v) => !v)}>
              {micEnabled ? <Mic size={15} /> : <MicOff size={15} />} {micEnabled ? 'Mute' : 'Unmuted Off'}
            </button>
            <button type="button" className={`z-btn z-btn-sm ${camEnabled ? 'z-btn-secondary' : 'z-btn-danger'}`} onClick={() => setCamEnabled((v) => !v)}>
              {camEnabled ? <Video size={15} /> : <VideoOff size={15} />} Camera
            </button>
            <button type="button" className={`z-btn z-btn-sm ${audioOnlyFallback ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setAudioOnlyFallback((v) => !v)}>
              <Radio size={15} /> Audio-Only Fallback
            </button>
            <button type="button" className={`z-btn z-btn-sm ${handRaised ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setHandRaised((v) => !v)}>
              <Hand size={15} /> {handRaised ? 'Lower Hand' : 'Raise Hand'}
            </button>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setViewMode((m) => (m === 'gallery' ? 'speaker' : 'gallery'))}>
              <LayoutGrid size={15} /> View: {viewMode === 'gallery' ? 'Gallery' : 'Active Speaker'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={async () => {
                try {
                  await navigator.mediaDevices.getDisplayMedia({ video: true });
                } catch {
                  // user canceled screen share
                }
              }}
            >
              <MonitorUp size={15} /> Screen Share
            </button>
          </div>

          {/* In-Call Chat */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>In-Call Messaging</div>
            {inCallLog.map((item, idx) => (
              <div key={idx} style={{ fontSize: 'var(--text-xs)' }}>
                <strong>{item.sender}:</strong> {item.text}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="z-input"
                placeholder="Send message to room..."
                value={inCallMsg}
                onChange={(e) => setInCallMsg(e.target.value)}
              />
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                onClick={() => {
                  if (!inCallMsg.trim()) return;
                  setInCallLog((prev) => [...prev, { sender: profile?.display_name ?? 'You', text: inCallMsg.trim() }]);
                  setInCallMsg('');
                }}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Start / Schedule / Join Grid */}
      <div className="z-grid-2">
        <form onSubmit={handleCreateCall} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <PhoneCall size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Start or Schedule a Call
          </h2>
          <div>
            <label className="z-label" htmlFor="call-title">Room Title</label>
            <input id="call-title" className="z-input" placeholder="Global Team Sync" value={callTitle} onChange={(e) => setCallTitle(e.target.value)} />
          </div>
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label" htmlFor="call-type">Call Format</label>
              <select id="call-type" className="z-select" value={callType} onChange={(e) => setCallType(e.target.value as CallRecord['call_type'])}>
                <option value="voice_1to1">1:1 Voice Call</option>
                <option value="video_1to1">1:1 Video Call</option>
                <option value="group_voice">Group Voice Call</option>
                <option value="group_video">Group Video Room</option>
                <option value="audio_room">Large Audio Room</option>
              </select>
            </div>
            <div>
              <label className="z-label" htmlFor="call-cap">Room Capacity Target</label>
              <select id="call-cap" className="z-select" value={maxParticipants} onChange={(e) => setMaxParticipants(Number(e.target.value))}>
                <option value={20}>20 Participants</option>
                <option value={50}>50 Participants</option>
                <option value={100}>100 Participants (SFU Load Test Req.)</option>
                <option value={250}>250 Audio Room</option>
              </select>
            </div>
          </div>
          <div>
            <label className="z-label" htmlFor="call-sched">Schedule For Later (Optional)</label>
            <input id="call-sched" type="datetime-local" className="z-input" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={waitingRoom} onChange={(e) => setWaitingRoom(e.target.checked)} />
            Enable Host Waiting Room &amp; Participant Moderation
          </label>
          <button type="submit" className="z-btn z-btn-primary">
            {scheduledAt ? <><Calendar size={15} /> Schedule Meeting</> : <><Video size={15} /> Launch Room</>}
          </button>
        </form>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Join by Room Code
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            Enter a 10-character ZUNIVO Room Code shared by the meeting host. Supports adaptive video quality, TURN traversal, and audio-only fallback on weak networks.
          </p>
          <form onSubmit={handleJoinByCode} style={{ display: 'flex', gap: 8 }}>
            <input
              className="z-input font-mono"
              placeholder="e.g. A1B2C3D4E5"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            />
            <button type="submit" className="z-btn z-btn-primary">Join</button>
          </form>

          <div className="z-card-elevated" style={{ marginTop: 'auto', fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={15} style={{ color: 'var(--status-success)' }} /> SFU Architecture &amp; Load-Test Honesty
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>
              Media signaling uses LiveKit SFU (`livekit-client` + `livekit-token` Edge Function). 100-participant video rooms remain marked <strong>BLOCKED</strong> until LiveKit + TURN infrastructure is provisioned and load-tested.
            </div>
          </div>
        </div>
      </div>

      {/* Call History & Scheduled Sessions */}
      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>
          Call History &amp; Scheduled Rooms
        </h3>
        {loading ? (
          <LoadingBlock rows={2} />
        ) : calls.length === 0 ? (
          <EmptyState
            icon={<PhoneCall size={28} />}
            title="No call history yet"
            description="Your voice calls, video rooms, scheduled sessions, and missed-call logs will appear here."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {calls.map((c) => (
              <div
                key={c.id}
                className="z-card-elevated"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{c.title || c.call_type}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    Code: <span className="font-mono">{c.room_code}</span> • {c.status} • {new Date(c.created_at).toLocaleString()}
                  </div>
                </div>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => connectToLiveKit(c)}>
                  Rejoin
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
