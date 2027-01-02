import React from 'react';
import { useTheme } from '../contexts/ThemeContext';

interface BrandMarkProps {
  variant?: 'icon' | 'horizontal' | 'vertical';
  size?: number;
  showTagline?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  variant = 'horizontal',
  size = 36,
  showTagline = false,
}) => {
  const { resolved } = useTheme();
  const iconSrc = resolved === 'light' ? '/brand/zunivo-icon-light.jpg' : '/brand/zunivo-app-icon.jpg';

  const emblem = (
    <img
      src={iconSrc}
      alt="ZUNIVO Emblem"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        objectFit: 'cover',
        border: '1px solid var(--border-strong)',
        flexShrink: 0,
      }}
    />
  );

  if (variant === 'icon') return emblem;

  if (variant === 'vertical') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
        {emblem}
        <div>
          <div
            className="font-display"
            style={{
              fontSize: '1.35rem',
              fontWeight: 800,
              letterSpacing: '0.16em',
              color: 'var(--text-primary)',
            }}
          >
            ZUNIVO
          </div>
          {showTagline && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
              One World. Every Connection.
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      {emblem}
      <div className="brand-text-col" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <span
          className="font-display truncate"
          style={{
            fontSize: '1.02rem',
            fontWeight: 800,
            letterSpacing: '0.14em',
            lineHeight: 1.1,
            color: 'var(--text-primary)',
          }}
        >
          ZUNIVO
        </span>
        {showTagline && (
          <span className="truncate" style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
            One World. Every Connection.
          </span>
        )}
      </div>
    </div>
  );
};

/**
 * Refined geometric metallic signature emblem for Mobeen Digital Solutions
 */
const CreatorSignatureEmblem: React.FC = () => (
  <svg
    width="26"
    height="26"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    className="z-creator-emblem-svg"
  >
    <defs>
      <linearGradient id="mds-metal" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#e2e8f0" />
        <stop offset="48%" stopColor="#60a5fa" />
        <stop offset="100%" stopColor="#818cf8" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="28" height="28" rx="8" stroke="url(#mds-metal)" strokeWidth="1.6" fill="rgba(59,130,246,0.10)" />
    <path
      d="M9 21V11L16 17.5L23 11V21"
      stroke="url(#mds-metal)"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="16" cy="9" r="1.6" fill="#60a5fa" />
  </svg>
);

/**
 * Signature 3D Creator Branding Footer
 * Positioned at the absolute bottom of the scrolling dashboard and branded views.
 */
export const BrandFooter: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <footer className={`z-creator-3d-footer ${compact ? 'compact' : ''}`} aria-label="ZUNIVO Creator Attribution">
    <div className="z-creator-3d-divider" />

    <div className="z-creator-3d-inner">
      <div className="z-creator-3d-brand-row">
        <CreatorSignatureEmblem />
        <span className="z-creator-3d-version">ZUNIVO v4.1.0 • One World. Every Connection.</span>
      </div>

      <div className="z-creator-3d-title" data-text="DESIGNED & DEVELOPED BY SARDAR MOBEEN">
        DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN
      </div>

      {!compact && (
        <div className="z-creator-3d-subtitle">
          CRAFTING DIGITAL EXPERIENCES • CONNECTING THE WORLD
        </div>
      )}

      <div className="z-creator-3d-company">
        <span className="z-creator-3d-dot" />
        <span>MOBEEN DIGITAL SOLUTIONS</span>
        <span className="z-creator-3d-dot" />
      </div>
    </div>
  </footer>
);

export const SplashScreen: React.FC = () => (
  <div className="z-splash-screen" role="status" aria-label="Loading ZUNIVO">
    <div className="z-splash-emblem">
      <img
        src="/brand/zunivo-app-icon.jpg"
        alt="ZUNIVO"
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
      />
    </div>
    <div>
      <div className="font-display" style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '0.22em' }}>
        ZUNIVO
      </div>
      <div style={{ fontSize: '0.88rem', color: '#94a3b8', marginTop: 6 }}>
        One World. Every Connection.
      </div>
    </div>
    <div
      style={{
        position: 'absolute',
        bottom: 'calc(28px + var(--safe-bottom))',
        textAlign: 'center',
        paddingInline: 16,
      }}
    >
      <div style={{ fontSize: '0.7rem', letterSpacing: '0.14em', color: '#cbd5e1', fontWeight: 700 }}>
        DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN
      </div>
      <div style={{ fontSize: '0.62rem', letterSpacing: '0.12em', color: '#64748b', marginTop: 3 }}>
        MOBEEN DIGITAL SOLUTIONS
      </div>
    </div>
  </div>
);
