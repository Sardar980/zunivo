import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Hand,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  MoreHorizontal,
  Pause,
  PhoneCall,
  PhoneOff,
  Play,
  Radio,
  Search,
  Shield,
  Sparkles,
  SwitchCamera,
  Unlock,
  UserPlus,
  UserX,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { useCall, type VideoEffectMode } from '../contexts/CallContext';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { UserAvatar } from './StatusViews';
import type { FriendsHubData, PublicProfile } from '../types/database';

type CornerPos = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

function formatCallDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const VideoSurface: React.FC<{
  stream: MediaStream | null;
  muted?: boolean;
  mirror?: boolean;
  audioOutputId?: string;
  speakerOn?: boolean;
  style?: React.CSSProperties;
}> = ({ stream, muted = false, mirror = false, audioOutputId, speakerOn = true, style }) => {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) {
      void el.play().catch(() => {});
    }
  }, [stream]);

  useEffect(() => {
    const el = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || muted) return;
    el.volume = speakerOn ? 1.0 : 0.45;
    if (audioOutputId && audioOutputId !== 'default' && typeof el.setSinkId === 'function') {
      void el.setSinkId(audioOutputId).catch(() => {});
    }
  }, [audioOutputId, speakerOn, muted]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        transform: mirror ? 'scaleX(-1)' : undefined,
        ...style,
      }}
    />
  );
};

export const GlobalCallOverlay: React.FC = () => {
  const { user, profile } = useAuth();
  const {
    callState,
    activeCall,
    participants,
    incomingCall,
    localStream,
    remotePeers,
    isVideoCall,
    isGroupCall,
    micEnabled,
    camEnabled,
    facingMode,
    screenSharing,
    screenSharePaused,
    handRaised,
    audioOnlyMode,
    speakerOn,
    audioOutputs,
    selectedAudioOutputId,
    videoEffect,
    activeSpeakerId,
    networkQuality,
    durationSeconds,
    isMinimized,
    callError,
    statusNote,
    acceptIncomingCall,
    declineIncomingCall,
    inviteFriendToCall,
    hostManageMeeting,
    toggleRaiseHand,
    endOrLeaveCall,
    toggleMic,
    toggleCam,
    flipCamera,
    toggleScreenShare,
    togglePauseScreenShare,
    toggleAudioOnly,
    setSpeakerOn,
    selectAudioOutput,
    setVideoEffect,
    setMinimized,
    clearError,
  } = useCall();

  const [swappedMain, setSwappedMain] = useState(false);
  const [screenFullscreen, setScreenFullscreen] = useState(false);
  const [pipCorner, setPipCorner] = useState<CornerPos>('bottom-right');
  const [pipDragOffset, setPipDragOffset] = useState<{ x: number; y: number } | null>(null);
  const pipStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const callContainerRef = useRef<HTMLDivElement>(null);

  const [moreOpen, setMoreOpen] = useState(false);
  const [hostControlsOpen, setHostControlsOpen] = useState(false);
  const [addPeopleOpen, setAddPeopleOpen] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [friendsList, setFriendsList] = useState<PublicProfile[]>([]);
  const [friendSearch, setFriendSearch] = useState('');
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());

  const closeAllSheets = () => {
    setMoreOpen(false);
    setHostControlsOpen(false);
    setAddPeopleOpen(false);
    setEffectsOpen(false);
    setAudioMenuOpen(false);
  };

  // Load friends when Add People drawer opens
  useEffect(() => {
    if (!addPeopleOpen || !user?.id) return;
    void supabase.rpc('get_friends_hub_data').then(({ data }) => {
      const hub = data as FriendsHubData | null;
      setFriendsList((hub?.friends ?? []).map((f) => f.profile));
    });
  }, [addPeopleOpen, user?.id]);

  // Reset PiP swap when call resets
  useEffect(() => {
    if (callState === 'idle') {
      setSwappedMain(false);
      closeAllSheets();
      setInvitedIds(new Set());
    }
  }, [callState]);

  const primaryPeer = useMemo(() => {
    const others = participants.filter((p) => p.user_id !== user?.id);
    return others[0]?.profile ?? null;
  }, [participants, user?.id]);

  const displayTitle = useMemo(() => {
    if (isGroupCall) {
      const others = participants.filter((p) => p.user_id !== user?.id).map((p) => p.profile.display_name);
      return activeCall?.title || (others.length > 0 ? others.join(', ') : 'Group Call');
    }
    return primaryPeer?.display_name ?? activeCall?.title ?? 'ZUNIVO Call';
  }, [isGroupCall, participants, user?.id, activeCall?.title, primaryPeer]);

  // PiP corner drag + tap-to-swap gesture
  const handlePipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pipStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
    setPipDragOffset({ x: 0, y: 0 });
  };

  const handlePipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pipStartRef.current) return;
    const dx = e.clientX - pipStartRef.current.x;
    const dy = e.clientY - pipStartRef.current.y;
    if (Math.hypot(dx, dy) > 8) pipStartRef.current.moved = true;
    setPipDragOffset({ x: dx, y: dy });
  };

  const handlePipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pipStartRef.current;
    pipStartRef.current = null;
    setPipDragOffset(null);
    if (!start) return;
    if (!start.moved) {
      setSwappedMain((v) => !v);
      return;
    }
    // Snap to closest corner of viewport
    const midX = window.innerWidth / 2;
    const midY = window.innerHeight / 2;
    const vertical = e.clientY < midY ? 'top' : 'bottom';
    const horizontal = e.clientX < midX ? 'left' : 'right';
    setPipCorner(`${vertical}-${horizontal}` as CornerPos);
  };

  // 1. FULL-SCREEN WHATSAPP-STYLE INCOMING CALL SCREEN
  if (incomingCall && callState === 'ringing_in') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Incoming ZUNIVO Call"
        className="z-call-fullscreen"
      >
        <div className="z-call-ambient-bg" />
        <div className="z-call-incoming-center">
          <div className="z-call-badge-row">
            <span className="z-call-glass-pill">
              {incomingCall.isVideo ? <Video size={14} /> : <PhoneCall size={14} />}
              {incomingCall.isGroup
                ? `Incoming Group ${incomingCall.isVideo ? 'Video' : 'Voice'} Call`
                : `Incoming ZUNIVO ${incomingCall.isVideo ? 'Video' : 'Voice'} Call`}
            </span>
          </div>

          <div className="z-call-avatar-pulse-wrap">
            <div className="z-call-pulse-ring" />
            <div className="z-call-pulse-ring delayed" />
            <UserAvatar name={incomingCall.callerName} src={incomingCall.callerAvatar} size={112} online />
          </div>

          <div style={{ textAlign: 'center', marginTop: 18 }}>
            <h2 className="font-display" style={{ fontSize: '1.65rem', fontWeight: 800, color: '#ffffff' }}>
              {incomingCall.callerName}
            </h2>
            {incomingCall.callerUsername && (
              <div style={{ fontSize: '0.9rem', color: 'rgba(226,232,240,0.8)', marginTop: 4 }}>
                @{incomingCall.callerUsername}
              </div>
            )}
            <div style={{ fontSize: '0.82rem', color: '#93c5fd', marginTop: 8, letterSpacing: '0.04em' }}>
              End-to-end DTLS-SRTP encrypted • Ringing...
            </div>
          </div>

          <div className="z-call-incoming-actions">
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="z-call-round-btn decline"
                onClick={() => void declineIncomingCall('decline')}
                aria-label="Decline call"
              >
                <PhoneOff size={28} />
              </button>
              <span style={{ fontSize: '0.78rem', color: '#fca5a5', fontWeight: 600 }}>Decline</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="z-call-round-btn accept"
                onClick={() => void acceptIncomingCall()}
                aria-label="Accept call"
              >
                {incomingCall.isVideo ? <Video size={28} /> : <PhoneCall size={28} />}
              </button>
              <span style={{ fontSize: '0.78rem', color: '#6ee7b7', fontWeight: 600 }}>Accept</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Nothing active to show
  if (callState === 'idle' || !activeCall) {
    if (!callError) return null;
    return (
      <div
        role="alert"
        style={{
          position: 'fixed',
          top: 'calc(var(--safe-top) + 14px)',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 210,
          width: 'min(92vw, 400px)',
        }}
        className="z-alert danger"
      >
        <span style={{ flex: 1, fontSize: 'var(--text-xs)' }}>{callError}</span>
        <button type="button" className="z-btn-icon" style={{ width: 26, height: 26 }} onClick={clearError} aria-label="Close alert">
          <X size={14} />
        </button>
      </div>
    );
  }

  // 2. MINIMIZED FLOATING ACTIVE-CALL PILL
  if (isMinimized) {
    return (
      <div className="z-call-mini-pill" role="region" aria-label="Active call bar">
        <button
          type="button"
          onClick={() => setMinimized(false)}
          style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, textAlign: 'left', color: '#fff' }}
        >
          <UserAvatar name={displayTitle} src={primaryPeer?.avatar_url} size={36} online />
          <div style={{ minWidth: 0 }}>
            <div className="truncate" style={{ fontWeight: 700, fontSize: '0.84rem' }}>{displayTitle}</div>
            <div style={{ fontSize: '0.72rem', color: '#93c5fd' }}>
              {callState === 'connected' ? formatCallDuration(durationSeconds) : statusNote || callState.replace('_', ' ')}
            </div>
          </div>
        </button>
        <button
          type="button"
          className={`z-call-mini-btn ${!micEnabled ? 'danger' : ''}`}
          onClick={toggleMic}
          aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
        >
          {micEnabled ? <Mic size={16} /> : <MicOff size={16} />}
        </button>
        <button
          type="button"
          className="z-call-mini-btn"
          onClick={() => setMinimized(false)}
          aria-label="Return to full call"
          title="Return to full call"
        >
          <Maximize2 size={16} />
        </button>
        <button
          type="button"
          className="z-call-mini-btn end"
          onClick={() => void endOrLeaveCall()}
          aria-label="End call"
        >
          <PhoneOff size={16} />
        </button>
      </div>
    );
  }

  // 3. FULL-SCREEN IMMERSIVE VOICE / VIDEO / GROUP / SCREEN-SHARE CALL EXPERIENCE
  const primaryRemote = remotePeers[0] ?? null;
  const remoteScreenSharer = remotePeers.find((p) => p.isScreenSharing) ?? null;
  const showMultiGrid = isGroupCall && remotePeers.length > 1 && !remoteScreenSharer;
  const hasActiveLocalVideo = Boolean(localStream && localStream.getVideoTracks().length > 0 && (camEnabled || screenSharing) && !audioOnlyMode);
  const hasActiveRemoteVideo = Boolean(
    primaryRemote &&
      primaryRemote.stream.getVideoTracks().length > 0 &&
      (!primaryRemote.isCameraOff || primaryRemote.isScreenSharing),
  );
  const showVideoStage =
    !audioOnlyMode &&
    (isVideoCall || screenSharing || Boolean(remoteScreenSharer) || remotePeers.some((p) => p.stream.getVideoTracks().length > 0));

  const toggleScreenFullscreen = () => {
    const el = callContainerRef.current;
    if (!document.fullscreenElement && el?.requestFullscreen) {
      void el.requestFullscreen().then(() => setScreenFullscreen(true)).catch(() => setScreenFullscreen((v) => !v));
    } else if (document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().then(() => setScreenFullscreen(false)).catch(() => setScreenFullscreen(false));
    } else {
      setScreenFullscreen((v) => !v);
    }
  };

  const pipPositionStyle: React.CSSProperties = {
    top: pipCorner.startsWith('top') ? 'calc(var(--safe-top) + 74px)' : undefined,
    bottom: pipCorner.startsWith('bottom') ? 'calc(var(--safe-bottom) + 114px)' : undefined,
    left: pipCorner.endsWith('left') ? 14 : undefined,
    right: pipCorner.endsWith('right') ? 14 : undefined,
    transform: pipDragOffset ? `translate3d(${pipDragOffset.x}px, ${pipDragOffset.y}px, 0)` : undefined,
  };

  const qualityLabel =
    networkQuality === 'excellent'
      ? 'HD • Excellent'
      : networkQuality === 'good'
        ? 'Good'
        : networkQuality === 'fair'
          ? 'Fair • Adapting'
          : networkQuality === 'poor'
            ? 'Weak Network'
            : 'Encrypted';

  const qualityColor =
    networkQuality === 'excellent' || networkQuality === 'good'
      ? '#34d399'
      : networkQuality === 'fair'
        ? '#fbbf24'
        : networkQuality === 'poor'
          ? '#f87171'
          : '#93c5fd';

  const statusText =
    callState === 'connected'
      ? formatCallDuration(durationSeconds)
      : callState === 'ringing_out'
        ? 'Ringing...'
        : callState === 'connecting'
          ? 'Connecting...'
          : callState === 'reconnecting'
            ? 'Reconnecting...'
            : callState === 'busy'
              ? 'Line Busy'
              : callState === 'rejected'
                ? 'Call Declined'
                : callState === 'missed'
                  ? 'No Answer'
                  : 'Call Ended';

  const existingParticipantIds = new Set(participants.map((p) => p.user_id));
  const invitableFriends = friendsList.filter(
    (f) =>
      !existingParticipantIds.has(f.id) &&
      (!friendSearch.trim() ||
        f.display_name.toLowerCase().includes(friendSearch.toLowerCase()) ||
        f.username.toLowerCase().includes(friendSearch.toLowerCase())),
  );

  return (
    <div ref={callContainerRef} role="dialog" aria-modal="true" aria-label="Active ZUNIVO Call" className="z-call-fullscreen">
      {/* MAIN VIDEO, SCREEN-SHARE OR VOICE CANVAS */}
      {showVideoStage ? (
        remoteScreenSharer ? (
          /* DEDICATED REMOTE SCREEN-SHARING PRESENTATION STAGE (1:1 & GROUP) */
          <div
            className="z-call-stage-1to1"
            style={{ background: '#04070f', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}
          >
            <VideoSurface
              stream={remoteScreenSharer.stream}
              audioOutputId={selectedAudioOutputId}
              speakerOn={speakerOn}
              style={{ objectFit: 'contain', background: '#04070f' }}
            />
            {/* Keep other group peers' audio active while focused on the shared screen */}
            {remotePeers
              .filter((rp) => rp.userId !== remoteScreenSharer.userId)
              .map((rp) => (
                <VideoSurface
                  key={rp.userId}
                  stream={rp.stream}
                  audioOutputId={selectedAudioOutputId}
                  speakerOn={speakerOn}
                  style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                />
              ))}
            <div
              style={{
                position: 'absolute',
                top: 'calc(var(--safe-top) + 64px)',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 18,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 12px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.84)',
                border: '1px solid rgba(96, 165, 250, 0.45)',
                color: '#f8fafc',
                fontSize: '0.76rem',
                fontWeight: 600,
                backdropFilter: 'blur(12px)',
                maxWidth: 'calc(100% - 24px)',
              }}
            >
              <MonitorUp size={14} style={{ color: '#60a5fa', flexShrink: 0 }} />
              <span className="truncate">
                Viewing {remoteScreenSharer.profile?.display_name ?? 'Participant'}&apos;s screen
                {remoteScreenSharer.isScreenSharePaused ? ' (Paused)' : ''}
              </span>
              <button
                type="button"
                onClick={toggleScreenFullscreen}
                aria-label={screenFullscreen ? 'Exit fullscreen screen view' : 'Fullscreen screen view'}
                style={{
                  padding: '3px 8px',
                  borderRadius: 999,
                  background: 'rgba(59, 130, 246, 0.28)',
                  color: '#dbeafe',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                {screenFullscreen ? 'Exit Full' : 'Fullscreen'}
              </button>
            </div>
          </div>
        ) : showMultiGrid ? (
          /* MULTI-PERSON GROUP VIDEO GRID */
          <div className={`z-call-group-grid count-${Math.min(remotePeers.length + 1, 6)}`}>
            {remotePeers.map((rp) => {
              const speaking = activeSpeakerId === rp.userId;
              return (
                <div key={rp.userId} className={`z-call-grid-tile ${speaking ? 'speaking' : ''}`}>
                  {rp.stream.getVideoTracks().length > 0 && (!rp.isCameraOff || rp.isScreenSharing) ? (
                    <VideoSurface
                      stream={rp.stream}
                      audioOutputId={selectedAudioOutputId}
                      speakerOn={speakerOn}
                      style={rp.isScreenSharing ? { objectFit: 'contain', background: '#04070f' } : undefined}
                    />
                  ) : (
                    <div className="z-call-tile-placeholder">
                      <UserAvatar name={rp.profile?.display_name ?? 'Member'} src={rp.profile?.avatar_url} size={68} />
                    </div>
                  )}
                  <div className="z-call-tile-label">
                    <span>{rp.profile?.display_name ?? 'Participant'}</span>
                    {rp.isMuted && <MicOff size={12} style={{ color: '#f87171' }} />}
                  </div>
                </div>
              );
            })}
            {/* Local user tile inside group grid */}
            <div className="z-call-grid-tile">
              {hasActiveLocalVideo ? (
                <VideoSurface
                  stream={localStream}
                  muted
                  mirror={facingMode === 'user' && !screenSharing}
                  style={screenSharing ? { objectFit: 'contain', background: '#04070f' } : undefined}
                />
              ) : (
                <div className="z-call-tile-placeholder">
                  <UserAvatar name={profile?.display_name ?? 'You'} src={profile?.avatar_url} size={68} />
                </div>
              )}
              <div className="z-call-tile-label">
                <span>{screenSharing ? 'Your Screen' : 'You'}</span>
                {!micEnabled && <MicOff size={12} style={{ color: '#f87171' }} />}
              </div>
            </div>
          </div>
        ) : (
          /* 1:1 FULL-SCREEN VIDEO WITH DRAGGABLE & TAPPABLE CORNER PIP */
          <div className="z-call-stage-1to1">
            {/* Full-screen primary video (remote by default, swapped to local on tap/button) */}
            {!swappedMain ? (
              hasActiveRemoteVideo && primaryRemote ? (
                <VideoSurface
                  stream={primaryRemote.stream}
                  audioOutputId={selectedAudioOutputId}
                  speakerOn={speakerOn}
                  style={primaryRemote.isScreenSharing ? { objectFit: 'contain', background: '#04070f' } : undefined}
                />
              ) : (
                <div className="z-call-voice-stage">
                  <div className="z-call-ambient-bg" />
                  {/* Hidden audio element to ensure remote audio plays even if remote camera is off */}
                  {primaryRemote && (
                    <VideoSurface
                      stream={primaryRemote.stream}
                      audioOutputId={selectedAudioOutputId}
                      speakerOn={speakerOn}
                      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                    />
                  )}
                  <div className="z-call-avatar-pulse-wrap">
                    {callState === 'ringing_out' && <div className="z-call-pulse-ring" />}
                    <UserAvatar name={displayTitle} src={primaryPeer?.avatar_url} size={116} online />
                  </div>
                  <div style={{ marginTop: 18, textAlign: 'center', zIndex: 2 }}>
                    <div className="font-display" style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff' }}>
                      {displayTitle}
                    </div>
                    <div style={{ fontSize: '0.9rem', color: '#93c5fd', marginTop: 4 }}>{statusText}</div>
                  </div>
                </div>
              )
            ) : hasActiveLocalVideo ? (
              <VideoSurface
                stream={localStream}
                muted
                mirror={facingMode === 'user' && !screenSharing}
                style={screenSharing ? { objectFit: 'contain', background: '#04070f' } : undefined}
              />
            ) : (
              <div className="z-call-voice-stage">
                <UserAvatar name={profile?.display_name ?? 'You'} src={profile?.avatar_url} size={112} />
                <div style={{ marginTop: 12, color: '#cbd5e1', fontSize: '0.9rem' }}>Your camera is off</div>
              </div>
            )}

            {/* Floating Draggable Corner PiP Window (Tap to Swap / Drag to Corners) */}
            <div
              className="z-call-pip"
              style={pipPositionStyle}
              onPointerDown={handlePipPointerDown}
              onPointerMove={handlePipPointerMove}
              onPointerUp={handlePipPointerUp}
              role="button"
              tabIndex={0}
              aria-label="Swap primary and preview camera video (drag to move corner)"
              title="Tap to swap • Drag to move corner"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setSwappedMain((v) => !v);
              }}
            >
              {!swappedMain ? (
                hasActiveLocalVideo ? (
                  <VideoSurface
                    stream={localStream}
                    muted
                    mirror={facingMode === 'user' && !screenSharing}
                    style={screenSharing ? { objectFit: 'contain', background: '#04070f' } : undefined}
                  />
                ) : (
                  <div className="z-call-tile-placeholder">
                    <UserAvatar name={profile?.display_name ?? 'You'} src={profile?.avatar_url} size={46} />
                  </div>
                )
              ) : hasActiveRemoteVideo && primaryRemote ? (
                <VideoSurface
                  stream={primaryRemote.stream}
                  audioOutputId={selectedAudioOutputId}
                  speakerOn={speakerOn}
                />
              ) : (
                <div className="z-call-tile-placeholder">
                  <UserAvatar name={displayTitle} src={primaryPeer?.avatar_url} size={46} />
                </div>
              )}
              <span className="z-call-pip-tag">
                {!swappedMain ? (screenSharing ? 'Your Screen' : 'You') : primaryPeer?.display_name ?? 'Peer'}
              </span>
            </div>
          </div>
        )
      ) : (
        /* VOICE CALL / AUDIO-ONLY FULL-SCREEN STAGE */
        <div className="z-call-voice-stage">
          <div className="z-call-ambient-bg" />
          {/* Attach remote audio streams cleanly */}
          {remotePeers.map((rp) => (
            <VideoSurface
              key={rp.userId}
              stream={rp.stream}
              audioOutputId={selectedAudioOutputId}
              speakerOn={speakerOn}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
            />
          ))}
          <div className="z-call-avatar-pulse-wrap">
            {(callState === 'ringing_out' || activeSpeakerId) && <div className="z-call-pulse-ring" />}
            <UserAvatar name={displayTitle} src={primaryPeer?.avatar_url} size={120} online />
          </div>
          <div style={{ marginTop: 22, textAlign: 'center', zIndex: 2, paddingInline: 20 }}>
            <h2 className="font-display" style={{ fontSize: '1.6rem', fontWeight: 800, color: '#ffffff' }}>
              {displayTitle}
            </h2>
            <div style={{ fontSize: '0.95rem', color: '#93c5fd', marginTop: 6, fontWeight: 600 }}>
              {statusText}
            </div>
            {audioOnlyMode && (
              <div style={{ marginTop: 8 }}>
                <span className="z-call-glass-pill">
                  <Radio size={13} /> Audio-Only Weak-Network Mode
                </span>
              </div>
            )}
            {isGroupCall && participants.length > 1 && (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
                {participants.map((p) => (
                  <span
                    key={p.user_id}
                    className="z-call-glass-pill"
                    style={{
                      borderColor: activeSpeakerId === p.user_id ? '#34d399' : undefined,
                    }}
                  >
                    <UserAvatar name={p.profile.display_name} src={p.profile.avatar_url} size={22} />
                    <span>{p.user_id === user?.id ? 'You' : p.profile.display_name}</span>
                    <span style={{ opacity: 0.7, fontSize: 10 }}>({p.status})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TOP IMMERSIVE HUD BAR */}
      <div className="z-call-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <button
            type="button"
            className="z-call-hud-btn"
            onClick={() => setMinimized(true)}
            aria-label="Minimize call"
            title="Minimize call"
            style={{ flexShrink: 0 }}
          >
            <Minimize2 size={17} />
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="font-display truncate" style={{ fontSize: '0.94rem', fontWeight: 700, color: '#fff' }}>
              {displayTitle}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.7rem', color: 'rgba(226,232,240,0.88)' }}>
              <span style={{ flexShrink: 0 }}>{statusText}</span>
              <span>•</span>
              <span className="truncate" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: qualityColor, fontWeight: 600 }}>
                <Wifi size={11} /> {qualityLabel}
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {/* Prominent Screen Share Control right in the top HUD */}
          <button
            type="button"
            className="z-call-hud-btn"
            onClick={() => void toggleScreenShare()}
            aria-label={screenSharing ? 'Stop screen share' : 'Share screen'}
            title={screenSharing ? 'Stop Screen Share' : 'Share Screen'}
            style={screenSharing ? { background: 'rgba(37, 99, 235, 0.85)', borderColor: '#93c5fd' } : undefined}
          >
            {screenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
          </button>
          {showVideoStage && !showMultiGrid && !remoteScreenSharer && (
            <button
              type="button"
              className="z-call-hud-btn"
              onClick={() => setSwappedMain((v) => !v)}
              aria-label="Swap camera view"
              title="Swap Main & PiP View"
            >
              <ArrowLeftRight size={16} />
            </button>
          )}
          <button
            type="button"
            className="z-call-hud-btn"
            onClick={() => {
              const next = !addPeopleOpen;
              closeAllSheets();
              setAddPeopleOpen(next);
            }}
            aria-label="Add participants"
            title="Add People to Call"
          >
            <UserPlus size={16} />
          </button>
        </div>
      </div>

      {/* LOCAL PRESENTER LIVE SCREEN-SHARING CONTROLS BAR */}
      {screenSharing && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(var(--safe-top) + 64px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 19,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 999,
            background: screenSharePaused ? 'rgba(180, 83, 9, 0.9)' : 'rgba(29, 78, 216, 0.9)',
            border: '1px solid rgba(255, 255, 255, 0.28)',
            color: '#ffffff',
            fontSize: '0.75rem',
            fontWeight: 700,
            backdropFilter: 'blur(10px)',
            maxWidth: 'calc(100% - 20px)',
          }}
        >
          <MonitorUp size={14} style={{ flexShrink: 0 }} />
          <span className="truncate">{screenSharePaused ? 'Screen Share Paused' : 'Sharing Your Screen Live'}</span>
          <button
            type="button"
            onClick={() => void togglePauseScreenShare()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '3px 8px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.2)',
              color: '#fff',
              fontSize: '0.7rem',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {screenSharePaused ? <><Play size={11} /> Resume</> : <><Pause size={11} /> Pause</>}
          </button>
          <button
            type="button"
            onClick={() => void toggleScreenShare()}
            style={{
              padding: '3px 8px',
              borderRadius: 999,
              background: 'rgba(239, 68, 68, 0.92)',
              color: '#fff',
              fontSize: '0.7rem',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            Stop
          </button>
        </div>
      )}

      {/* LIVE STATUS / ERROR TOAST INSIDE CALL */}
      {(statusNote || callError) && (
        <div className="z-call-status-banner" style={screenSharing || remoteScreenSharer ? { top: 'calc(var(--safe-top) + 112px)' } : undefined}>
          <span>{callError || statusNote}</span>
          {callError && (
            <button type="button" onClick={clearError} style={{ color: '#fff', marginLeft: 8 }} aria-label="Dismiss">
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {/* POPOVER: MORE CALL CONTROLS (Keeps primary bottom dock strictly 5 clean buttons with zero overflow!) */}
      {moreOpen && (
        <div className="z-call-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div className="font-display" style={{ fontWeight: 700, fontSize: '0.94rem' }}>
              Call &amp; Meeting Controls
            </div>
            <button type="button" className="z-call-hud-btn" onClick={() => setMoreOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            <button
              type="button"
              className={`z-btn z-btn-sm ${screenSharing ? 'z-btn-primary' : 'z-btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
              onClick={() => {
                setMoreOpen(false);
                void toggleScreenShare();
              }}
            >
              {screenSharing ? <MonitorOff size={18} /> : <MonitorUp size={18} />}
              <span style={{ fontSize: 11 }}>{screenSharing ? 'Stop Share' : 'Share Screen'}</span>
            </button>

            {isVideoCall && !audioOnlyMode && (
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
                onClick={() => {
                  setMoreOpen(false);
                  void flipCamera();
                }}
              >
                <SwitchCamera size={18} />
                <span style={{ fontSize: 11 }}>Flip Cam</span>
              </button>
            )}

            {isVideoCall && (
              <button
                type="button"
                className={`z-btn z-btn-sm ${videoEffect !== 'none' ? 'z-btn-primary' : 'z-btn-secondary'}`}
                style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
                onClick={() => {
                  closeAllSheets();
                  setEffectsOpen(true);
                }}
              >
                <Sparkles size={18} />
                <span style={{ fontSize: 11 }}>Effects</span>
              </button>
            )}

            <button
              type="button"
              className={`z-btn z-btn-sm ${audioOnlyMode ? 'z-btn-primary' : 'z-btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
              onClick={() => {
                setMoreOpen(false);
                toggleAudioOnly();
              }}
            >
              <Radio size={18} />
              <span style={{ fontSize: 11 }}>Audio Only</span>
            </button>

            <button
              type="button"
              className={`z-btn z-btn-sm ${handRaised ? 'z-btn-primary' : 'z-btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
              onClick={() => {
                setMoreOpen(false);
                void toggleRaiseHand();
              }}
            >
              <Hand size={18} />
              <span style={{ fontSize: 11 }}>{handRaised ? 'Lower Hand' : 'Raise Hand'}</span>
            </button>

            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
              onClick={() => {
                closeAllSheets();
                setAddPeopleOpen(true);
              }}
            >
              <UserPlus size={18} />
              <span style={{ fontSize: 11 }}>Add People</span>
            </button>

            {(activeCall.host_id === user?.id || (activeCall.co_host_ids ?? []).includes(user?.id ?? '')) && (
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
                onClick={() => {
                  closeAllSheets();
                  setHostControlsOpen(true);
                }}
              >
                <Shield size={18} />
                <span style={{ fontSize: 11 }}>Host Controls</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* POPOVER: ZOOM-STYLE HOST & CO-HOST MEETING CONTROLS */}
      {hostControlsOpen && (
        <div className="z-call-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div className="font-display" style={{ fontWeight: 700, fontSize: '0.94rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Shield size={16} /> Host Meeting Controls
            </div>
            <button type="button" className="z-call-hud-btn" onClick={() => setHostControlsOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, marginBottom: 10 }}>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void hostManageMeeting('mute_all')}>
              <MicOff size={13} /> Mute All
            </button>
            <button
              type="button"
              className={`z-btn z-btn-sm ${activeCall.is_locked ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => void hostManageMeeting(activeCall.is_locked ? 'unlock_meeting' : 'lock_meeting')}
            >
              {activeCall.is_locked ? <><Unlock size={13} /> Unlock Room</> : <><Lock size={13} /> Lock Room</>}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => void hostManageMeeting('toggle_unmute_perm')}
            >
              {activeCall.allow_participant_unmute === false ? 'Allow Unmute' : 'Disallow Unmute'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => void hostManageMeeting('toggle_camera_perm')}
            >
              {activeCall.allow_participant_camera === false ? 'Allow Camera' : 'Disallow Camera'}
            </button>
          </div>

          <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, marginBottom: 6 }}>
            Participants ({participants.length})
          </div>
          <div style={{ maxHeight: 170, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {participants.filter((p) => p.user_id !== user?.id).map((p) => (
              <div
                key={p.user_id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '6px 8px',
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.06)',
                  fontSize: 11.5,
                }}
              >
                <div className="truncate" style={{ minWidth: 0 }}>
                  <strong>{p.profile.display_name}</strong> ({p.status}{p.is_hand_raised ? ' • ✋' : ''})
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  {p.status === 'waiting' && (
                    <button type="button" className="z-btn z-btn-primary z-btn-sm" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => void hostManageMeeting('admit_participant', p.user_id)}>
                      Admit
                    </button>
                  )}
                  <button type="button" className="z-btn z-btn-secondary z-btn-sm" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => void hostManageMeeting('promote_cohost', p.user_id)}>
                    Co-Host
                  </button>
                  <button type="button" className="z-btn z-btn-danger z-btn-sm" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => void hostManageMeeting('remove_participant', p.user_id)} title="Remove">
                    <UserX size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="z-btn z-btn-danger z-btn-sm"
            style={{ width: '100%', marginTop: 10 }}
            onClick={() => void hostManageMeeting('end_for_everyone')}
          >
            <PhoneOff size={14} /> End Meeting for Everyone
          </button>
        </div>
      )}

      {/* POPOVER: ADD PEOPLE TO ACTIVE CALL */}
      {addPeopleOpen && (
        <div className="z-call-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div className="font-display" style={{ fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Users size={16} /> Add Friends to Call
            </div>
            <button type="button" className="z-call-hud-btn" onClick={() => setAddPeopleOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ position: 'relative', marginBottom: 10 }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: '#94a3b8' }} />
            <input
              className="z-input"
              style={{ paddingLeft: 32, background: 'rgba(15,23,42,0.7)', color: '#fff', borderColor: 'rgba(148,163,184,0.25)' }}
              placeholder="Search friends to invite..."
              value={friendSearch}
              onChange={(e) => setFriendSearch(e.target.value)}
            />
          </div>
          <div style={{ maxHeight: 210, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {invitableFriends.length === 0 ? (
              <div style={{ fontSize: '0.78rem', color: '#94a3b8', textAlign: 'center', padding: 14 }}>
                All eligible friends are already in this call or none match your search.
              </div>
            ) : (
              invitableFriends.map((f) => {
                const done = invitedIds.has(f.id);
                return (
                  <div
                    key={f.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.06)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <UserAvatar name={f.display_name} src={f.avatar_url} size={32} online={f.is_online} />
                      <div style={{ minWidth: 0 }}>
                        <div className="truncate" style={{ fontSize: '0.82rem', fontWeight: 700, color: '#fff' }}>{f.display_name}</div>
                        <div className="truncate" style={{ fontSize: '0.7rem', color: '#94a3b8' }}>@{f.username}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={done}
                      className="z-btn z-btn-primary z-btn-sm"
                      onClick={async () => {
                        const res = await inviteFriendToCall(f);
                        if (res.ok) setInvitedIds((prev) => new Set(prev).add(f.id));
                      }}
                    >
                      {done ? <><Check size={13} /> Ringing</> : <><UserPlus size={13} /> Invite</>}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* POPOVER: VIDEO EFFECTS & BACKGROUND BLUR */}
      {effectsOpen && isVideoCall && (
        <div className="z-call-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div className="font-display" style={{ fontWeight: 700, fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={15} /> Video Backgrounds &amp; Studio Effects
            </div>
            <button type="button" className="z-call-hud-btn" onClick={() => setEffectsOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
            {(
              [
                { id: 'none', label: 'Original Camera' },
                { id: 'blur', label: 'Portrait Soft Blur' },
                { id: 'studio_cobalt', label: 'Cobalt Studio' },
                { id: 'studio_warm', label: 'Warm Daylight' },
                { id: 'studio_dark', label: 'Cinema Contrast' },
              ] as Array<{ id: VideoEffectMode; label: string }>
            ).map((ef) => (
              <button
                key={ef.id}
                type="button"
                className={`z-btn z-btn-sm ${videoEffect === ef.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                onClick={() => void setVideoEffect(ef.id)}
              >
                {ef.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: 8 }}>
            Real-time on-device Canvas video processing (zero cloud video upload).
          </div>
        </div>
      )}

      {/* POPOVER: AUDIO OUTPUT / SPEAKER / BLUETOOTH ROUTING */}
      {audioMenuOpen && (
        <div className="z-call-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div className="font-display" style={{ fontWeight: 700, fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Volume2 size={15} /> Audio Output &amp; Routing
            </div>
            <button type="button" className="z-call-hud-btn" onClick={() => setAudioMenuOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button
              type="button"
              className={`z-btn z-btn-sm ${speakerOn ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => setSpeakerOn(!speakerOn)}
              style={{ justifyContent: 'space-between' }}
            >
              <span>Speakerphone Level</span>
              <span>{speakerOn ? 'High (Speaker)' : 'Soft (Earpiece)'}</span>
            </button>
            {audioOutputs.length > 0 ? (
              audioOutputs.map((dev) => (
                <button
                  key={dev.deviceId}
                  type="button"
                  className={`z-btn z-btn-sm ${selectedAudioOutputId === dev.deviceId ? 'z-btn-primary' : 'z-btn-secondary'}`}
                  onClick={() => selectAudioOutput(dev.deviceId)}
                  style={{ justifyContent: 'space-between' }}
                >
                  <span className="truncate">{dev.label || 'System Audio Output'}</span>
                  {selectedAudioOutputId === dev.deviceId && <Check size={14} />}
                </button>
              ))
            ) : (
              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                Bluetooth &amp; earpiece routing is managed automatically by Android/OS audio controls on this device.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ZERO-OVERFLOW 5-BUTTON GLASS CALL CONTROL DOCK */}
      <div className="z-call-controls-dock">
        <button
          type="button"
          className={`z-call-ctrl-btn ${!micEnabled ? 'off' : ''}`}
          onClick={toggleMic}
          aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
          title={micEnabled ? 'Mute' : 'Unmute'}
        >
          {micEnabled ? <Mic size={20} /> : <MicOff size={20} />}
          <span>{micEnabled ? 'Mute' : 'Muted'}</span>
        </button>

        <button
          type="button"
          className={`z-call-ctrl-btn ${!camEnabled || audioOnlyMode ? 'off' : ''}`}
          onClick={() => void toggleCam()}
          aria-label={camEnabled ? 'Turn camera off' : 'Turn camera on'}
          title="Camera"
        >
          {camEnabled && !audioOnlyMode ? <Video size={20} /> : <VideoOff size={20} />}
          <span>Camera</span>
        </button>

        <button
          type="button"
          className={`z-call-ctrl-btn ${!speakerOn ? 'off' : ''}`}
          onClick={() => {
            const next = !audioMenuOpen;
            closeAllSheets();
            setAudioMenuOpen(next);
          }}
          aria-label="Speaker and audio routing"
          title="Speaker / Bluetooth"
        >
          {speakerOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
          <span>Audio</span>
        </button>

        <button
          type="button"
          className={`z-call-ctrl-btn ${moreOpen || screenSharing || handRaised ? 'active' : ''}`}
          onClick={() => {
            const next = !moreOpen;
            closeAllSheets();
            setMoreOpen(next);
          }}
          aria-label="More call controls"
          title="More Controls (Screen Share, Flip, Effects, Host Controls)"
        >
          <MoreHorizontal size={20} />
          <span>More</span>
        </button>

        <button
          type="button"
          className="z-call-ctrl-btn end"
          onClick={() => void endOrLeaveCall()}
          aria-label="End call"
          title="End Call"
        >
          <PhoneOff size={20} />
          <span>End</span>
        </button>
      </div>
    </div>
  );
};
