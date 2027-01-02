import React, { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Send, Square, Trash2 } from 'lucide-react';
import { extractWaveformPeaksFromBlob, formatMediaDuration } from '../lib/e2eeMedia';

export interface RecordedVoiceDraft {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  waveform: number[];
  viewOnce: boolean;
}

interface VoiceRecorderBarProps {
  sending: boolean;
  onSendVoice: (draft: RecordedVoiceDraft) => Promise<void>;
  onError: (msg: string) => void;
  onClose: () => void;
}

export const VoiceRecorderBar: React.FC<VoiceRecorderBarProps> = ({
  sending,
  onSendVoice,
  onError,
  onClose,
}) => {
  const [state, setState] = useState<'recording' | 'paused' | 'preview'>('recording');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array.from({ length: 22 }, () => 0.18));
  const [viewOnce, setViewOnce] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [draftBlob, setDraftBlob] = useState<Blob | null>(null);
  const [draftMime, setDraftMime] = useState('audio/webm');
  const [draftWaveform, setDraftWaveform] = useState<number[]>([]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const startStampRef = useRef<number>(Date.now());
  const accumulatedMsRef = useRef<number>(0);

  const stopHardware = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  useEffect(() => {
    let cancelled = false;

    const begin = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        onError('Voice recording is not supported on this browser/device.');
        onClose();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // Pick best supported MIME type for Android WebView & desktop browsers
        const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(
          (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m),
        ) || 'audio/webm';
        setDraftMime(preferredMime);

        const mr = new MediaRecorder(stream, preferredMime ? { mimeType: preferredMime } : undefined);
        chunksRef.current = [];
        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };
        mr.onstop = async () => {
          stopHardware();
          const finalBlob = new Blob(chunksRef.current, { type: preferredMime });
          if (finalBlob.size === 0) {
            onError('Recording was empty. Please try again.');
            onClose();
            return;
          }
          const url = URL.createObjectURL(finalBlob);
          const peaks = await extractWaveformPeaksFromBlob(finalBlob, 28);
          setDraftBlob(finalBlob);
          setDraftWaveform(peaks);
          setPreviewUrl(url);
          setState('preview');
        };
        mediaRecorderRef.current = mr;

        // Live audio level meter via Web Audio API AnalyserNode
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            src.connect(analyser);
            audioCtxRef.current = ctx;
            analyserRef.current = analyser;
          }
        } catch {
          // Safe visual fallback if AudioContext is restricted
        }

        startStampRef.current = Date.now();
        accumulatedMsRef.current = 0;
        mr.start(120);
        setState('recording');

        const dataBuf = new Uint8Array(32);
        timerRef.current = window.setInterval(() => {
          if (mediaRecorderRef.current?.state === 'recording') {
            const cur = accumulatedMsRef.current + (Date.now() - startStampRef.current);
            setElapsedMs(cur);
            let level = 0.22 + Math.random() * 0.45;
            if (analyserRef.current) {
              analyserRef.current.getByteTimeDomainData(dataBuf);
              let sum = 0;
              for (let i = 0; i < dataBuf.length; i++) sum += Math.abs(dataBuf[i] - 128);
              level = Math.max(0.15, Math.min(1, (sum / dataBuf.length) / 36));
            }
            setLevels((prev) => [...prev.slice(1), Number(level.toFixed(2))]);
          }
        }, 120);
      } catch {
        onError('Microphone permission denied or unavailable. Please allow microphone access to record voice messages.');
        onClose();
      }
    };

    void begin();

    return () => {
      cancelled = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      stopHardware();
      if (previewAudioRef.current) previewAudioRef.current.pause();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handlePauseResume = () => {
    const mr = mediaRecorderRef.current;
    if (!mr) return;
    if (mr.state === 'recording' && typeof mr.pause === 'function') {
      accumulatedMsRef.current += Date.now() - startStampRef.current;
      mr.pause();
      setState('paused');
    } else if (mr.state === 'paused' && typeof mr.resume === 'function') {
      startStampRef.current = Date.now();
      mr.resume();
      setState('recording');
    }
  };

  const handleFinishToPreview = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      if (mr.state === 'recording') {
        accumulatedMsRef.current += Date.now() - startStampRef.current;
        setElapsedMs(accumulatedMsRef.current);
      }
      mr.stop();
    }
  };

  const handleTogglePreviewPlay = async () => {
    if (!previewUrl) return;
    if (!previewAudioRef.current) {
      previewAudioRef.current = new Audio(previewUrl);
      previewAudioRef.current.onended = () => setPreviewPlaying(false);
    }
    if (previewPlaying) {
      previewAudioRef.current.pause();
      setPreviewPlaying(false);
    } else {
      await previewAudioRef.current.play().catch(() => {});
      setPreviewPlaying(true);
    }
  };

  const handleDiscard = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    stopHardware();
    if (previewAudioRef.current) previewAudioRef.current.pause();
    onClose();
  };

  const handleSend = async () => {
    if (!draftBlob) return;
    if (previewAudioRef.current) previewAudioRef.current.pause();
    await onSendVoice({
      blob: draftBlob,
      mimeType: draftMime,
      durationMs: Math.max(500, elapsedMs),
      waveform: draftWaveform,
      viewOnce,
    });
  };

  return (
    <div
      style={{
        padding: '10px 12px',
        borderTop: '1px solid var(--border-subtle)',
        background: 'var(--bg-elevated)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="z-btn-icon"
          onClick={handleDiscard}
          disabled={sending}
          title="Delete voice recording"
          aria-label="Delete voice recording"
          style={{ color: 'var(--status-danger)' }}
        >
          <Trash2 size={17} />
        </button>

        {state !== 'preview' ? (
          <>
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: state === 'recording' ? 'var(--status-danger)' : 'var(--status-warning)',
                flexShrink: 0,
              }}
            />
            <span className="font-mono" style={{ fontSize: 'var(--text-xs)', fontWeight: 700, minWidth: 38 }}>
              {formatMediaDuration(elapsedMs)}
            </span>
            <div style={{ flex: 1, minWidth: 100, display: 'flex', alignItems: 'center', gap: 2, height: 26 }}>
              {levels.map((lv, idx) => (
                <span
                  key={idx}
                  style={{
                    flex: 1,
                    height: `${Math.round(Math.max(18, Math.min(100, lv * 100)))}%`,
                    borderRadius: 99,
                    background: state === 'recording' ? 'var(--status-danger)' : 'var(--text-muted)',
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={handlePauseResume}
              aria-label={state === 'recording' ? 'Pause recording' : 'Resume recording'}
            >
              {state === 'recording' ? <Pause size={13} /> : <Mic size={13} />}
              {state === 'recording' ? 'Pause' : 'Resume'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-primary z-btn-sm"
              onClick={handleFinishToPreview}
              aria-label="Stop and preview voice message"
            >
              <Square size={12} /> Preview
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => void handleTogglePreviewPlay()}
              aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
            >
              {previewPlaying ? <Pause size={13} /> : <Play size={13} />}
              {previewPlaying ? 'Pause' : 'Listen'}
            </button>
            <span className="font-mono" style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>
              {formatMediaDuration(elapsedMs)}
            </span>
            <div style={{ flex: 1, minWidth: 80, display: 'flex', alignItems: 'center', gap: 2, height: 22 }}>
              {(draftWaveform.length ? draftWaveform : levels).slice(0, 24).map((amp, i) => (
                <span
                  key={i}
                  style={{
                    flex: 1,
                    height: `${Math.round(Math.max(18, Math.min(100, amp * 100)))}%`,
                    borderRadius: 99,
                    background: 'var(--brand-cobalt-bright)',
                    opacity: 0.78,
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className={`z-btn z-btn-sm ${viewOnce ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => setViewOnce((v) => !v)}
              aria-pressed={viewOnce}
              title="Send as View Once voice message"
            >
              ① {viewOnce ? 'View Once ON' : 'View Once'}
            </button>
            <button
              type="button"
              className="z-btn z-btn-primary z-btn-sm"
              disabled={sending}
              onClick={() => void handleSend()}
              aria-label="Send encrypted voice message"
            >
              <Send size={13} /> {sending ? 'Encrypting…' : 'Send'}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
