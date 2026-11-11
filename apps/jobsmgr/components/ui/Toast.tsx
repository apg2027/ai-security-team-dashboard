'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

type ToastType = 'success' | 'error' | 'info' | 'golden';

interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  toast: (message: string, type?: ToastType) => void;
}

// ─── Context ──────────────────────────────────────────────────────────────────

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside <ToastProvider>');
  }
  return ctx;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DURATION_MS = 4000;
const MAX_TOASTS = 3;

// Accent colour per type — CSS custom properties so toasts follow the active theme
const TYPE_COLOR: Record<ToastType, string> = {
  success: 'var(--success)',
  error:   'var(--danger)',
  info:    'var(--accent)',
  golden:  'var(--warning)',
};

// SVG icon per type (inline, no external deps)
function TypeIcon({ type }: { type: ToastType }) {
  const color = TYPE_COLOR[type];

  if (type === 'success') {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="8" fill={color} fillOpacity="0.15" />
        <path d="M5.5 9l2.5 2.5 4.5-4.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === 'error') {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="8" fill={color} fillOpacity="0.15" />
        <path d="M6.5 6.5l5 5M11.5 6.5l-5 5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === 'golden') {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="8" fill={color} fillOpacity="0.15" />
        <path d="M9 4.5l1.2 2.7 2.9.2-2.2 1.8.7 2.9L9 11.5l-2.6 1.6.7-2.9-2.2-1.8 2.9-.2L9 4.5z" fill={color} />
      </svg>
    );
  }
  // info
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="8" fill={color} fillOpacity="0.15" />
      <path d="M9 8v5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9" cy="5.5" r="0.9" fill={color} />
    </svg>
  );
}

// ─── Keyframe injection (runs once, no Tailwind dependency) ───────────────────

const STYLE_ID = 'toast-keyframes';

function injectKeyframes() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes toast-slide-in {
      from { transform: translateX(110%); opacity: 0; }
      to   { transform: translateX(0);    opacity: 1; }
    }
    @keyframes toast-fade-out {
      from { opacity: 1; transform: translateX(0); }
      to   { opacity: 0; transform: translateX(110%); }
    }
  `;
  document.head.appendChild(style);
}

// ─── Single Toast ─────────────────────────────────────────────────────────────

interface SingleToastProps {
  item: ToastItem;
  onDismiss: (id: string) => void;
}

function SingleToast({ item, onDismiss }: SingleToastProps) {
  const [exiting, setExiting] = useState(false);
  const [progress, setProgress] = useState(100);
  const startRef = useRef(Date.now());
  const rafRef = useRef<number | null>(null);
  const autoRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Inject keyframes once
  useEffect(() => { injectKeyframes(); }, []);

  // Progress ticker
  useEffect(() => {
    startRef.current = Date.now();

    const tick = () => {
      const elapsed = Date.now() - startRef.current;
      const pct = Math.max(0, 100 - (elapsed / DURATION_MS) * 100);
      setProgress(pct);
      if (pct > 0) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Auto-dismiss
  useEffect(() => {
    autoRef.current = setTimeout(triggerExit, DURATION_MS);
    return () => {
      if (autoRef.current !== null) clearTimeout(autoRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerExit = useCallback(() => {
    if (exiting) return;
    setExiting(true);
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (autoRef.current !== null) clearTimeout(autoRef.current);
    setTimeout(() => onDismiss(item.id), 320);
  }, [exiting, item.id, onDismiss]);

  const accent = TYPE_COLOR[item.type];

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
      style={{
        width: 320,
        borderRadius: 10,
        overflow: 'hidden',
        backgroundColor: 'var(--surface-raised)',
        border: '1px solid var(--border)',
        boxShadow: '0 8px 32px rgba(0,0,0,0.25), 0 1px 4px rgba(0,0,0,0.15)',
        pointerEvents: 'all',
        animation: exiting
          ? 'toast-fade-out 0.32s cubic-bezier(0.4,0,1,1) forwards'
          : 'toast-slide-in 0.38s cubic-bezier(0.34,1.56,0.64,1) forwards',
      }}
    >
      {/* Body row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '12px 14px',
        }}
      >
        {/* Icon */}
        <span style={{ flexShrink: 0, marginTop: 1 }}>
          <TypeIcon type={item.type} />
        </span>

        {/* Message */}
        <p
          style={{
            flex: 1,
            margin: 0,
            fontSize: 13.5,
            lineHeight: '1.5',
            color: 'var(--text-primary)',
            wordBreak: 'break-word',
          }}
        >
          {item.message}
        </p>

        {/* Dismiss button */}
        <button
          type="button"
          onClick={triggerExit}
          aria-label="Dismiss notification"
          style={{
            flexShrink: 0,
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: '2px 3px',
            borderRadius: 4,
            lineHeight: 1,
            color: 'var(--text-tertiary)',
            fontSize: 17,
            transition: 'color 0.15s',
          }}
          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-primary)'; }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-tertiary)'; }}
          onFocus={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-primary)'; }}
          onBlur={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-tertiary)'; }}
        >
          ×
        </button>
      </div>

      {/* Progress bar track */}
      <div style={{ height: 3, backgroundColor: 'var(--border)' }}>
        <div
          aria-hidden="true"
          style={{
            height: '100%',
            width: `${progress}%`,
            backgroundColor: accent,
            transition: 'width 0.1s linear',
            borderRadius: '0 2px 2px 0',
          }}
        />
      </div>
    </div>
  );
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts(prev => {
      const next = [...prev, { id, message, type }];
      // Drop oldest entries beyond the cap
      return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
    });
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}

      {/* Fixed stack — pointer-events none so gaps don't block underlying UI */}
      <div
        aria-label="Notifications"
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          alignItems: 'flex-end',
          pointerEvents: 'none',
        }}
      >
        {toasts.map(item => (
          <SingleToast key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
