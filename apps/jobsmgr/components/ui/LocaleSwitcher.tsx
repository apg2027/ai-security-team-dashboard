'use client';

import { createPortal } from 'react-dom';
import { useState, useRef, useEffect, useLayoutEffect, type CSSProperties } from 'react';
import { useLocale } from '@/lib/locale';

export function LocaleSwitcher() {
  const { locale, setLocale, supportedLocales } = useLocale();
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      if (wrapperRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  useLayoutEffect(() => {
    if (!open || !wrapperRef.current) {
      setMenuStyle(null);
      return;
    }

    const updatePosition = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      const menuEl = menuRef.current;
      if (!rect || !menuEl) return;

      const gap = 8;
      const viewportPadding = 12;
      const menuWidth = 160;
      const measuredHeight = menuEl.scrollHeight;
      const spaceAbove = Math.max(0, rect.top - viewportPadding - gap);
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - viewportPadding - gap);
      const openBelow = spaceBelow >= measuredHeight || spaceBelow >= spaceAbove;
      const visibleHeight = Math.min(measuredHeight, openBelow ? spaceBelow : spaceAbove);
      const left = Math.max(
        viewportPadding,
        Math.min(rect.right + gap, window.innerWidth - viewportPadding - menuWidth)
      );

      setMenuStyle({
        position: 'fixed',
        left,
        top: openBelow
          ? rect.bottom + gap
          : Math.max(viewportPadding, rect.top - gap - visibleHeight),
        width: menuWidth,
        maxHeight: visibleHeight,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Change language"
        className="w-8 h-8 flex items-center justify-center rounded-md text-text-tertiary hover:text-text-primary hover:bg-card-hover transition-colors"
      >
        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 2.5c0 0-3 3-3 7.5s3 7.5 3 7.5M10 2.5c0 0 3 3 3 7.5s-3 7.5-3 7.5M2.5 10h15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      {open && createPortal(
        <div
          ref={menuRef}
          className="bg-surface border border-border rounded-xl shadow-lg py-1 z-[70] overflow-y-auto"
          style={
            menuStyle ?? {
              position: 'fixed',
              left: -9999,
              top: -9999,
              width: 160,
              maxHeight: 0,
              visibility: 'hidden',
            }
          }
        >
          {supportedLocales.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => { setLocale(l.code); setOpen(false); }}
              className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                locale === l.code
                  ? 'text-primary bg-primary/10'
                  : 'text-text-secondary hover:text-text-primary hover:bg-card-hover'
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
