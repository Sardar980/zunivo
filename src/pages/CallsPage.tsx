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
  RefreshCw,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  Wifi,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { dispatchVerifiedNotification } from '../lib/notifications';
import { startAndroidCallService, stopAndroidCallService } from '../lib/nativeBridge';
import { EmptyState, LoadingBlock, PermissionDeniedState } from '../components/StatusViews';
import type { CallRecord, FriendsHubData, PublicProfile } from '../types/database';

const FREE_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export const CallsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [friends, setFriends] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(true);

  const [callTitle, setCallTitle] = useState('');
  const [callType, setCallType] = useState<CallRecord['call_type']>('video_1to1');
  const [transportMode, setTransportMode] = useState<'p2p_free' | 'livekit_sfu'>('p2p_free');
  const [maxParticipants, setMaxParticipants] = useState(2);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [joinCode, setJoinCode] = useState('');

  // Active Room State
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [callStatus, setCallStatus] = useState<{ state: 'idle' | 'connecting' | 'waiting_peer' | 'connected' | 'blocked'; message: string }>({
    state: 'idle',
    message: '',
  });
  const [iceState, setIceState] = useState<string>('new');
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [audioOnlyFallback, setAudioOnlyFallback] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [viewMode, setViewMode] = useState<'gallery' | 'speaker'>('gallery');
  const [previewActive, setPreviewActive] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [inCallMsg, setInCallMsg] = useState('');
  const [inCallLog, setInCallLog] = useState<Array<{ sender: string; text: string }>>([]);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const signalChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const roomRef = useRef<Room | null>(null);

  useEffect(() => {
    if (previewActive && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [previewActive, audioOnlyFallback, camEnabled]);

  useEffect(() => {
    if (remoteConnected && remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [remoteConnected]);

  const loadCalls = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data }, { data: hubData }] = await Promise.all([
      supabase.from('calls').select('*').order('created_at', { ascending: false }).limit(25),
      supabase.rpc('get_friends_hub_data'),
    ]);
    setCalls((data ?? []) as CallRecord[]);
    const hub = hubData as FriendsHubData | null;
    setFriends((hub?.friends ?? []).map((f) => f.profile));
    setLoading(false);
  }, [user?.id]);

  const cleanupMedia = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    if (signalChannelRef.current) {
      supabase.removeChannel(signalChannelRef.current);
      signalChannelRef.current = null;
    }
    roomRef.current?.disconnect();
    roomRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    setPreviewActive(false);
    setRemoteConnected(false);
    setIceState('closed');
  }, []);

  useEffect(() => {
    loadCalls();
    const roomParam = new URLSearchParams(window.location.search).get('room');
    if (roomParam) setJoinCode(roomParam.trim().toUpperCase());
    return () => cleanupMedia();
  }, [loadCalls, cleanupMedia]);

  // Free-First 1:1 WebRTC P2P Call via Supabase Realtime Broadcast + Dynamic STUN/TURN
  const connectP2PWebRTC = async (call: CallRecord, isInitiator: boolean) => {
    cleanupMedia();
    setActiveCall(call);
    const wantVideo = !audioOnlyFallback && call.call_type.includes('video');
    setCallStatus({ state: 'connecting', message: 'Fetching ICE/TURN config and initializing local media...' });

    let iceServers: RTCIceServer[] = FREE_STUN_SERVERS;
    const iceRes = await Promise.race([
      callEdgeFunction<{ iceServers?: RTCIceServer[]; turnConfigured?: boolean }>('livekit-token', { action: 'ice_config' }, true),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (iceRes && iceRes.ok && Array.isArray(iceRes.data?.iceServers) && iceRes.data.iceServers.length > 0) {
      iceServers = iceRes.data.iceServers;
    }

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: wantVideo });
      localStreamRef.current = stream;
      setPreviewActive(true);
    } catch {
      setCallStatus({
        state: 'blocked',
        message: 'Camera/Microphone permission denied or hardware unavailable on this device. Allow media permissions to join the call.',
      });
      return;
    }

    const pc = new RTCPeerConnection({ iceServers });
    pcRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream!));

    pc.ontrack = (ev) => {
      if (ev.streams[0]) {
        remoteStreamRef.current = ev.streams[0];
        setRemoteConnected(true);
      }
    };

    pc.oniceconnectionstatechange = () => {
      setIceState(pc.iceConnectionState);
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        setCallStatus({ state: 'connected', message: `1:1 WebRTC P2P Connected (Room ${call.room_code})` });
        startAndroidCallService(call.title || 'ZUNIVO Call', call.room_code, wantVideo);
      } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        setCallStatus({
          state: 'blocked',
          message: 'Direct STUN P2P path failed (likely symmetric corporate/cellular NAT). Configure a self-hosted Coturn TURN server for 100% NAT traversal.',
        });
      }
    };

    const ch = supabase.channel(`webrtc-call:${call.room_code}`, { config: { broadcast: { self: false } } });
    signalChannelRef.current = ch;

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        ch.send({ type: 'broadcast', event: 'ice', payload: { from: user?.id, candidate: ev.candidate.toJSON() } });
      }
    };

    ch.on('broadcast', { event: 'peer-joined' }, async () => {
      if (isInitiator && pc.signalingState === 'stable') {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ch.send({ type: 'broadcast', event: 'offer', payload: { from: user?.id, sdp: offer } });
      }
    })
      .on('broadcast', { event: 'offer' }, async ({ payload }) => {
        if (!payload?.sdp || payload.from === user?.id) return;
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ch.send({ type: 'broadcast', event: 'answer', payload: { from: user?.id, sdp: answer } });
      })
      .on('broadcast', { event: 'answer' }, async ({ payload }) => {
        if (!payload?.sdp || payload.from === user?.id) return;
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }
      })
      .on('broadcast', { event: 'ice' }, async ({ payload }) => {
        if (payload?.candidate && payload.from !== user?.id) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {
            // ignore late/duplicate ICE candidate
          }
        }
      })
      .on('broadcast', { event: 'in-call-chat' }, ({ payload }) => {
        if (payload?.text) {
          setInCallLog((prev) => [...prev, { sender: String(payload.sender ?? 'Peer'), text: String(payload.text) }]);
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (isInitiator) {
            setCallStatus({
              state: 'waiting_peer',
              message: `Room ${call.room_code} ready (Free WebRTC P2P + STUN). Share room code with your contact to establish peer media.`,
            });
          } else {
            setCallStatus({ state: 'connecting', message: `Signaling host in Room ${call.room_code}...` });
            await ch.send({ type: 'broadcast', event: 'peer-joined', payload: { from: user?.id } });
          }
        }
      });
  };

  // Multi-Party LiveKit SFU Mode (Self-Hosted or LiveKit Cloud)
  const connectToLiveKit = async (call: CallRecord) => {
    cleanupMedia();
    setActiveCall(call);
    setCallStatus({ state: 'connecting', message: 'Requesting signed LiveKit SFU access token from backend...' });

    const tokenRes = await callEdgeFunction<{ configured?: boolean; url?: string; token?: string }>(
      'livekit-token',
      {
        roomName: call.livekit_room_name,
        role: call.host_id === user?.id ? 'host' : 'participant',
        displayName: profile?.display_name ?? user?.email ?? 'ZUNIVO User',
      },
      true,
    );

    if (!tokenRes.ok || !tokenRes.data?.configured || !tokenRes.data.url || !tokenRes.data.token) {
      setCallStatus({
        state: 'blocked',
        message:
          tokenRes.error ||
          'LiveKit SFU server credentials (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) are not configured. Deploy our free open-source self-hosted LiveKit + Coturn Docker stack in infra/livekit-selfhosted/ or switch to Free 1:1 WebRTC P2P mode.',
      });
      return;
    }

    try {
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.Disconnected, () => {
        setCallStatus({ state: 'idle', message: 'Call disconnected.' });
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
      setCallStatus({ state: 'connected', message: `Connected to LiveKit SFU room ${call.room_code}` });
    } catch (err) {
      setCallStatus({ state: 'blocked', message: err instanceof Error ? err.message : 'SFU connection failed.' });
    }
  };

  const handleCreateCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    const isP2P = transportMode === 'p2p_free' && (callType === 'voice_1to1' || callType === 'video_1to1');
    const { data, error } = await supabase
      .from('calls')
      .insert({
        host_id: user.id,
        title: callTitle.trim() || `${callType.replace('_', ' ').toUpperCase()} Room`,
        call_type: callType,
        max_participants: isP2P ? 2 : maxParticipants,
        waiting_room_enabled: waitingRoom,
        scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        status: scheduledAt ? 'scheduled' : 'ringing',
      })
      .select('*')
      .single();

    if (error || !data) {
      setCallStatus({ state: 'blocked', message: `Could not create call room: ${error?.message ?? 'Unknown error'}` });
      return;
    }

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
      if (isP2P) await connectP2PWebRTC(created, true);
      else await connectToLiveKit(created);
    }
  };

  const handleCallFriend = async (targetId: string, type: 'voice_1to1' | 'video_1to1') => {
    setCallStatus({ state: 'connecting', message: 'Checking call privacy and initiating 1:1 call...' });
    const { data, error } = await supabase.rpc('start_direct_call', {
      p_target_id: targetId,
      p_call_type: type,
    });
    if (error || !data) {
      setCallStatus({ state: 'blocked', message: error?.message ?? 'Could not initiate direct call.' });
      return;
    }
    const record = data as CallRecord;
    void dispatchVerifiedNotification({ eventType: 'call_incoming', callId: record.id });
    loadCalls();
    await connectP2PWebRTC(record, true);
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    const { data, error } = await supabase.rpc('join_call_by_room_code', {
      p_room_code: joinCode.trim().toUpperCase(),
    });
    if (error) {
      setCallStatus({ state: 'blocked', message: error.message });
      return;
    }
    if (!data || !(data as CallRecord).id) {
      setCallStatus({ state: 'blocked', message: `No active or scheduled room matches code "${joinCode.trim().toUpperCase()}".` });
      return;
    }
    const record = data as CallRecord;
    if (record.max_participants <= 2 && transportMode === 'p2p_free') {
      await connectP2PWebRTC(record, false);
    } else {
      await connectToLiveKit(record);
    }
  };

  const toggleMic = () => {
    const next = !micEnabled;
    setMicEnabled(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = next; });
    roomRef.current?.localParticipant.setMicrophoneEnabled(next);
  };

  const toggleCam = () => {
    const next = !camEnabled;
    setCamEnabled(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
    roomRef.current?.localParticipant.setCameraEnabled(next);
  };

  const leaveCall = async () => {
    const wasUnanswered = callStatus.state === 'waiting_peer' && !remoteConnected;
    const closingCall = activeCall;
    cleanupMedia();
    await stopAndroidCallService();
    if (closingCall) {
      const nextStatus = wasUnanswered ? 'missed' : 'ended';
      await supabase.rpc('update_call_status', { p_call_id: closingCall.id, p_status: nextStatus });
      void dispatchVerifiedNotification({
        eventType: wasUnanswered ? 'call_missed' : 'call_ended',
        callId: closingCall.id,
      });
    }
    setActiveCall(null);
    setCallStatus({ state: 'idle', message: '' });
    loadCalls();
  };

  const sendInCallMessage = () => {
    if (!inCallMsg.trim()) return;
    const sender = profile?.display_name ?? 'You';
    const text = inCallMsg.trim();
    setInCallLog((prev) => [...prev, { sender, text }]);
    signalChannelRef.current?.send({ type: 'broadcast', event: 'in-call-chat', payload: { sender, text } });
    setInCallMsg('');
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in for Voice & Video Calling"
        description="Launch free 1:1 WebRTC P2P voice & video calls over Supabase Realtime signaling, or connect a self-hosted/cloud LiveKit SFU cluster for multi-party rooms."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      {!activeCall && callStatus.message && (
        <div className={`z-alert ${callStatus.state === 'blocked' ? 'warning' : 'info'}`} role="status">
          <AlertTriangle size={16} style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 'var(--text-xs)' }}>{callStatus.message}</span>
        </div>
      )}

      {!activeCall && friends.length > 0 && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <PhoneCall size={15} /> Quick 1:1 Call with Friends (Privacy &amp; Block Enforced)
          </h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {friends.slice(0, 8).map((f) => (
              <div key={f.id} className="z-card-elevated" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px' }}>
                <div style={{ fontSize: 'var(--text-xs)' }}>
                  <strong>{f.display_name}</strong> <span style={{ color: 'var(--text-muted)' }}>@{f.username}</span>
                </div>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleCallFriend(f.id, 'voice_1to1')} title="Voice Call">
                  <PhoneCall size={13} />
                </button>
                <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => handleCallFriend(f.id, 'video_1to1')} title="Video Call">
                  <Video size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {activeCall && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{activeCall.title}</h2>
                <span className="z-pill info font-mono">{activeCall.room_code}</span>
                <span className={`z-pill ${callStatus.state === 'connected' ? 'success' : callStatus.state === 'waiting_peer' ? 'info' : 'warning'}`}>
                  {callStatus.state === 'connected' ? 'Live' : callStatus.state === 'waiting_peer' ? 'Waiting for Peer' : 'Setup / Blocked'}
                </span>
                <span className="z-pill font-mono">ICE: {iceState}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/calls?room=${activeCall.room_code}`)}
              >
                <Copy size={14} /> Copy Invite Link
              </button>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => connectP2PWebRTC(activeCall, true)}>
                <RefreshCw size={14} /> Reconnect
              </button>
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={leaveCall}>
                <PhoneOff size={14} /> End
              </button>
            </div>
          </div>

          {callStatus.message && (
            <div className={`z-alert ${callStatus.state === 'connected' ? 'success' : callStatus.state === 'blocked' ? 'warning' : 'info'}`}>
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 'var(--text-xs)' }}>{callStatus.message}</span>
            </div>
          )}

          <div className={remoteConnected ? 'z-grid-2' : ''} style={{ gap: 10 }}>
            <div style={{ background: '#07090e', borderRadius: 'var(--radius-lg)', minHeight: 220, overflow: 'hidden', position: 'relative', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {previewActive && !audioOnlyFallback && camEnabled ? (
                <video ref={localVideoRef} autoPlay muted playsInline style={{ width: '100%', maxHeight: 340, objectFit: 'cover' }} />
              ) : (
                <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>
                  <Wifi size={26} style={{ margin: '0 auto 8px' }} />
                  <div style={{ fontSize: 'var(--text-xs)' }}>
                    {audioOnlyFallback ? 'Audio-Only Weak-Network Fallback' : 'Local Camera Off / Audio Stream'}
                  </div>
                </div>
              )}
              <span className="z-pill" style={{ position: 'absolute', left: 10, bottom: 10 }}>You ({profile?.username})</span>
            </div>

            {remoteConnected && (
              <div style={{ background: '#07090e', borderRadius: 'var(--radius-lg)', minHeight: 220, overflow: 'hidden', position: 'relative', border: '1px solid var(--border-subtle)' }}>
                <video ref={remoteVideoRef} autoPlay playsInline style={{ width: '100%', maxHeight: 340, objectFit: 'cover' }} />
                <span className="z-pill success" style={{ position: 'absolute', left: 10, bottom: 10 }}>Remote Peer</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            <button type="button" className={`z-btn z-btn-sm ${micEnabled ? 'z-btn-secondary' : 'z-btn-danger'}`} onClick={toggleMic}>
              {micEnabled ? <Mic size={15} /> : <MicOff size={15} />} {micEnabled ? 'Mute' : 'Muted'}
            </button>
            <button type="button" className={`z-btn z-btn-sm ${camEnabled ? 'z-btn-secondary' : 'z-btn-danger'}`} onClick={toggleCam}>
              {camEnabled ? <Video size={15} /> : <VideoOff size={15} />} Camera
            </button>
            <button type="button" className={`z-btn z-btn-sm ${audioOnlyFallback ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setAudioOnlyFallback((v) => !v)}>
              <Radio size={15} /> Audio-Only
            </button>
            <button type="button" className={`z-btn z-btn-sm ${handRaised ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setHandRaised((v) => !v)}>
              <Hand size={15} /> {handRaised ? 'Lower Hand' : 'Raise Hand'}
            </button>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setViewMode((m) => (m === 'gallery' ? 'speaker' : 'gallery'))}>
              <LayoutGrid size={15} /> {viewMode === 'gallery' ? 'Gallery' : 'Speaker'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={async () => {
                try {
                  const ds = await navigator.mediaDevices.getDisplayMedia({ video: true });
                  const track = ds.getVideoTracks()[0];
                  const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
                  if (sender && track) sender.replaceTrack(track);
                } catch {
                  // canceled
                }
              }}
            >
              <MonitorUp size={15} /> Screen Share
            </button>
          </div>

          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Real-Time In-Call Chat</div>
            {inCallLog.map((item, idx) => (
              <div key={idx} style={{ fontSize: 'var(--text-xs)' }}>
                <strong>{item.sender}:</strong> {item.text}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="z-input" placeholder="Send in-call message..." value={inCallMsg} onChange={(e) => setInCallMsg(e.target.value)} />
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={sendInCallMessage}>Send</button>
            </div>
          </div>
        </div>
      )}

      <div className="z-grid-2">
        <form onSubmit={handleCreateCall} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <PhoneCall size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Start or Schedule a Call
          </h2>
          <div>
            <label className="z-label" htmlFor="call-transport">Transport Mode (Free-First)</label>
            <select id="call-transport" className="z-select" value={transportMode} onChange={(e) => setTransportMode(e.target.value as 'p2p_free' | 'livekit_sfu')}>
              <option value="p2p_free">Free 1:1 WebRTC P2P (Supabase Signaling + Public STUN — $0)</option>
              <option value="livekit_sfu">Multi-Party LiveKit SFU (Self-Hosted Docker or LiveKit Cloud)</option>
            </select>
          </div>
          <div>
            <label className="z-label" htmlFor="call-title">Room Title</label>
            <input id="call-title" className="z-input" placeholder="Private Voice / Video Call" value={callTitle} onChange={(e) => setCallTitle(e.target.value)} />
          </div>
          <div className="z-grid-2" style={{ gap: 10 }}>
            <div>
              <label className="z-label" htmlFor="call-type">Call Format</label>
              <select id="call-type" className="z-select" value={callType} onChange={(e) => setCallType(e.target.value as CallRecord['call_type'])}>
                <option value="video_1to1">1:1 Video Call</option>
                <option value="voice_1to1">1:1 Voice Call</option>
                <option value="group_voice">Group Voice (SFU)</option>
                <option value="group_video">Group Video (SFU)</option>
                <option value="audio_room">Audio Room (SFU)</option>
              </select>
            </div>
            <div>
              <label className="z-label" htmlFor="call-cap">Target Capacity</label>
              <select id="call-cap" className="z-select" value={maxParticipants} onChange={(e) => setMaxParticipants(Number(e.target.value))}>
                <option value={2}>2 Participants (Free P2P)</option>
                <option value={20}>20 Participants (SFU Required)</option>
                <option value={50}>50 Participants (SFU + Load Test)</option>
                <option value={100}>100 Participants (SFU + Load Test)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="z-label" htmlFor="call-sched">Schedule For Later (Optional)</label>
            <input id="call-sched" type="datetime-local" className="z-input" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={waitingRoom} onChange={(e) => setWaitingRoom(e.target.checked)} />
            Enable Waiting Room &amp; Host Moderation
          </label>
          <button type="submit" className="z-btn z-btn-primary">
            {scheduledAt ? <><Calendar size={15} /> Schedule Room</> : <><Video size={15} /> Launch Call Room</>}
          </button>
        </form>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Join by Room Code
          </h2>
          <form onSubmit={handleJoinByCode} style={{ display: 'flex', gap: 8 }}>
            <input className="z-input font-mono" placeholder="e.g. A1B2C3D4E5" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} />
            <button type="submit" className="z-btn z-btn-primary">Join</button>
          </form>

          <div className="z-card-elevated" style={{ marginTop: 'auto', fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={15} style={{ color: 'var(--status-success)' }} /> Honest Infrastructure Disclosure
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>
              <strong>1:1 P2P WebRTC</strong> uses free Supabase Realtime signaling + STUN ($0). Strict corporate/mobile symmetric NATs require self-hosted Coturn TURN; 20–100+ rooms require deploying our self-hosted open-source LiveKit SFU Docker stack (`infra/livekit-selfhosted/`) and running live device load tests.
            </div>
          </div>
        </div>
      </div>

      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>Call History &amp; Scheduled Rooms</h3>
        {loading ? (
          <LoadingBlock rows={2} />
        ) : calls.length === 0 ? (
          <EmptyState icon={<PhoneCall size={28} />} title="No call history yet" description="Launch a 1:1 WebRTC call or schedule a room above." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {calls.map((c) => (
              <div key={c.id} className="z-card-elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{c.title || c.call_type}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    Code: <span className="font-mono">{c.room_code}</span> • {c.status} • {new Date(c.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => (c.max_participants <= 2 ? connectP2PWebRTC(c, true) : connectToLiveKit(c))}
                >
                  Open Room
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
