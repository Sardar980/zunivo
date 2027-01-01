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

export const BrandFooter: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <footer className="z-brand-footer" aria-label="ZUNIVO Brand Attribution">
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
      <span className="font-display" style={{ fontWeight: 700, letterSpacing: '0.12em', color: 'var(--text-secondary)' }}>
        ZUNIVO v1.1.0
      </span>
      <span>•</span>
      <span>One World. Every Connection.</span>
    </div>
    {!compact && (
      <div style={{ letterSpacing: '0.08em', fontWeight: 600, fontSize: '0.68rem', color: 'var(--text-muted)' }}>
        DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS
      </div>
    )}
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
        fontSize: '0.68rem',
        letterSpacing: '0.12em',
        color: '#64748b',
        fontWeight: 600,
      }}
    >
      DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS
    </div>
  </div>
);
