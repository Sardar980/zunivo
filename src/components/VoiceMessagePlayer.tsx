import React, { useEffect, useRef, useState } from 'react';
import { Eye, Lock, Pause, Play } from 'lucide-react';
import { formatMediaDuration } from '../lib/e2eeMedia';

const SPEEDS = [1, 1.5, 2] as const;

interface VoiceMessagePlayerProps {
  src: string | null;
  durationMs?: number | null;
  waveform?: number[] | null;
  isMine: boolean;
  isE2ee?: boolean;
  isViewOnce?: boolean;
  viewOnceOpenedAt?: string | null;
  loading?: boolean;
  onRequestPlayUrl?: () => Promise<string | null>;
  onViewOnceFinished?: () => void;
}

const DEFAULT_WAVEFORM = [
  0.28, 0.52, 0.74, 0.42, 0.88, 0.64, 0.35, 0.78, 0.95, 0.58,
  0.46, 0.82, 0.69, 0.38, 0.72, 0.91, 0.55, 0.44, 0.76, 0.61,
  0.34, 0.66, 0.84, 0.49, 0.36, 0.58, 0.42, 0.28,
];

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({
  src,
  durationMs,
  waveform,
  isMine,
  isE2ee,
  isViewOnce,
  viewOnceOpenedAt,
  loading,
  onRequestPlayUrl,
  onViewOnceFinished,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(src);
  const [playing, setPlaying] = useState(false);
  const [busyLoad, setBusyLoad] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [currentMs, setCurrentMs] = useState(0);
  const [totalMs, setTotalMs] = useState<number>(durationMs ?? 0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [localConsumed, setLocalConsumed] = useState(false);

  useEffect(() => {
    if (src) setResolvedSrc(src);
  }, [src]);

  useEffect(() => {
    if (durationMs && durationMs > 0) setTotalMs(durationMs);
  }, [durationMs]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  const bars = waveform && waveform.length >= 8 ? waveform.slice(0, 32) : DEFAULT_WAVEFORM;
  const speed = SPEEDS[speedIdx];
  const progress = totalMs > 0 ? Math.min(1, currentMs / totalMs) : 0;

  if (isViewOnce && (viewOnceOpenedAt || localConsumed) && !playing) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          borderRadius: 10,
          background: 'rgba(0,0,0,0.18)',
          fontSize: 'var(--text-xs)',
          fontStyle: 'italic',
          opacity: 0.78,
        }}
      >
        <Eye size={14} />
        <span>View Once voice message • Opened</span>
      </div>
    );
  }

  if (isViewOnce && isMine) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          borderRadius: 10,
          background: 'rgba(0,0,0,0.18)',
          fontSize: 'var(--text-xs)',
        }}
      >
        <span
          style={{
            width: 18,
            height: 18,
            borderRadius: '50%',
            border: '1.5px solid currentColor',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 10,
            fontWeight: 800,
          }}
        >
          1
        </span>
        <span>
          View Once voice message ({formatMediaDuration(totalMs)}) {viewOnceOpenedAt ? '• Opened' : '• Sealed'}
        </span>
      </div>
    );
  }

  const handleTogglePlay = async () => {
    setErrorText(null);
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }

    let playUrl = resolvedSrc;
    if (!playUrl && onRequestPlayUrl) {
      setBusyLoad(true);
      try {
        playUrl = await onRequestPlayUrl();
        if (playUrl) setResolvedSrc(playUrl);
        else {
          setErrorText(isViewOnce ? 'View Once voice note already opened or unavailable.' : 'Could not decrypt voice message.');
          setBusyLoad(false);
          return;
        }
      } catch (e) {
        setErrorText(e instanceof Error ? e.message : 'Unable to play voice message.');
        setBusyLoad(false);
        return;
      } finally {
        setBusyLoad(false);
      }
    }

    if (!playUrl) return;
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.ontimeupdate = () => {
        if (!audioRef.current) return;
        setCurrentMs(audioRef.current.currentTime * 1000);
        if (Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
          setTotalMs(audioRef.current.duration * 1000);
        }
      };
      audioRef.current.onended = () => {
        setPlaying(false);
        setCurrentMs(0);
        if (isViewOnce) {
          if (playUrl?.startsWith('blob:')) {
            try {
              URL.revokeObjectURL(playUrl);
            } catch {
              // ignore
            }
          }
          setResolvedSrc(null);
          setLocalConsumed(true);
          onViewOnceFinished?.();
        }
      };
    }

    if (audioRef.current.src !== playUrl) {
      audioRef.current.src = playUrl;
    }
    audioRef.current.playbackRate = speed;
    try {
      await audioRef.current.play();
      setPlaying(true);
    } catch {
      setErrorText('Audio playback blocked or unsupported format.');
    }
  };

  const handleCycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[nextIdx];
    }
  };

  const handleSeek = (ratio: number) => {
    if (!audioRef.current || !Number.isFinite(audioRef.current.duration) || audioRef.current.duration <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    audioRef.current.currentTime = clamped * audioRef.current.duration;
    setCurrentMs(audioRef.current.currentTime * 1000);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 215, maxWidth: 295 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          disabled={loading || busyLoad}
          aria-label={playing ? 'Pause voice message' : isViewOnce ? 'Play View Once voice message' : 'Play voice message'}
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            background: isMine ? 'rgba(255,255,255,0.2)' : 'rgba(59,130,246,0.22)',
            color: 'inherit',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            border: '1px solid rgba(255,255,255,0.18)',
          }}
        >
          {busyLoad || loading ? (
            <span style={{ fontSize: 10, fontWeight: 700 }}>…</span>
          ) : playing ? (
            <Pause size={15} />
          ) : (
            <Play size={15} style={{ marginLeft: 2 }} />
          )}
        </button>

        {/* Interactive Waveform Visualization */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            height: 28,
            cursor: resolvedSrc ? 'pointer' : 'default',
          }}
          onClick={(e) => {
            if (!resolvedSrc) return;
            const rect = e.currentTarget.getBoundingClientRect();
            handleSeek((e.clientX - rect.left) / Math.max(1, rect.width));
          }}
          aria-label="Voice message waveform"
        >
          {bars.map((amp, i) => {
            const filled = i / bars.length <= progress;
            return (
              <span
                key={i}
                style={{
                  flex: 1,
                  height: `${Math.round(Math.max(18, Math.min(100, amp * 100)))}%`,
                  borderRadius: 99,
                  background: filled
                    ? isMine
                      ? '#ffffff'
                      : 'var(--brand-cobalt-bright)'
                    : isMine
                      ? 'rgba(255,255,255,0.36)'
                      : 'rgba(148,163,184,0.42)',
                  transition: 'background 120ms ease',
                }}
              />
            );
          })}
        </div>

        {/* 1x / 1.5x / 2x Playback Speed Button */}
        <button
          type="button"
          onClick={handleCycleSpeed}
          aria-label={`Playback speed ${speed}x`}
          style={{
            padding: '2px 7px',
            borderRadius: 999,
            fontSize: 10.5,
            fontWeight: 800,
            background: 'rgba(0,0,0,0.22)',
            border: '1px solid rgba(255,255,255,0.16)',
            color: 'inherit',
            flexShrink: 0,
          }}
        >
          {speed}x
        </button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, opacity: 0.82 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {isViewOnce && <Eye size={11} />}
          {isE2ee && <Lock size={10} />}
          {playing ? formatMediaDuration(currentMs) : formatMediaDuration(totalMs)}
          {isViewOnce ? ' • View Once' : ''}
        </span>
        {playing && totalMs > 0 && <span>{formatMediaDuration(totalMs)}</span>}
      </div>

      {errorText && <div style={{ fontSize: 10.5, color: '#fecaca' }}>{errorText}</div>}
    </div>
  );
};
