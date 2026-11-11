'use client';

import { Card } from '@/components/ui/Card';

export type PushMode = 'high_signal' | 'digest_only' | 'off';

const OPTIONS: Array<{
  value: PushMode;
  title: string;
  description: string;
}> = [
  {
    value: 'high_signal',
    title: 'High-signal push',
    description: 'Only important job-match alerts and other rare, high-value nudges.',
  },
  {
    value: 'digest_only',
    title: 'Digest only',
    description: 'Silence push alerts and rely on the email digest to summarize activity.',
  },
  {
    value: 'off',
    title: 'In-app only',
    description: 'Turn off push delivery and keep everything inside the dashboard.',
  },
];

export function NotificationStrategyCard({
  value,
  onChange,
}: {
  value: PushMode;
  onChange: (value: PushMode) => void;
}) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Notification strategy</h2>
          <p className="text-sm text-text-secondary mt-1">
            Use a quiet default. Push should feel like a nudge, not a feed.
          </p>
        </div>
        <span className="rounded-full bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-primary">
          Recommended: High-signal
        </span>
      </div>

      <div className="mt-4 grid gap-3">
        {OPTIONS.map((option) => {
          const active = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              aria-pressed={active}
              className={`rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                active
                  ? 'border-primary/30 bg-primary/5'
                  : 'border-card-border bg-card hover:border-primary/30 hover:bg-card-hover'
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <p className="text-sm font-medium text-text-primary">{option.title}</p>
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    active ? 'bg-primary' : 'bg-card-border'
                  }`}
                  aria-hidden="true"
                />
              </div>
              <p className="mt-1 text-xs leading-5 text-text-secondary">{option.description}</p>
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-text-tertiary">
        High-signal is the best fit for most users. Digest-only reduces interruptions, while in-app only keeps all notifications inside the product.
      </p>
    </Card>
  );
}
