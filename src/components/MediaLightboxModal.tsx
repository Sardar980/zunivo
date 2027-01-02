import React, { useEffect } from 'react';
import { Download, Eye, Lock, Share2, ShieldAlert, X } from 'lucide-react';
import { shareViaNativeSheet } from '../lib/nativeBridge';

export interface ActiveLightboxMedia {
  kind: 'image' | 'video';
  src: string;
  filename: string;
  caption?: string;
  isViewOnce: boolean;
  isE2ee: boolean;
  revokeOnClose?: boolean;
}

interface MediaLightboxModalProps {
  media: ActiveLightboxMedia | null;
  onClose: () => void;
}

export const MediaLightboxModal: React.FC<MediaLightboxModalProps> = ({ media, onClose }) => {
  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media, onClose]);

  if (!media) return null;

  const handleClose = () => {
    if (media.revokeOnClose && media.src.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(media.src);
      } catch {
        // ignore
      }
    }
    onClose();
  };

  const handleDownload = () => {
    if (media.isViewOnce) return;
    const a = document.createElement('a');
    a.href = media.src;
    a.download = media.filename || 'zunivo-media';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleShare = async () => {
    if (media.isViewOnce) return;
    await shareViaNativeSheet({
      title: media.filename || 'ZUNIVO Media',
      text: media.caption || `Shared from ZUNIVO (${media.filename})`,
      url: media.src.startsWith('http') ? media.src : undefined,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={media.isViewOnce ? 'View Once Media Viewer' : 'Full-Screen Media Viewer'}
      onClick={handleClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(3, 5, 10, 0.96)',
        backdropFilter: 'blur(16px)',
        display: 'flex',
        flexDirection: 'column',
        padding: 'max(14px, env(safe-area-inset-top)) 14px max(14px, env(safe-area-inset-bottom))',
      }}
    >
      {/* Top Bar */}
      <div
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingBottom: 10 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {media.isViewOnce ? (
            <span className="z-pill warning" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Eye size={12} /> View Once — Closes Permanently
            </span>
          ) : (
            <span className="truncate" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: '#f8fafc' }}>
              {media.filename}
            </span>
          )}
          {media.isE2ee && (
            <span className="z-pill success" style={{ fontSize: 10 }}>
              <Lock size={10} /> E2EE
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {!media.isViewOnce && (
            <>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleDownload} aria-label="Save media">
                <Download size={14} /> Save
              </button>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleShare()} aria-label="Share media">
                <Share2 size={14} /> Share
              </button>
            </>
          )}
          <button type="button" className="z-btn-icon" onClick={handleClose} aria-label="Close media viewer" style={{ color: '#fff' }}>
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div
        style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 0, overflow: 'hidden' }}
        onClick={(e) => e.stopPropagation()}
      >
        {media.kind === 'image' ? (
          <img
            src={media.src}
            alt={media.caption || media.filename}
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              borderRadius: 10,
              userSelect: 'none',
            }}
            onContextMenu={(e) => media.isViewOnce && e.preventDefault()}
          />
        ) : (
          <video
            src={media.src}
            controls
            autoPlay
            playsInline
            controlsList={media.isViewOnce ? 'nodownload noremoteplayback' : undefined}
            style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 10 }}
          />
        )}
      </div>

      {/* Caption & Honest View Once Privacy Disclosure */}
      <div
        style={{ paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center', textAlign: 'center' }}
        onClick={(e) => e.stopPropagation()}
      >
        {media.caption && (
          <p style={{ color: '#e2e8f0', fontSize: 'var(--text-sm)', maxWidth: 640 }}>
            {media.caption}
          </p>
        )}
        {media.isViewOnce && (
          <div style={{ fontSize: 11, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 560 }}>
            <ShieldAlert size={12} />
            <span>
              Server-enforced View Once: once closed, this item cannot be re-opened. Note: web browsers and standard WebViews cannot block OS-level screenshots.
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
