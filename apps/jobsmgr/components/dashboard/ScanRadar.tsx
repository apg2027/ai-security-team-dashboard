'use client';

// Animated "scanning" radar shown while a job scan is running. Purely a visual
// affordance — it does NOT fabricate telemetry. It represents the sources the
// scan sweeps (LinkedIn, Indeed, Glassdoor, Adzuna, Jooble, RemoteOK and direct
// ATS boards) by locking the sweep beam onto each one in turn. Colour scheme is
// driven by the shared --accent token so it matches the rest of the dashboard
// radar language and adapts to light/dark automatically.

import { useEffect, useMemo, useState } from 'react';

type Platform = {
  id: string;
  label: string;
  detail?: string;
  radius: number; // 0..1 fraction of the radar face; angle is derived evenly.
};

// Order the beam locks onto each source. Evenly distributed around the dial;
// the varied radii keep contacts from reading as one rigid ring.
const PLATFORMS: Platform[] = [
  { id: 'linkedin', label: 'LinkedIn', radius: 0.66 },
  { id: 'indeed', label: 'Indeed', radius: 0.8 },
  { id: 'glassdoor', label: 'Glassdoor', radius: 0.54 },
  { id: 'adzuna', label: 'Adzuna', radius: 0.74 },
  { id: 'jooble', label: 'Jooble', radius: 0.6 },
  { id: 'remote_ok', label: 'RemoteOK', radius: 0.78 },
  { id: 'ats', label: 'ATS boards', detail: 'Greenhouse · Lever · Ashby · Workday', radius: 0.5 },
];

// How long the beam dwells on each source before advancing (ms).
const DWELL_MS = 1100;

function polar(angleDeg: number, radiusFrac: number) {
  // 0deg points up; convert to standard math coords on a 0..100 viewbox.
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const r = radiusFrac * 46; // 46 keeps blips inside the 50-radius face
  return {
    x: 50 + r * Math.cos(rad),
    y: 50 + r * Math.sin(rad),
  };
}

export function ScanRadar({
  active,
  stageLabel,
  className = '',
}: {
  active: boolean;
  stageLabel?: string;
  className?: string;
}) {
  // Precompute each platform's angle (evenly spaced) and face coordinates.
  const blips = useMemo(
    () =>
      PLATFORMS.map((p, i) => {
        const angle = (i / PLATFORMS.length) * 360;
        return { ...p, angle, ...polar(angle, p.radius) };
      }),
    [],
  );

  // Index of the platform the beam is currently locked onto. Advances on an
  // interval while the scan is live, cycling through every source repeatedly.
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!active) return;
    setActiveIdx(0);
    const id = setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % PLATFORMS.length);
    }, DWELL_MS);
    return () => clearInterval(id);
  }, [active]);

  const current = blips[activeIdx];

  return (
    <div className={`flex items-center gap-4 ${className}`}>
      <div className="relative h-24 w-24 shrink-0 text-primary" aria-hidden>
        <svg viewBox="0 0 100 100" className="h-full w-full">
          {/* Concentric range rings + crosshair */}
          <g stroke="currentColor" fill="none" className="opacity-25">
            <circle cx="50" cy="50" r="48" strokeWidth="1" />
            <circle cx="50" cy="50" r="32" strokeWidth="0.8" />
            <circle cx="50" cy="50" r="16" strokeWidth="0.8" />
            <line x1="50" y1="2" x2="50" y2="98" strokeWidth="0.6" />
            <line x1="2" y1="50" x2="98" y2="50" strokeWidth="0.6" />
          </g>

          {/* Platform contacts — the locked-on one flares bright, others dim. */}
          {blips.map((b, i) => {
            const isCurrent = active && i === activeIdx;
            return (
              <circle
                key={b.id}
                cx={b.x}
                cy={b.y}
                r={isCurrent ? 3.6 : 2.4}
                fill="currentColor"
                className={`transition-all duration-300 ${
                  isCurrent ? 'opacity-100' : active ? 'opacity-30' : 'opacity-25'
                }`}
              />
            );
          })}
        </svg>

        {/* Sweep beam — locks onto the active platform's angle, gliding between
            targets. A rotating conic wedge fading to the accent colour. */}
        {active && (
          <span
            className="pointer-events-none absolute inset-0 rounded-full transition-transform duration-700 ease-in-out motion-reduce:transition-none"
            style={{
              transform: `rotate(${current.angle}deg)`,
              background:
                'conic-gradient(from 0deg, transparent 0deg, transparent 300deg, color-mix(in srgb, var(--accent) 40%, transparent) 352deg, var(--accent) 360deg)',
              WebkitMaskImage: 'radial-gradient(circle, #000 0%, #000 96%, transparent 97%)',
              maskImage: 'radial-gradient(circle, #000 0%, #000 96%, transparent 97%)',
            }}
          />
        )}

        {/* Center emitter dot + expanding ping */}
        <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
        {active && (
          <span className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary/50 animate-radar-ring motion-reduce:animate-none" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-primary">Live scan</p>
          <span className="text-xs font-bold text-text-tertiary">{active ? 'Sweeping' : 'Idle'}</span>
        </div>

        {/* Now-scanning readout that cycles one platform at a time. */}
        <div role="status" aria-live="polite" className="min-h-[2.5rem]">
          <p className="text-[11px] font-medium uppercase tracking-wider text-text-tertiary">
            {stageLabel || 'Scanning source'}
          </p>
          <p key={current.id} className="animate-fade-in truncate text-base font-semibold leading-tight text-text-primary">
            {active ? current.label : 'Idle'}
            {active && current.detail && (
              <span className="ml-1.5 text-xs font-normal text-text-tertiary">{current.detail}</span>
            )}
          </p>
        </div>

        {/* Progress pips — one per source, filling as the beam passes each. */}
        <div className="flex items-center gap-1">
          {PLATFORMS.map((p, i) => (
            <span
              key={p.id}
              className={`h-1 flex-1 rounded-full transition-colors duration-300 ${
                active && i <= activeIdx ? 'bg-primary' : 'bg-border'
              }`}
              title={p.label}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
