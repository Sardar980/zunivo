import React from 'react';
import { AlertTriangle, Lock, RefreshCw, WifiOff, Inbox } from 'lucide-react';

export const UserAvatar: React.FC<{
  name: string;
  src?: string | null;
  size?: number;
  online?: boolean;
}> = ({ name, src, size = 38, online }) => {
  const initials = (name || 'Z')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      {src ? (
        <img
          src={src}
          alt={name}
          className="z-avatar"
          style={{ width: size, height: size }}
        />
      ) : (
        <div
          className="z-avatar"
          style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.36)) }}
          aria-hidden="true"
        >
          {initials}
        </div>
      )}
      {online && (
        <span
          title="Online"
          style={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: Math.max(9, Math.round(size * 0.25)),
            height: Math.max(9, Math.round(size * 0.25)),
            borderRadius: '999px',
            background: 'var(--status-success)',
            border: '2px solid var(--bg-surface)',
          }}
        />
      )}
    </div>
  );
};

export const LoadingBlock: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-busy="true">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div className="z-skeleton" style={{ width: 38, height: 38, borderRadius: '999px' }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="z-skeleton" style={{ height: 12, width: '40%' }} />
            <div className="z-skeleton" style={{ height: 10, width: '25%' }} />
          </div>
        </div>
        <div className="z-skeleton" style={{ height: 14, width: '90%' }} />
        <div className="z-skeleton" style={{ height: 14, width: '68%' }} />
      </div>
    ))}
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="z-card z-empty">
    <div style={{ color: 'var(--text-muted)' }}>{icon ?? <Inbox size={32} />}</div>
    <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, color: 'var(--text-primary)' }}>
      {title}
    </h3>
    <p style={{ fontSize: 'var(--text-sm)', maxWidth: 400 }}>{description}</p>
    {action && <div style={{ marginTop: 6 }}>{action}</div>}
  </div>
);

export const ErrorBanner: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="z-alert danger" role="alert">
    <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2, color: 'var(--status-danger)' }} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Something went wrong</div>
      <div className="break-words" style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{message}</div>
    </div>
    {onRetry && (
      <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={onRetry}>
        <RefreshCw size={14} /> Retry
      </button>
    )}
  </div>
);

export const OfflineBanner: React.FC = () => (
  <div className="z-alert warning" role="status" style={{ borderRadius: 0, borderLeft: 0, borderRight: 0 }}>
    <WifiOff size={16} style={{ flexShrink: 0, marginTop: 2, color: 'var(--status-warning)' }} />
    <span style={{ fontSize: 'var(--text-xs)' }}>
      You are currently offline. Cached screens remain viewable; sending messages and uploads will resume when your connection returns.
    </span>
  </div>
);

export const PermissionDeniedState: React.FC<{ title?: string; description: string }> = ({
  title = 'Access Restricted',
  description,
}) => (
  <div className="z-card z-empty">
    <Lock size={32} style={{ color: 'var(--status-warning)' }} />
    <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, color: 'var(--text-primary)' }}>
      {title}
    </h3>
    <p style={{ fontSize: 'var(--text-sm)', maxWidth: 440 }}>{description}</p>
  </div>
);
