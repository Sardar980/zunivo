import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Film,
  Image as ImageIcon,
  Lock,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';

export interface StagedMediaItem {
  id: string;
  file: File;
  kind: 'image' | 'video' | 'document';
  previewUrl: string | null;
  caption: string;
  viewOnce: boolean;
  status: 'ready' | 'uploading' | 'sent' | 'failed' | 'cancelled';
  progress: number;
  error?: string;
}

interface MediaGalleryComposerModalProps {
  open: boolean;
  items: StagedMediaItem[];
  isE2eeConversation: boolean;
  sending: boolean;
  onAddMoreFiles: (files: FileList) => void;
  onUpdateItem: (id: string, patch: Partial<Pick<StagedMediaItem, 'caption' | 'viewOnce'>>) => void;
  onRemoveItem: (id: string) => void;
  onSendAll: () => void;
  onRetryFailed: (id: string) => void;
  onCancelUpload: () => void;
  onClose: () => void;
}

export const MediaGalleryComposerModal: React.FC<MediaGalleryComposerModalProps> = ({
  open,
  items,
  isE2eeConversation,
  sending,
  onAddMoreFiles,
  onUpdateItem,
  onRemoveItem,
  onSendAll,
  onRetryFailed,
  onCancelUpload,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(items[0]?.id ?? null);

  useEffect(() => {
    if (!items.some((i) => i.id === selectedId)) {
      setSelectedId(items[0]?.id ?? null);
    }
  }, [items, selectedId]);

  if (!open || items.length === 0) return null;

  const activeItem = items.find((i) => i.id === selectedId) ?? items[0];
  const canToggleViewOnce = activeItem.kind === 'image' || activeItem.kind === 'video';
  const remainingCount = items.filter((i) => i.status === 'ready' || i.status === 'failed' || i.status === 'cancelled').length;

  return (
    <div
      className="z-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Gallery Media Preview & Send"
      onClick={() => !sending && onClose()}
    >
      <div
        className="z-modal"
        style={{ maxWidth: 640, width: 'min(95vw, 640px)', display: 'flex', flexDirection: 'column', gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
              {activeItem.kind === 'video' ? <Film size={17} /> : <ImageIcon size={17} />}
              Send Media ({items.length})
            </h3>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} style={{ color: 'var(--status-success)' }} />
              {isE2eeConversation
                ? 'End-to-end encrypted on your device before private storage upload'
                : 'Private authorized storage upload'}
            </p>
          </div>
          <button type="button" className="z-btn-icon" disabled={sending} onClick={onClose} aria-label="Close media composer">
            <X size={16} />
          </button>
        </div>

        {/* Main Active Media Preview */}
        <div
          style={{
            position: 'relative',
            borderRadius: 14,
            background: '#05070d',
            border: '1px solid var(--border-subtle)',
            overflow: 'hidden',
            minHeight: 220,
            maxHeight: 340,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {activeItem.kind === 'image' && activeItem.previewUrl ? (
            <img
              src={activeItem.previewUrl}
              alt={activeItem.file.name}
              style={{ maxWidth: '100%', maxHeight: 336, objectFit: 'contain', display: 'block' }}
            />
          ) : activeItem.kind === 'video' && activeItem.previewUrl ? (
            <video
              src={activeItem.previewUrl}
              controls
              playsInline
              style={{ maxWidth: '100%', maxHeight: 336, width: '100%', objectFit: 'contain' }}
            />
          ) : (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 'var(--text-xs)' }}>
              <strong>{activeItem.file.name}</strong>
              <div>{(activeItem.file.size / 1024).toFixed(1)} KB</div>
            </div>
          )}

          {activeItem.viewOnce && canToggleViewOnce && (
            <div
              style={{
                position: 'absolute',
                top: 10,
                left: 10,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.84)',
                border: '1px solid rgba(56, 189, 248, 0.55)',
                color: '#7dd3fc',
                fontSize: 11,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Eye size={12} /> View Once Enabled
            </div>
          )}

          {activeItem.status === 'uploading' && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(4, 7, 15, 0.72)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: 16,
              }}
            >
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: '#fff' }}>
                Encrypting &amp; uploading… {activeItem.progress}%
              </div>
              <div style={{ width: '75%', height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                <div style={{ width: `${activeItem.progress}%`, height: '100%', background: 'var(--brand-cobalt-bright)', transition: 'width 180ms ease' }} />
              </div>
            </div>
          )}
        </div>

        {/* Multi-Selection Thumbnail Strip */}
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, alignItems: 'center' }}>
          {items.map((item) => {
            const active = item.id === activeItem.id;
            return (
              <div
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && setSelectedId(item.id)}
                style={{
                  position: 'relative',
                  width: 60,
                  height: 60,
                  borderRadius: 10,
                  overflow: 'hidden',
                  border: active ? '2px solid var(--brand-cobalt-bright)' : '1px solid var(--border-subtle)',
                  flexShrink: 0,
                  background: 'var(--bg-elevated)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {item.kind === 'image' && item.previewUrl ? (
                  <img src={item.previewUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : item.kind === 'video' ? (
                  <Film size={20} style={{ color: 'var(--brand-cobalt-bright)' }} />
                ) : (
                  <ImageIcon size={18} style={{ color: 'var(--text-muted)' }} />
                )}
                {item.status === 'sent' && (
                  <span style={{ position: 'absolute', inset: 0, background: 'rgba(16,185,129,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
                    <CheckCircle2 size={18} />
                  </span>
                )}
                {!sending && item.status !== 'sent' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveItem(item.id);
                    }}
                    aria-label={`Remove ${item.file.name}`}
                    style={{
                      position: 'absolute',
                      top: 2,
                      right: 2,
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      background: 'rgba(0,0,0,0.75)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Trash2 size={10} />
                  </button>
                )}
              </div>
            );
          })}

          {!sending && (
            <label
              style={{
                width: 60,
                height: 60,
                borderRadius: 10,
                border: '1px dashed var(--border-strong)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--text-secondary)',
                flexShrink: 0,
              }}
              title="Add more photos or videos"
            >
              <Plus size={18} />
              <input
                type="file"
                multiple
                hidden
                accept="image/*,video/*"
                onChange={(e) => {
                  if (e.target.files?.length) onAddMoreFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>

        {/* Error & Retry Banner for active item */}
        {activeItem.status === 'failed' && (
          <div className="z-alert danger" style={{ fontSize: 'var(--text-xs)' }}>
            <span style={{ flex: 1 }}>{activeItem.error || 'Upload failed.'}</span>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => onRetryFailed(activeItem.id)}>
              <RotateCcw size={12} /> Retry
            </button>
          </div>
        )}

        {/* Caption & View Once Controls */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            className="z-input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder={activeItem.viewOnce ? 'Caption (optional, disappears with View Once)...' : 'Add a caption...'}
            value={activeItem.caption}
            disabled={sending || activeItem.status === 'sent'}
            onChange={(e) => onUpdateItem(activeItem.id, { caption: e.target.value })}
          />
          {canToggleViewOnce && (
            <button
              type="button"
              className={`z-btn z-btn-sm ${activeItem.viewOnce ? 'z-btn-primary' : 'z-btn-secondary'}`}
              disabled={sending || activeItem.status === 'sent'}
              onClick={() => onUpdateItem(activeItem.id, { viewOnce: !activeItem.viewOnce })}
              title="Recipient can open this photo or video only once"
              aria-pressed={activeItem.viewOnce}
            >
              <span
                style={{
                  width: 16,
                  height: 16,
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
              View Once
            </button>
          )}
        </div>

        {/* Footer Actions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {activeItem.file.name} • {(activeItem.file.size / 1024).toFixed(0)} KB
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            {sending ? (
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={onCancelUpload}>
                <X size={14} /> Cancel Upload
              </button>
            ) : (
              <>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-primary z-btn-sm"
                  disabled={remainingCount === 0}
                  onClick={onSendAll}
                >
                  <Send size={14} /> Send {remainingCount > 1 ? `${remainingCount} Items` : 'Media'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
