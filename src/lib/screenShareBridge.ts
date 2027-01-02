/**
 * ZUNIVO v4.0.0 Native Android MediaProjection -> WebRTC MediaStreamTrack Bridge
 *
 * Receives real OS-captured MediaProjection JPEG frames from ZunivoScreenCaptureService
 * and renders them onto an offscreen HTMLCanvasElement backed by captureStream(0).
 * Every incoming native frame calls CanvasCaptureMediaStreamTrack.requestFrame(),
 * producing a genuine live WebRTC MediaStreamTrack that RTCPeerConnection encodes and
 * transmits over DTLS-SRTP to 1:1 and group call participants — even when ZUNIVO is
 * backgrounded while the user shares another Android app.
 */

export interface NativeScreenFramePayload {
  jpegBase64: string;
  width: number;
  height: number;
  ts: number;
}

export interface ScreenShareTrackBridge {
  stream: MediaStream;
  videoTrack: MediaStreamTrack;
  pushFrame: (frame: NativeScreenFramePayload) => void;
  renderPausedBanner: (reason?: string) => void;
  getFrameCount: () => number;
  stop: () => void;
}

interface CanvasCaptureTrack extends MediaStreamTrack {
  requestFrame?: () => void;
}

function drawStatusCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, title: string, subtitle: string) {
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, Math.max(40, w - 40), Math.max(40, h - 40));

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(16, Math.round(w * 0.036))}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(title, w / 2, h / 2 - 14);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 ${Math.max(12, Math.round(w * 0.024))}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(subtitle, w / 2, h / 2 + 18);
}

export function createNativeScreenShareBridge(initialWidth = 540, initialHeight = 960): ScreenShareTrackBridge {
  const canvas = document.createElement('canvas');
  canvas.width = initialWidth;
  canvas.height = initialHeight;
  const ctx = canvas.getContext('2d');

  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas captureStream is unavailable in this WebView runtime.');
  }

  // captureStream(0) emits frames strictly on explicit requestFrame() — works even when WebView throttles rAF in background
  const stream = canvas.captureStream(0);
  const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureTrack | undefined;
  if (!videoTrack) {
    throw new Error('Failed to acquire video track from screen-share canvas.');
  }

  drawStatusCanvas(ctx, canvas.width, canvas.height, 'ZUNIVO Screen Share', 'Connecting Android display stream...');
  videoTrack.requestFrame?.();

  let disposed = false;
  let decoding = false;
  let frameCount = 0;

  const pushFrame = (frame: NativeScreenFramePayload) => {
    if (disposed || decoding || !frame.jpegBase64) return;
    decoding = true;

    const img = new Image();
    img.onload = () => {
      decoding = false;
      if (disposed) return;
      const targetW = frame.width > 0 ? frame.width : img.naturalWidth || canvas.width;
      const targetH = frame.height > 0 ? frame.height : img.naturalHeight || canvas.height;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      frameCount += 1;
      videoTrack.requestFrame?.();
    };
    img.onerror = () => {
      decoding = false;
    };
    img.src = `data:image/jpeg;base64,${frame.jpegBase64}`;
  };

  const renderPausedBanner = (reason?: string) => {
    if (disposed) return;
    drawStatusCanvas(
      ctx,
      canvas.width,
      canvas.height,
      'Screen Sharing Paused',
      reason || 'Waiting for presenter to resume screen sharing...',
    );
    videoTrack.requestFrame?.();
  };

  const stop = () => {
    if (disposed) return;
    disposed = true;
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
  };

  return {
    stream,
    videoTrack,
    pushFrame,
    renderPausedBanner,
    getFrameCount: () => frameCount,
    stop,
  };
}
