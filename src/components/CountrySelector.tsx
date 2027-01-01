import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';
import {
  COUNTRIES,
  findCountryByCode,
  POPULAR_COUNTRY_CODES,
  searchCountries,
  type CountryDialCode,
} from '../lib/countries';

interface CountrySelectorProps {
  value: string;
  onChange: (countryCode: string) => void;
  id?: string;
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}

export const CountrySelector: React.FC<CountrySelectorProps> = ({
  value,
  onChange,
  id,
  compact = false,
  disabled = false,
  ariaLabel = 'Select country and dialing code',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => findCountryByCode(value), [value]);
  const popular = useMemo(
    () => POPULAR_COUNTRY_CODES.map((code) => findCountryByCode(code)),
    [],
  );
  const filtered = useMemo(() => searchCountries(query), [query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      const t = setTimeout(() => searchRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const pick = (c: CountryDialCode) => {
    onChange(c.code);
    setOpen(false);
  };

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="z-input"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          width: compact ? 'auto' : '100%',
          minWidth: compact ? 104 : 0,
          cursor: disabled ? 'not-allowed' : 'pointer',
          textAlign: 'left',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, overflow: 'hidden' }}>
          <span aria-hidden="true" style={{ fontSize: 17, lineHeight: 1, flexShrink: 0 }}>
            {selected.flag}
          </span>
          {compact ? (
            <span className="font-mono" style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
              {selected.dial}
            </span>
          ) : (
            <span className="truncate" style={{ fontSize: 'var(--text-sm)' }}>
              {selected.name} <span className="font-mono" style={{ color: 'var(--text-muted)' }}>({selected.dial})</span>
            </span>
          )}
        </span>
        <ChevronDown size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
      </button>

      {open && (
        <div className="z-modal-backdrop" onClick={() => setOpen(false)} role="dialog" aria-modal="true" aria-label="Choose Country">
          <div
            className="z-modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 460,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              maxHeight: 'min(82dvh, 620px)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Globe size={17} style={{ color: 'var(--brand-cobalt-bright)' }} />
                <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
                  Select Country ({COUNTRIES.length})
                </h3>
              </div>
              <button type="button" className="z-btn-icon" onClick={() => setOpen(false)} aria-label="Close country selector">
                <X size={18} />
              </button>
            </div>

            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-muted)' }} />
              <input
                ref={searchRef}
                type="search"
                className="z-input"
                style={{ paddingLeft: 34 }}
                placeholder="Search country name, ISO code, or +dial code..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {!query.trim() && (
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Quick Select
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {popular.map((c) => {
                    const active = c.code === selected.code;
                    return (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => pick(c)}
                        className={`z-pill ${active ? 'info' : ''}`}
                        style={{ padding: '5px 10px', cursor: 'pointer' }}
                      >
                        <span aria-hidden="true">{c.flag}</span>
                        <span>{c.code}</span>
                        <span className="font-mono">{c.dial}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              style={{
                flex: 1,
                minHeight: 180,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                borderTop: '1px solid var(--border-subtle)',
                paddingTop: 8,
              }}
            >
              {filtered.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 24, fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  No country matches &ldquo;{query.trim()}&rdquo;.
                </div>
              ) : (
                filtered.map((c) => {
                  const active = c.code === selected.code;
                  return (
                    <button
                      key={`${c.code}-${c.dial}`}
                      type="button"
                      onClick={() => pick(c)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        width: '100%',
                        padding: '10px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: active ? 'rgba(59,130,246,0.14)' : 'transparent',
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <span aria-hidden="true" style={{ fontSize: 19, lineHeight: 1, flexShrink: 0 }}>
                          {c.flag}
                        </span>
                        <span className="truncate" style={{ fontSize: 'var(--text-sm)', fontWeight: active ? 700 : 500 }}>
                          {c.name}
                        </span>
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <span className="font-mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                          {c.dial}
                        </span>
                        {active && <Check size={14} style={{ color: 'var(--brand-cobalt-bright)' }} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
