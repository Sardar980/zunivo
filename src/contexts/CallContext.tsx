import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  dispatchVerifiedNotification,
  loadNotificationPreferences,
  playZunivoSound,
  stopZunivoRingtone,
} from '../lib/notifications';
import {
  dismissAndroidCallNotification,
  isNativeAndroid,
  listenAndroidScreenFrames,
  listenAndroidScreenShareState,
  pauseAndroidScreenCapture,
  requestAndroidScreenCapture,
  resumeAndroidScreenCapture,
  startAndroidCallService,
  stopAndroidCallService,
  stopAndroidScreenCapture,
} from '../lib/nativeBridge';
import { createNativeScreenShareBridge, type ScreenShareTrackBridge } from '../lib/screenShareBridge';
import type {
  CallParticipantInfo,
  CallRecord,
  CallSessionData,
  NotificationPreferences,
  PublicProfile,
} from '../types/database';

export type CallLifecycleState =
  | 'idle'
  | 'ringing_out'
  | 'ringing_in'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'busy'
  | 'rejected'
  | 'missed'
  | 'ended';

export type NetworkQualityLevel = 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';
export type VideoEffectMode = 'none' | 'blur' | 'studio_cobalt' | 'studio_warm' | 'studio_dark';

export interface IncomingCallBanner {
  callId: string;
  callerId: string;
  callerName: string;
  callerUsername?: string;
  callerAvatar?: string | null;
  isVideo: boolean;
  isGroup: boolean;
  callTitle?: string;
  notificationId?: string;
}

export interface RemotePeerStream {
  userId: string;
  stream: MediaStream;
  profile?: PublicProfile;
  isMuted?: boolean;
  isCameraOff?: boolean;
  isScreenSharing?: boolean;
  isScreenSharePaused?: boolean;
}

interface CallContextValue {
  callState: CallLifecycleState;
  activeCall: CallRecord | null;
  participants: CallParticipantInfo[];
  incomingCall: IncomingCallBanner | null;
  localStream: MediaStream | null;
  remotePeers: RemotePeerStream[];
  isVideoCall: boolean;
  isGroupCall: boolean;
  micEnabled: boolean;
  camEnabled: boolean;
  facingMode: 'user' | 'environment';
  screenSharing: boolean;
  screenSharePaused: boolean;
  screenShareSupported: boolean;
  handRaised: boolean;
  audioOnlyMode: boolean;
  speakerOn: boolean;
  audioOutputs: MediaDeviceInfo[];
  selectedAudioOutputId: string;
  videoEffect: VideoEffectMode;
  activeSpeakerId: string | null;
  networkQuality: NetworkQualityLevel;
  durationSeconds: number;
  isMinimized: boolean;
  callError: string | null;
  statusNote: string | null;
  startDirectCall: (target: PublicProfile, mode: 'voice' | 'video') => Promise<{ ok: boolean; error?: string }>;
  startGroupCall: (
    targets: PublicProfile[],
    mode: 'voice' | 'video',
    title?: string,
    conversationId?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  joinMeetingRoom: (callId: string) => Promise<{ ok: boolean; error?: string }>;
  hostManageMeeting: (action: string, targetUserId?: string) => Promise<{ ok: boolean; error?: string }>;
  toggleRaiseHand: () => Promise<void>;
  acceptIncomingCall: (overrideCallId?: string) => Promise<void>;
  declineIncomingCall: (reason?: 'decline' | 'busy') => Promise<void>;
  inviteFriendToCall: (friend: PublicProfile) => Promise<{ ok: boolean; error?: string }>;
  endOrLeaveCall: () => Promise<void>;
  toggleMic: () => void;
  toggleCam: () => Promise<void>;
  flipCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  togglePauseScreenShare: () => Promise<void>;
  toggleAudioOnly: () => void;
  setSpeakerOn: (on: boolean) => void;
  selectAudioOutput: (deviceId: string) => void;
  setVideoEffect: (mode: VideoEffectMode) => Promise<void>;
  setMinimized: (min: boolean) => void;
  clearError: () => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
];

const CallContext = createContext<CallContextValue | undefined>(undefined);

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile } = useAuth();

  const [callState, setCallState] = useState<CallLifecycleState>('idle');
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [participants, setParticipants] = useState<CallParticipantInfo[]>([]);
  const [incomingCall, setIncomingCall] = useState<IncomingCallBanner | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerStream[]>([]);

  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenSharePaused, setScreenSharePaused] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  const [speakerOn, setSpeakerOnState] = useState(true);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState('default');
  const [videoEffect, setVideoEffectState] = useState<VideoEffectMode>('none');
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  const [networkQuality, setNetworkQuality] = useState<NetworkQualityLevel>('unknown');
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMinimized, setIsMinimized] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const prefsRef = useRef<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const activeCallRef = useRef<CallRecord | null>(null);
  const callStateRef = useRef<CallLifecycleState>('idle');
  const participantsRef = useRef<CallParticipantInfo[]>([]);
  const rawCameraStreamRef = useRef<MediaStream | null>(null);
  const activeSendStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const nativeScreenBridgeRef = useRef<ScreenShareTrackBridge | null>(null);
  const nativeScreenCleanupRef = useRef<Array<() => void>>([]);
  const screenShareStartingRef = useRef(false);
  const effectCanvasRafRef = useRef<number | null>(null);
  const effectVideoElRef = useRef<HTMLVideoElement | null>(null);
  const effectStreamRef = useRef<MediaStream | null>(null);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const rtcChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const dbWatchChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speakerTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const seenCallNotifIdsRef = useRef<Set<string>>(new Set());

  const screenShareSupported =
    isNativeAndroid() ||
    (typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'));

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);
  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);

  // Load sound/notification preferences so incoming calls play user's chosen Voice or Video ringtone
  useEffect(() => {
    if (!user?.id) return;
    void loadNotificationPreferences(user.id).then((loaded) => {
      prefsRef.current = loaded;
    });
    const prefCh = supabase
      .channel(`call-sound-prefs:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notification_preferences', filter: `user_id=eq.${user.id}` },
        async () => {
          prefsRef.current = await loadNotificationPreferences(user.id);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(prefCh);
    };
  }, [user?.id]);

  // Enumerate audio output devices (Speaker / Bluetooth / Headphones) when available
  const refreshAudioOutputs = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // ignore
    }
  }, []);

  const stopEffectPipeline = useCallback(() => {
    if (effectCanvasRafRef.current !== null) {
      cancelAnimationFrame(effectCanvasRafRef.current);
      effectCanvasRafRef.current = null;
    }
    effectStreamRef.current?.getTracks().forEach((t) => t.stop());
    effectStreamRef.current = null;
    if (effectVideoElRef.current) {
      effectVideoElRef.current.srcObject = null;
      effectVideoElRef.current = null;
    }
  }, []);

  const cleanupCallResources = useCallback(
    (preserveBannerState = false) => {
      stopZunivoRingtone();
      stopEffectPipeline();

      if (ringTimeoutRef.current) {
        clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
      if (durationTimerRef.current) {
        clearInterval(durationTimerRef.current);
        durationTimerRef.current = null;
      }
      if (statsTimerRef.current) {
        clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      if (speakerTimerRef.current) {
        clearInterval(speakerTimerRef.current);
        speakerTimerRef.current = null;
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }

      pcsRef.current.forEach((pc) => {
        try {
          pc.ontrack = null;
          pc.onicecandidate = null;
          pc.oniceconnectionstatechange = null;
          pc.close();
        } catch {
          // ignore
        }
      });
      pcsRef.current.clear();
      pendingIceRef.current.clear();

      if (rtcChannelRef.current) {
        supabase.removeChannel(rtcChannelRef.current);
        rtcChannelRef.current = null;
      }
      if (dbWatchChannelRef.current) {
        supabase.removeChannel(dbWatchChannelRef.current);
        dbWatchChannelRef.current = null;
      }

      nativeScreenCleanupRef.current.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore
        }
      });
      nativeScreenCleanupRef.current = [];
      nativeScreenBridgeRef.current?.stop();
      nativeScreenBridgeRef.current = null;
      screenShareStartingRef.current = false;

      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      rawCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      rawCameraStreamRef.current = null;
      activeSendStreamRef.current = null;

      void stopAndroidScreenCapture();
      void stopAndroidCallService();

      setLocalStream(null);
      setRemotePeers([]);
      setScreenSharing(false);
      setScreenSharePaused(false);
      setAudioOnlyMode(false);
      setVideoEffectState('none');
      setActiveSpeakerId(null);
      setNetworkQuality('unknown');
      setDurationSeconds(0);
      setIsMinimized(false);
      setMicEnabled(true);
      setCamEnabled(true);

      if (!preserveBannerState) {
        setActiveCall(null);
        setParticipants([]);
        setCallState('idle');
        setStatusNote(null);
      }
    },
    [stopEffectPipeline],
  );

  // Cleanly tear down media when provider unmounts
  useEffect(() => () => cleanupCallResources(), [cleanupCallResources]);

  const fetchIceServers = useCallback(async (): Promise<RTCIceServer[]> => {
    try {
      const iceRes = await Promise.race([
        callEdgeFunction<{ iceServers?: RTCIceServer[] }>('livekit-token', { action: 'ice_config' }, true),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
      ]);
      if (iceRes && iceRes.ok && Array.isArray(iceRes.data?.iceServers) && iceRes.data.iceServers.length > 0) {
        iceServersRef.current = iceRes.data.iceServers;
        return iceRes.data.iceServers;
      }
    } catch {
      // fallback to multi-STUN
    }
    iceServersRef.current = DEFAULT_ICE_SERVERS;
    return DEFAULT_ICE_SERVERS;
  }, []);

  const refreshCallSession = useCallback(async (callId: string): Promise<CallSessionData | null> => {
    const { data, error } = await supabase.rpc('get_call_session', { p_call_id: callId });
    if (error || !data) return null;
    const session = data as CallSessionData;
    setActiveCall(session.call);
    setParticipants(session.participants ?? []);
    return session;
  }, []);

  // Replace or add active video track across ALL connected peers (with automatic SDP renegotiation for voice->screen upgrades)
  const replaceOutgoingVideoTrack = useCallback(
    async (newTrack: MediaStreamTrack | null, ownerStream?: MediaStream | null) => {
      const ch = rtcChannelRef.current;
      const myId = user?.id;
      for (const [peerId, pc] of pcsRef.current.entries()) {
        const videoSender =
          pc.getSenders().find((s) => s.track?.kind === 'video') ??
          pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video')?.sender;
        if (videoSender) {
          await videoSender.replaceTrack(newTrack);
        } else if (newTrack) {
          pc.addTrack(newTrack, ownerStream ?? activeSendStreamRef.current ?? new MediaStream([newTrack]));
          if (ch && myId && pc.signalingState === 'stable') {
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              void ch.send({
                type: 'broadcast',
                event: 'rtc-offer',
                payload: { from: myId, to: peerId, sdp: offer },
              });
            } catch {
              // ignore renegotiation race
            }
          }
        }
      }
    },
    [user?.id],
  );

  // Start real-time active speaker & WebRTC quality monitoring when connected
  const startTelemetryLoops = useCallback(() => {
    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    durationTimerRef.current = setInterval(() => {
      setDurationSeconds((s) => s + 1);
    }, 1000);

    if (statsTimerRef.current) clearInterval(statsTimerRef.current);
    statsTimerRef.current = setInterval(async () => {
      const pcs = Array.from(pcsRef.current.values());
      if (pcs.length === 0) return;
      let worstRtt = 0;
      let lostRatio = 0;

      for (const pc of pcs) {
        try {
          const stats = await pc.getStats();
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
              worstRtt = Math.max(worstRtt, report.currentRoundTripTime * 1000);
            }
            if (report.type === 'inbound-rtp' && typeof report.packetsLost === 'number' && typeof report.packetsReceived === 'number') {
              const total = report.packetsLost + report.packetsReceived;
              if (total > 20) {
                lostRatio = Math.max(lostRatio, report.packetsLost / total);
              }
            }
          });
        } catch {
          // ignore stats read errors
        }
      }

      const level: NetworkQualityLevel =
        worstRtt === 0
          ? 'good'
          : worstRtt < 120 && lostRatio < 0.02
            ? 'excellent'
            : worstRtt < 260 && lostRatio < 0.05
              ? 'good'
              : worstRtt < 450 && lostRatio < 0.1
                ? 'fair'
                : 'poor';

      setNetworkQuality(level);

      // Adaptive video bitrate based on live network quality
      const targetBitrate = level === 'excellent' ? 1_400_000 : level === 'good' ? 850_000 : level === 'fair' ? 420_000 : 200_000;
      for (const pc of pcs) {
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          try {
            const params = videoSender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = targetBitrate;
            params.encodings[0].scaleResolutionDownBy = level === 'poor' ? 2.0 : level === 'fair' ? 1.5 : 1.0;
            await videoSender.setParameters(params);
          } catch {
            // some browsers don't allow runtime bitrate mutation
          }
        }
      }
    }, 3000);
  }, []);

  // Active speaker monitoring for remote streams
  useEffect(() => {
    if (speakerTimerRef.current) {
      clearInterval(speakerTimerRef.current);
      speakerTimerRef.current = null;
    }
    if (remotePeers.length === 0 || typeof AudioContext === 'undefined') {
      setActiveSpeakerId(null);
      return;
    }
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      const analysers: Array<{ userId: string; analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }> = [];
      for (const rp of remotePeers) {
        if (rp.stream.getAudioTracks().length === 0) continue;
        try {
          const src = ctx.createMediaStreamSource(rp.stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          analysers.push({ userId: rp.userId, analyser, data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)) });
        } catch {
          // stream audio source not attachable
        }
      }
      if (analysers.length === 0) return;

      speakerTimerRef.current = setInterval(() => {
        let bestId: string | null = null;
        let bestLevel = 18;
        for (const item of analysers) {
          item.analyser.getByteFrequencyData(item.data);
          let sum = 0;
          for (let i = 0; i < item.data.length; i++) sum += item.data[i];
          const avg = sum / item.data.length;
          if (avg > bestLevel) {
            bestLevel = avg;
            bestId = item.userId;
          }
        }
        setActiveSpeakerId(bestId);
      }, 350);
    } catch {
      // ignore AudioContext restriction
    }
    return () => {
      if (speakerTimerRef.current) {
        clearInterval(speakerTimerRef.current);
        speakerTimerRef.current = null;
      }
    };
  }, [remotePeers]);

  // Create or retrieve RTCPeerConnection for a specific remote peer in the call mesh
  const getOrCreatePeerConnection = useCallback(
    (peerUserId: string, channel: ReturnType<typeof supabase.channel>, myUserId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerUserId);
      if (existing && existing.connectionState !== 'closed') return existing;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcsRef.current.set(peerUserId, pc);

      const stream = activeSendStreamRef.current ?? rawCameraStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void channel.send({
            type: 'broadcast',
            event: 'rtc-ice',
            payload: { from: myUserId, to: peerUserId, candidate: ev.candidate.toJSON() },
          });
        }
      };

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams[0] ?? new MediaStream([ev.track]);
        setRemotePeers((prev) => {
          const prof = participantsRef.current.find((p) => p.user_id === peerUserId)?.profile;
          const idx = prev.findIndex((p) => p.userId === peerUserId);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], stream: remoteStream, profile: prof ?? copy[idx].profile };
            return copy;
          }
          return [...prev, { userId: peerUserId, stream: remoteStream, profile: prof }];
        });
      };

      pc.oniceconnectionstatechange = async () => {
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          if (ringTimeoutRef.current) {
            clearTimeout(ringTimeoutRef.current);
            ringTimeoutRef.current = null;
          }
          if (callStateRef.current !== 'connected') {
            setCallState('connected');
            setStatusNote(null);
            startTelemetryLoops();
            const call = activeCallRef.current;
            if (call) {
              void startAndroidCallService(
                call.title || 'ZUNIVO Call',
                call.id.slice(0, 8),
                call.call_type.includes('video'),
              );
            }
          }
        } else if (st === 'disconnected') {
          setCallState('reconnecting');
          setStatusNote('Network hiccup detected — attempting automatic ICE restart...');
          try {
            pc.restartIce();
            if (myUserId > peerUserId && pc.signalingState === 'stable') {
              const offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              void channel.send({
                type: 'broadcast',
                event: 'rtc-offer',
                payload: { from: myUserId, to: peerUserId, sdp: offer },
              });
            }
          } catch {
            // wait for recovery
          }
        } else if (st === 'failed') {
          setCallState('reconnecting');
          setStatusNote('Connection interrupted — trying automatic ICE restart (TURN fallback if configured)...');
          try {
            pc.restartIce();
            if (myUserId > peerUserId) {
              const offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              void channel.send({
                type: 'broadcast',
                event: 'rtc-offer',
                payload: { from: myUserId, to: peerUserId, sdp: offer },
              });
            }
          } catch {
            // ignore
          }
        }
      };

      return pc;
    },
    [startTelemetryLoops],
  );

  // Automatic reconnection on Wi-Fi <-> Mobile Data network switch
  useEffect(() => {
    const handleOnline = async () => {
      const ch = rtcChannelRef.current;
      if (!ch || !user?.id || pcsRef.current.size === 0) return;
      setStatusNote('Network restored — reconnecting media...');
      for (const [peerId, pc] of pcsRef.current.entries()) {
        try {
          pc.restartIce();
          if (user.id > peerId && pc.signalingState === 'stable') {
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            void ch.send({
              type: 'broadcast',
              event: 'rtc-offer',
              payload: { from: user.id, to: peerId, sdp: offer },
            });
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user?.id]);

  // Connect local media + internal Supabase Realtime WebRTC mesh for a call
  const joinInternalCallMedia = useCallback(
    async (call: CallRecord, isInitiator: boolean) => {
      if (!user?.id) return;
      const wantVideo = call.call_type.includes('video');

      await fetchIceServers();

      // Acquire camera/microphone with graceful fallback to audio-only if camera hardware missing
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: wantVideo ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false,
        });
      } catch {
        if (wantVideo) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            setCamEnabled(false);
            setStatusNote('Camera unavailable — continuing with voice audio.');
          } catch {
            setCallError('Microphone/camera permission denied or unavailable on this device.');
          }
        } else {
          setCallError('Microphone permission denied or unavailable on this device.');
        }
      }

      if (stream) {
        rawCameraStreamRef.current = stream;
        activeSendStreamRef.current = stream;
        setLocalStream(stream);
        setMicEnabled(true);
        setCamEnabled(stream.getVideoTracks().length > 0);
        void refreshAudioOutputs();
      }

      await refreshCallSession(call.id);

      // Watch DB call & participant changes in real time (accept, decline, busy, ended, group invites)
      const dbCh = supabase
        .channel(`call-db:${call.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'calls', filter: `id=eq.${call.id}` },
          (payload) => {
            const updated = payload.new as CallRecord;
            setActiveCall(updated);
            if (updated.status === 'declined') {
              setStatusNote('Call declined.');
              setCallState('rejected');
              cleanupCallResources(true);
              setTimeout(() => cleanupCallResources(false), 2600);
            } else if (updated.status === 'busy') {
              setStatusNote('Contact is busy on another call.');
              setCallState('busy');
              cleanupCallResources(true);
              setTimeout(() => cleanupCallResources(false), 2800);
            } else if (updated.status === 'missed') {
              setStatusNote('No answer.');
              setCallState('missed');
              cleanupCallResources(true);
              setTimeout(() => cleanupCallResources(false), 2600);
            } else if (updated.status === 'ended') {
              setStatusNote('Call ended.');
              setCallState('ended');
              cleanupCallResources(true);
              setTimeout(() => cleanupCallResources(false), 2000);
            } else if (updated.status === 'active' && callStateRef.current === 'ringing_out') {
              setCallState('connecting');
              setStatusNote('Connecting media...');
            }
          },
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'call_participants', filter: `call_id=eq.${call.id}` },
          () => {
            void refreshCallSession(call.id);
          },
        )
        .subscribe();
      dbWatchChannelRef.current = dbCh;

      // Internal hidden WebRTC signaling channel keyed purely by call UUID (never shown to users)
      const rtcCh = supabase.channel(`zunivo-rtc:${call.id}`, { config: { broadcast: { self: false } } });
      rtcChannelRef.current = rtcCh;

      rtcCh
        .on('broadcast', { event: 'peer-ready' }, async ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || peerId === user.id) return;
          void refreshCallSession(call.id);
          const pc = getOrCreatePeerConnection(peerId, rtcCh, user.id);

          // Deterministic offerer selection prevents glare in both 1:1 and multi-peer group calls
          if (user.id > peerId) {
            if (pc.signalingState === 'stable') {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              void rtcCh.send({
                type: 'broadcast',
                event: 'rtc-offer',
                payload: { from: user.id, to: peerId, sdp: offer },
              });
            }
          } else {
            // Announce presence back so higher-ID peer initiates offer if it missed our join
            void rtcCh.send({
              type: 'broadcast',
              event: 'peer-ack',
              payload: { from: user.id, to: peerId },
            });
          }
        })
        .on('broadcast', { event: 'peer-ack' }, async ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || payload?.to !== user.id) return;
          const pc = getOrCreatePeerConnection(peerId, rtcCh, user.id);
          if (user.id > peerId && pc.signalingState === 'stable') {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            void rtcCh.send({
              type: 'broadcast',
              event: 'rtc-offer',
              payload: { from: user.id, to: peerId, sdp: offer },
            });
          }
        })
        .on('broadcast', { event: 'rtc-offer' }, async ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || payload?.to !== user.id || !payload?.sdp) return;
          const pc = getOrCreatePeerConnection(peerId, rtcCh, user.id);
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
            const queued = pendingIceRef.current.get(peerId) ?? [];
            for (const cand of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            pendingIceRef.current.delete(peerId);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            void rtcCh.send({
              type: 'broadcast',
              event: 'rtc-answer',
              payload: { from: user.id, to: peerId, sdp: answer },
            });
          } catch {
            // ignore out-of-order offer
          }
        })
        .on('broadcast', { event: 'rtc-answer' }, async ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || payload?.to !== user.id || !payload?.sdp) return;
          const pc = pcsRef.current.get(peerId);
          if (!pc || pc.signalingState !== 'have-local-offer') return;
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
            const queued = pendingIceRef.current.get(peerId) ?? [];
            for (const cand of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            pendingIceRef.current.delete(peerId);
          } catch {
            // ignore
          }
        })
        .on('broadcast', { event: 'rtc-ice' }, async ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || payload?.to !== user.id || !payload?.candidate) return;
          const pc = pcsRef.current.get(peerId);
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
          } else {
            const arr = pendingIceRef.current.get(peerId) ?? [];
            arr.push(payload.candidate);
            pendingIceRef.current.set(peerId, arr);
          }
        })
        .on('broadcast', { event: 'peer-media-state' }, ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId || peerId === user.id) return;
          setRemotePeers((prev) =>
            prev.map((p) =>
              p.userId === peerId
                ? {
                    ...p,
                    isMuted: typeof payload.isMuted === 'boolean' ? payload.isMuted : p.isMuted,
                    isCameraOff: typeof payload.isCameraOff === 'boolean' ? payload.isCameraOff : p.isCameraOff,
                    isScreenSharing:
                      typeof payload.isScreenSharing === 'boolean' ? payload.isScreenSharing : p.isScreenSharing,
                    isScreenSharePaused:
                      typeof payload.isScreenSharePaused === 'boolean'
                        ? payload.isScreenSharePaused
                        : p.isScreenSharePaused,
                  }
                : p,
            ),
          );
        })
        .on('broadcast', { event: 'peer-left' }, ({ payload }) => {
          const peerId = String(payload?.from ?? '');
          if (!peerId) return;
          const pc = pcsRef.current.get(peerId);
          pc?.close();
          pcsRef.current.delete(peerId);
          setRemotePeers((prev) => prev.filter((p) => p.userId !== peerId));
          void refreshCallSession(call.id);
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await rtcCh.send({ type: 'broadcast', event: 'peer-ready', payload: { from: user.id } });
          }
        });

      // 45-second unanswered ring timeout for initiator
      if (isInitiator) {
        if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = setTimeout(async () => {
          if (callStateRef.current === 'ringing_out') {
            await supabase.rpc('respond_to_call', { p_call_id: call.id, p_action: 'missed' });
            void dispatchVerifiedNotification({ eventType: 'call_missed', callId: call.id });
            setStatusNote('No answer.');
            setCallState('missed');
            cleanupCallResources(true);
            setTimeout(() => cleanupCallResources(false), 2600);
          }
        }, 45_000);
      }
    },
    [user?.id, fetchIceServers, refreshAudioOutputs, refreshCallSession, getOrCreatePeerConnection, cleanupCallResources],
  );

  // Global Incoming Call Listener (Realtime notifications + call_participants invites)
  useEffect(() => {
    if (!user?.id) return;

    const triggerIncomingBanner = (banner: IncomingCallBanner) => {
      if (activeCallRef.current?.id === banner.callId) return;
      // If user is already busy on another live call, automatically mark incoming call busy
      if (activeCallRef.current && ['ringing_out', 'connecting', 'connected', 'reconnecting'].includes(callStateRef.current)) {
        void supabase.rpc('respond_to_call', { p_call_id: banner.callId, p_action: 'busy' });
        return;
      }

      const p = prefsRef.current;
      if (!p.push_enabled || !p.calls_enabled) return;
      if ((banner.isVideo && !p.video_calls_enabled) || (!banner.isVideo && !p.voice_calls_enabled)) return;

      setIncomingCall(banner);
      setCallState('ringing_in');
      if (p.sound_enabled) {
        playZunivoSound(
          banner.isVideo ? 'video_call' : 'call',
          true,
          banner.isVideo ? p.video_ringtone : p.voice_ringtone,
        );
      }
      if (p.vibration_enabled && typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([500, 250, 500, 250, 500]);
      }

      if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = setTimeout(() => {
        stopZunivoRingtone();
        setIncomingCall((cur) => (cur?.callId === banner.callId ? null : cur));
        if (callStateRef.current === 'ringing_in') setCallState('idle');
      }, 45_000);
    };

    const ch = supabase
      .channel(`global-incoming-calls:${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` },
        (payload) => {
          const n = payload.new as {
            id?: string;
            category?: string;
            title?: string;
            metadata?: Record<string, unknown>;
          };
          if (!n?.id || seenCallNotifIdsRef.current.has(n.id)) return;
          const meta = n.metadata ?? {};
          const eventType = String(meta.eventType ?? '');
          if (n.category !== 'call' && eventType !== 'call_incoming') return;
          if (eventType && eventType !== 'call_incoming') return;
          const callId = String(meta.callId ?? '');
          if (!callId) return;
          seenCallNotifIdsRef.current.add(n.id);

          triggerIncomingBanner({
            callId,
            callerId: String(meta.callerId ?? ''),
            callerName: String(meta.callerName ?? n.title ?? 'ZUNIVO Caller'),
            callerUsername: typeof meta.callerUsername === 'string' ? meta.callerUsername : undefined,
            callerAvatar: typeof meta.callerAvatar === 'string' ? meta.callerAvatar : null,
            isVideo: Boolean(meta.isVideo) || String(meta.callType ?? '').includes('video'),
            isGroup: Boolean(meta.isGroup) || String(meta.callType ?? '').includes('group'),
            callTitle: typeof meta.callTitle === 'string' ? meta.callTitle : undefined,
            notificationId: n.id,
          });
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'calls' },
        (payload) => {
          const upd = payload.new as CallRecord;
          setIncomingCall((cur) => {
            if (cur && cur.callId === upd.id && ['ended', 'missed', 'declined', 'busy'].includes(upd.status)) {
              stopZunivoRingtone();
              if (callStateRef.current === 'ringing_in') setCallState('idle');
              return null;
            }
            return cur;
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id]);

  // Direct 1:1 Voice or Video Call (WhatsApp-style — zero room codes!)
  const startDirectCall = useCallback(
    async (target: PublicProfile, mode: 'voice' | 'video'): Promise<{ ok: boolean; error?: string }> => {
      if (!user?.id) return { ok: false, error: 'Please sign in first.' };
      if (activeCallRef.current) return { ok: false, error: 'You are already on an active call.' };

      setCallError(null);
      setStatusNote(`Calling ${target.display_name}...`);

      const callType = mode === 'video' ? 'video_1to1' : 'voice_1to1';
      const { data, error } = await supabase.rpc('start_direct_call', {
        p_target_id: target.id,
        p_call_type: callType,
      });

      if (error || !data) {
        const msg = error?.message ?? 'Could not place call.';
        setCallError(msg);
        setStatusNote(null);
        return { ok: false, error: msg };
      }

      const record = data as CallRecord;
      setActiveCall(record);
      setParticipants([
        ...(profile
          ? [
              {
                user_id: user.id,
                role: 'host' as const,
                status: 'joined' as const,
                is_muted: false,
                is_camera_off: mode === 'voice',
                is_screen_sharing: false,
                network_quality: 'unknown' as const,
                joined_at: new Date().toISOString(),
                profile: {
                  id: profile.id,
                  zunivo_uid: profile.zunivo_uid,
                  username: profile.username,
                  display_name: profile.display_name,
                  bio: profile.bio,
                  avatar_url: profile.avatar_url,
                  is_verified: profile.is_verified,
                  is_online: true,
                },
              },
            ]
          : []),
        {
          user_id: target.id,
          role: 'participant' as const,
          status: record.status === 'busy' ? ('busy' as const) : ('invited' as const),
          is_muted: false,
          is_camera_off: false,
          is_screen_sharing: false,
          network_quality: 'unknown' as const,
          joined_at: null,
          profile: target,
        },
      ]);

      if (record.status === 'busy') {
        setCallState('busy');
        setStatusNote(`${target.display_name} is busy on another call.`);
        setTimeout(() => cleanupCallResources(false), 3000);
        return { ok: true };
      }

      setCallState('ringing_out');
      void dispatchVerifiedNotification({ eventType: 'call_incoming', callId: record.id });
      await joinInternalCallMedia(record, true);
      return { ok: true };
    },
    [user?.id, profile, cleanupCallResources, joinInternalCallMedia],
  );

  // Direct Multi-Person Group Voice or Video Call
  const startGroupCall = useCallback(
    async (
      targets: PublicProfile[],
      mode: 'voice' | 'video',
      title?: string,
      conversationId?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!user?.id) return { ok: false, error: 'Please sign in first.' };
      if (targets.length === 0) return { ok: false, error: 'Select at least one friend to call.' };
      if (activeCallRef.current) return { ok: false, error: 'You are already on an active call.' };

      setCallError(null);
      setStatusNote(`Ringing ${targets.length} ${targets.length === 1 ? 'contact' : 'contacts'}...`);

      const { data, error } = await supabase.rpc('start_group_call', {
        p_target_ids: targets.map((t) => t.id),
        p_call_type: mode === 'video' ? 'group_video' : 'group_voice',
        p_title: title ?? null,
        p_conversation_id: conversationId ?? null,
      });

      if (error || !data) {
        const msg = error?.message ?? 'Could not start group call.';
        setCallError(msg);
        setStatusNote(null);
        return { ok: false, error: msg };
      }

      const record = data as CallRecord;
      setActiveCall(record);
      setCallState('ringing_out');
      void dispatchVerifiedNotification({ eventType: 'call_incoming', callId: record.id });
      await joinInternalCallMedia(record, true);
      return { ok: true };
    },
    [user?.id, joinInternalCallMedia],
  );

  // Accept incoming call (from full-screen UI OR Android FCM deep link)
  const acceptIncomingCall = useCallback(
    async (overrideCallId?: string) => {
      const targetCallId = overrideCallId || incomingCall?.callId;
      if (!targetCallId || !user?.id) return;

      stopZunivoRingtone();
      const notifId = incomingCall?.notificationId;
      setIncomingCall(null);
      setCallState('connecting');
      setStatusNote('Connecting call...');

      await dismissAndroidCallNotification(targetCallId);
      if (notifId) {
        void supabase.from('notifications').update({ is_read: true }).eq('id', notifId);
      }

      const { error: respErr } = await supabase.rpc('respond_to_call', {
        p_call_id: targetCallId,
        p_action: 'accept',
      });
      if (respErr) {
        setCallError(respErr.message);
        setCallState('idle');
        return;
      }

      const session = await refreshCallSession(targetCallId);
      if (!session?.call) {
        setCallError('This call is no longer available.');
        setCallState('idle');
        return;
      }
      await joinInternalCallMedia(session.call, false);
    },
    [incomingCall, user?.id, refreshCallSession, joinInternalCallMedia],
  );

  // Decline incoming call
  const declineIncomingCall = useCallback(
    async (reason: 'decline' | 'busy' = 'decline') => {
      if (!incomingCall) return;
      stopZunivoRingtone();
      const { callId, notificationId } = incomingCall;
      setIncomingCall(null);
      if (callStateRef.current === 'ringing_in') setCallState('idle');
      await dismissAndroidCallNotification(callId);
      if (notificationId) {
        void supabase.from('notifications').update({ is_read: true }).eq('id', notificationId);
      }
      await supabase.rpc('respond_to_call', { p_call_id: callId, p_action: reason });
      void dispatchVerifiedNotification({ eventType: 'call_declined', callId });
    },
    [incomingCall],
  );

  // Add another friend into an active call (seamlessly expands to Group Call!)
  const inviteFriendToCall = useCallback(
    async (friend: PublicProfile): Promise<{ ok: boolean; error?: string }> => {
      const call = activeCallRef.current;
      if (!call) return { ok: false, error: 'No active call.' };
      const { error } = await supabase.rpc('invite_to_active_call', {
        p_call_id: call.id,
        p_target_id: friend.id,
      });
      if (error) return { ok: false, error: error.message };
      void dispatchVerifiedNotification({ eventType: 'call_incoming', callId: call.id });
      await refreshCallSession(call.id);
      setStatusNote(`Invited ${friend.display_name} to this call.`);
      setTimeout(() => setStatusNote(null), 3200);
      return { ok: true };
    },
    [refreshCallSession],
  );

  // End or Leave active call cleanly
  const endOrLeaveCall = useCallback(async () => {
    const call = activeCallRef.current;
    const wasUnanswered = callStateRef.current === 'ringing_out' && remotePeers.length === 0;
    const isGroup = call ? call.call_type.includes('group') : false;

    if (rtcChannelRef.current && user?.id) {
      await rtcChannelRef.current
        .send({ type: 'broadcast', event: 'peer-left', payload: { from: user.id } })
        .catch(() => {});
    }

    cleanupCallResources(false);

    if (call) {
      const action = wasUnanswered ? 'missed' : isGroup && call.host_id !== user?.id ? 'leave' : 'end';
      await supabase.rpc('respond_to_call', { p_call_id: call.id, p_action: action });
      if (wasUnanswered) {
        void dispatchVerifiedNotification({ eventType: 'call_missed', callId: call.id });
      } else if (action === 'end') {
        void dispatchVerifiedNotification({ eventType: 'call_ended', callId: call.id });
      }
    }
  }, [remotePeers.length, user?.id, cleanupCallResources]);

  const toggleMic = useCallback(() => {
    setMicEnabled((prev) => {
      const next = !prev;
      rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
      activeSendStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
      if (rtcChannelRef.current && user?.id) {
        void rtcChannelRef.current.send({
          type: 'broadcast',
          event: 'peer-media-state',
          payload: { from: user.id, isMuted: !next },
        });
      }
      return next;
    });
  }, [user?.id]);

  const toggleCam = useCallback(async () => {
    const currentStream = rawCameraStreamRef.current;
    const existingVid = currentStream?.getVideoTracks()[0];

    if (existingVid) {
      const next = !camEnabled;
      existingVid.enabled = next;
      activeSendStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
      setCamEnabled(next);
      if (rtcChannelRef.current && user?.id) {
        void rtcChannelRef.current.send({
          type: 'broadcast',
          event: 'peer-media-state',
          payload: { from: user.id, isCameraOff: !next },
        });
      }
      return;
    }

    // Upgrade voice call mid-call to add camera if user taps Camera On
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (!newTrack) return;
      if (currentStream) {
        currentStream.addTrack(newTrack);
        setLocalStream(new MediaStream(currentStream.getTracks()));
      } else {
        rawCameraStreamRef.current = camStream;
        activeSendStreamRef.current = camStream;
        setLocalStream(camStream);
      }
      await replaceOutgoingVideoTrack(newTrack);
      setCamEnabled(true);
    } catch {
      setCallError('Could not enable camera on this device.');
    }
  }, [camEnabled, facingMode, replaceOutgoingVideoTrack, user?.id]);

  const flipCamera = useCallback(async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const cur = rawCameraStreamRef.current;
      if (cur) {
        cur.getVideoTracks().forEach((t) => {
          t.stop();
          cur.removeTrack(t);
        });
        cur.addTrack(newVideoTrack);
        const rebuilt = new MediaStream(cur.getTracks());
        activeSendStreamRef.current = rebuilt;
        setLocalStream(rebuilt);
      }
      if (!screenSharing && videoEffect === 'none') {
        await replaceOutgoingVideoTrack(newVideoTrack);
      }
      setFacingMode(nextFacing);
      setCamEnabled(true);
    } catch {
      setStatusNote('Only one camera is available on this device.');
      setTimeout(() => setStatusNote(null), 2600);
    }
  }, [facingMode, screenSharing, videoEffect, replaceOutgoingVideoTrack]);

  const joinMeetingRoom = useCallback(
    async (callId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user?.id) return { ok: false, error: 'Please sign in first.' };
      if (activeCallRef.current) return { ok: false, error: 'Leave your current call before joining another meeting.' };
      setCallError(null);
      setCallState('connecting');
      setStatusNote('Joining meeting room...');

      const session = await refreshCallSession(callId);
      if (!session?.call) {
        setCallState('idle');
        setStatusNote(null);
        return { ok: false, error: 'Meeting room not found or no longer active.' };
      }

      if (session.call.is_locked && session.call.host_id !== user.id) {
        setCallState('idle');
        setStatusNote(null);
        return { ok: false, error: 'This meeting room is currently locked by the host.' };
      }

      // Ensure participant row exists or transitions to waiting/joined
      const existing = session.participants.find((p) => p.user_id === user.id);
      if (!existing) {
        const nextStatus =
          session.call.waiting_room_enabled && session.call.host_id !== user.id ? 'waiting' : 'joined';
        const { error: insErr } = await supabase.from('call_participants').insert({
          call_id: callId,
          user_id: user.id,
          role: 'participant',
          status: nextStatus,
          joined_at: nextStatus === 'joined' ? new Date().toISOString() : null,
        });
        if (insErr) {
          setCallState('idle');
          setStatusNote(null);
          return { ok: false, error: insErr.message };
        }
        if (nextStatus === 'waiting') {
          setActiveCall(session.call);
          setStatusNote('Waiting for the host to admit you...');
          await refreshCallSession(callId);
          return { ok: true };
        }
      }

      setActiveCall(session.call);
      await joinInternalCallMedia(session.call, session.call.host_id === user.id);
      return { ok: true };
    },
    [user?.id, refreshCallSession, joinInternalCallMedia],
  );

  const hostManageMeeting = useCallback(
    async (action: string, targetUserId?: string): Promise<{ ok: boolean; error?: string }> => {
      const call = activeCallRef.current;
      if (!call || !user?.id) return { ok: false, error: 'No active meeting.' };
      const { error } = await supabase.rpc('host_manage_meeting', {
        p_call_id: call.id,
        p_action: action,
        p_target_id: targetUserId ?? null,
      });
      if (error) {
        setCallError(error.message);
        return { ok: false, error: error.message };
      }
      if (action === 'end_for_everyone') {
        cleanupCallResources(false);
        return { ok: true };
      }
      if (action === 'mute_all' && rtcChannelRef.current) {
        void rtcChannelRef.current.send({
          type: 'broadcast',
          event: 'host-command',
          payload: { command: 'mute_all', from: user.id },
        });
      }
      setStatusNote(`Host action applied: ${action.replace(/_/g, ' ')}.`);
      setTimeout(() => setStatusNote(null), 2400);
      await refreshCallSession(call.id);
      return { ok: true };
    },
    [user?.id, cleanupCallResources, refreshCallSession],
  );

  const toggleRaiseHand = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call || !user?.id) return;
    const next = !handRaised;
    setHandRaised(next);
    await supabase
      .from('call_participants')
      .update({ is_hand_raised: next })
      .eq('call_id', call.id)
      .eq('user_id', user.id);
    setStatusNote(next ? 'You raised your hand.' : 'Hand lowered.');
    setTimeout(() => setStatusNote(null), 2000);
    await refreshCallSession(call.id);
  }, [handRaised, user?.id, refreshCallSession]);

  const broadcastScreenShareState = useCallback(
    (sharing: boolean, paused: boolean) => {
      if (rtcChannelRef.current && user?.id) {
        void rtcChannelRef.current.send({
          type: 'broadcast',
          event: 'peer-media-state',
          payload: { from: user.id, isScreenSharing: sharing, isScreenSharePaused: paused },
        });
      }
      if (activeCallRef.current && user?.id) {
        void supabase
          .from('call_participants')
          .update({ is_screen_sharing: sharing })
          .eq('call_id', activeCallRef.current.id)
          .eq('user_id', user.id);
      }
    },
    [user?.id],
  );

  const stopActiveScreenShare = useCallback(
    async (note = 'Screen sharing stopped.') => {
      screenShareStartingRef.current = false;
      nativeScreenCleanupRef.current.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore
        }
      });
      nativeScreenCleanupRef.current = [];
      nativeScreenBridgeRef.current?.stop();
      nativeScreenBridgeRef.current = null;

      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      await stopAndroidScreenCapture();

      setScreenSharing(false);
      setScreenSharePaused(false);
      broadcastScreenShareState(false, false);

      const camTrack = rawCameraStreamRef.current?.getVideoTracks()[0] ?? null;
      await replaceOutgoingVideoTrack(camTrack, rawCameraStreamRef.current);
      if (rawCameraStreamRef.current) {
        const restored = new MediaStream(rawCameraStreamRef.current.getTracks());
        activeSendStreamRef.current = restored;
        setLocalStream(restored);
      }
      setStatusNote(note);
      setTimeout(() => setStatusNote(null), 2400);
    },
    [broadcastScreenShareState, replaceOutgoingVideoTrack],
  );

  const togglePauseScreenShare = useCallback(async () => {
    if (!screenSharing) return;
    const nextPaused = !screenSharePaused;
    setScreenSharePaused(nextPaused);

    if (isNativeAndroid()) {
      if (nextPaused) {
        await pauseAndroidScreenCapture();
        nativeScreenBridgeRef.current?.renderPausedBanner('Paused by presenter — tap Resume to continue');
      } else {
        await resumeAndroidScreenCapture();
      }
    } else if (screenStreamRef.current) {
      screenStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = !nextPaused;
      });
    }

    broadcastScreenShareState(true, nextPaused);
    setStatusNote(nextPaused ? 'Screen sharing paused.' : 'Screen sharing resumed.');
    setTimeout(() => setStatusNote(null), 2200);
  }, [screenSharing, screenSharePaused, broadcastScreenShareState]);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      await stopActiveScreenShare('Screen sharing stopped.');
      return;
    }
    if (screenShareStartingRef.current) return;

    // 1. REAL NATIVE ANDROID PATH: MediaProjection -> VirtualDisplay -> ImageReader -> WebRTC MediaStreamTrack
    if (isNativeAndroid()) {
      screenShareStartingRef.current = true;
      try {
        const nativeRes = await requestAndroidScreenCapture();
        if (!nativeRes.granted) {
          setStatusNote(nativeRes.reason || 'Android screen capture permission was declined.');
          setTimeout(() => setStatusNote(null), 3500);
          return;
        }

        const bridge = createNativeScreenShareBridge(540, 960);
        nativeScreenBridgeRef.current = bridge;
        screenStreamRef.current = bridge.stream;

        const offFrame = await listenAndroidScreenFrames((frame) => {
          bridge.pushFrame(frame);
        });
        const offState = await listenAndroidScreenShareState((ev) => {
          if (ev.state === 'paused' || ev.state === 'paused_screen_locked' || ev.state === 'paused_visibility') {
            setScreenSharePaused(true);
            bridge.renderPausedBanner(ev.reason);
            broadcastScreenShareState(true, true);
            setStatusNote(ev.reason || 'Screen sharing paused.');
          } else if (ev.state === 'active') {
            setScreenSharePaused(false);
            broadcastScreenShareState(true, false);
          } else if (ev.state === 'revoked_by_os' || ev.state === 'stopped_from_notification' || ev.state === 'error') {
            void stopActiveScreenShare(ev.reason || 'Screen sharing ended.');
          }
        });
        nativeScreenCleanupRef.current = [offFrame, offState];

        const audioTracks = rawCameraStreamRef.current?.getAudioTracks() ?? [];
        const combinedStream = new MediaStream([...audioTracks, bridge.videoTrack]);
        activeSendStreamRef.current = combinedStream;
        setLocalStream(combinedStream);
        setScreenSharing(true);
        setScreenSharePaused(false);
        setAudioOnlyMode(false);

        await replaceOutgoingVideoTrack(bridge.videoTrack, combinedStream);
        broadcastScreenShareState(true, false);
        setStatusNote(
          nativeRes.singleAppPickerSupported
            ? 'Streaming your Android screen live to call participants.'
            : 'Streaming your Android display live to call participants.',
        );
        setTimeout(() => setStatusNote(null), 3200);
      } catch (err) {
        await stopActiveScreenShare(
          err instanceof Error ? `Screen share failed: ${err.message}` : 'Could not start Android screen stream.',
        );
      } finally {
        screenShareStartingRef.current = false;
      }
      return;
    }

    if (!screenShareSupported) {
      setStatusNote('Screen sharing requires Chrome/Edge/Firefox desktop or ZUNIVO Android.');
      setTimeout(() => setStatusNote(null), 3400);
      return;
    }

    // 2. DESKTOP / WEB BROWSER PATH: getDisplayMedia -> real WebRTC MediaStreamTrack
    screenShareStartingRef.current = true;
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 } },
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = displayStream;
      const audioTracks = rawCameraStreamRef.current?.getAudioTracks() ?? [];
      const combinedStream = new MediaStream([...audioTracks, screenTrack]);
      activeSendStreamRef.current = combinedStream;
      setLocalStream(combinedStream);
      setScreenSharing(true);
      setScreenSharePaused(false);
      setAudioOnlyMode(false);

      await replaceOutgoingVideoTrack(screenTrack, combinedStream);
      broadcastScreenShareState(true, false);

      screenTrack.onended = () => {
        void stopActiveScreenShare('Screen sharing stopped.');
      };
    } catch {
      // User dismissed screen-share permission prompt
    } finally {
      screenShareStartingRef.current = false;
    }
  }, [
    screenSharing,
    screenShareSupported,
    stopActiveScreenShare,
    replaceOutgoingVideoTrack,
    broadcastScreenShareState,
  ]);

  // Real-time Canvas2D video effect processor (Soft Background Vignette Blur + Studio Color Presets)
  const setVideoEffect = useCallback(
    async (mode: VideoEffectMode) => {
      stopEffectPipeline();
      setVideoEffectState(mode);

      const rawStream = rawCameraStreamRef.current;
      const rawVideoTrack = rawStream?.getVideoTracks()[0];
      if (!rawStream || !rawVideoTrack || mode === 'none') {
        if (rawVideoTrack && !screenSharing) {
          await replaceOutgoingVideoTrack(rawVideoTrack);
          setLocalStream(new MediaStream(rawStream?.getTracks() ?? []));
        }
        return;
      }

      if (typeof document === 'undefined') return;
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      if (!ctx || typeof canvas.captureStream !== 'function') {
        setStatusNote('Real-time video effects require Canvas captureStream support.');
        return;
      }

      const hiddenVid = document.createElement('video');
      hiddenVid.muted = true;
      hiddenVid.playsInline = true;
      hiddenVid.srcObject = new MediaStream([rawVideoTrack]);
      effectVideoElRef.current = hiddenVid;
      await hiddenVid.play().catch(() => {});

      const drawFrame = () => {
        if (!ctx || !effectVideoElRef.current) return;
        const w = canvas.width;
        const h = canvas.height;
        ctx.save();
        if (mode === 'blur') {
          ctx.filter = 'blur(12px) brightness(0.92)';
          ctx.drawImage(hiddenVid, 0, 0, w, h);
          ctx.filter = 'none';
          ctx.beginPath();
          ctx.ellipse(w / 2, h / 2, w * 0.34, h * 0.44, 0, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(hiddenVid, 0, 0, w, h);
        } else if (mode === 'studio_cobalt') {
          ctx.filter = 'contrast(1.08) saturate(1.12)';
          ctx.drawImage(hiddenVid, 0, 0, w, h);
          const grad = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w * 0.72);
          grad.addColorStop(0, 'rgba(59,130,246,0)');
          grad.addColorStop(1, 'rgba(15,23,42,0.52)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
        } else if (mode === 'studio_warm') {
          ctx.filter = 'sepia(0.18) saturate(1.18) brightness(1.04)';
          ctx.drawImage(hiddenVid, 0, 0, w, h);
        } else if (mode === 'studio_dark') {
          ctx.filter = 'contrast(1.16) brightness(0.92) saturate(0.85)';
          ctx.drawImage(hiddenVid, 0, 0, w, h);
        }
        ctx.restore();
        effectCanvasRafRef.current = requestAnimationFrame(drawFrame);
      };
      drawFrame();

      const processedStream = canvas.captureStream(24);
      effectStreamRef.current = processedStream;
      const processedTrack = processedStream.getVideoTracks()[0];
      if (processedTrack && !screenSharing) {
        await replaceOutgoingVideoTrack(processedTrack);
        const combined = new MediaStream([...rawStream.getAudioTracks(), processedTrack]);
        activeSendStreamRef.current = combined;
        setLocalStream(combined);
      }
    },
    [stopEffectPipeline, screenSharing, replaceOutgoingVideoTrack],
  );

  const toggleAudioOnly = useCallback(() => {
    setAudioOnlyMode((prev) => {
      const next = !prev;
      rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = !next && camEnabled;
      });
      return next;
    });
  }, [camEnabled]);

  const isVideoCall = Boolean(activeCall?.call_type.includes('video'));
  const isGroupCall = Boolean(activeCall?.call_type.includes('group') || participants.length > 2 || activeCall?.is_reusable_room);

  return (
    <CallContext.Provider
      value={{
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
        screenShareSupported,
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
        startDirectCall,
        startGroupCall,
        joinMeetingRoom,
        hostManageMeeting,
        toggleRaiseHand,
        acceptIncomingCall,
        declineIncomingCall,
        inviteFriendToCall,
        endOrLeaveCall,
        toggleMic,
        toggleCam,
        flipCamera,
        toggleScreenShare,
        togglePauseScreenShare,
        toggleAudioOnly,
        setSpeakerOn: setSpeakerOnState,
        selectAudioOutput: setSelectedAudioOutputId,
        setVideoEffect,
        setMinimized: setIsMinimized,
        clearError: () => setCallError(null),
      }}
    >
      {children}
    </CallContext.Provider>
  );
};

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used inside CallProvider');
  return ctx;
}
