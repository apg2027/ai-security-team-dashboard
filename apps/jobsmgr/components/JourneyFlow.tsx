'use client';

import { Card } from '@/components/ui/Card';

type JourneyStep = {
  title: string;
  body: string;
};

const STEPS: JourneyStep[] = [
  {
    title: 'Finish onboarding',
    body: 'Create your profile and target roles so JobsMgr knows what to watch.',
  },
  {
    title: 'Forward inbox signals',
    body: 'Turn on LinkedIn email notifications and forward them to your JobsMgr parse address.',
  },
  {
    title: 'Review the queue',
    body: 'JobsMgr turns matching emails into review items with a confidence score and source.',
  },
  {
    title: 'Approve or apply',
    body: 'Nothing changes until you approve and apply the suggestion.',
  },
];

function stepState(step: number, currentStep: number): 'done' | 'current' | 'todo' {
  if (step < currentStep) return 'done';
  if (step === currentStep) return 'current';
  return 'todo';
}

export function JourneyFlow({
  currentStep,
  compact = false,
  title = 'Inbox review journey',
  subtitle = 'A single path from forwarded email to a reviewed pipeline change.',
}: {
  currentStep: number;
  compact?: boolean;
  title?: string;
  subtitle?: string;
}) {
  return (
    <Card padding={compact ? 'md' : 'lg'} className="overflow-hidden border-border/70 bg-surface/85">
      <div className="relative">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,var(--accent-muted),transparent_28%),radial-gradient(circle_at_top_right,rgba(6,182,212,0.06),transparent_24%)]" />
        <div className="relative space-y-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">How it works</p>
            <h3 className="text-base font-semibold tracking-tight text-text-primary">{title}</h3>
            <p className="text-sm text-text-secondary">{subtitle}</p>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            {STEPS.map((step, index) => {
              const state = stepState(index + 1, currentStep);
              const isCurrent = state === 'current';

              return (
                <div
                  key={step.title}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={[
                    'relative rounded-2xl border p-4 transition-all duration-200',
                    state === 'done'
                      ? 'border-success/25 bg-success/5'
                      : isCurrent
                        ? 'border-primary/35 bg-primary/8 shadow-[0_8px_28px_var(--accent-muted)]'
                        : 'border-border/70 bg-background/60',
                  ].join(' ')}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={[
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                        state === 'done'
                          ? 'bg-success text-white'
                          : isCurrent
                            ? 'bg-primary text-primary-foreground'
                            : 'border border-border bg-surface text-text-secondary',
                      ].join(' ')}
                    >
                      {index + 1}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-text-primary">{step.title}</p>
                      <p className="mt-1 text-xs leading-5 text-text-secondary">{step.body}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 px-4 py-3 text-xs text-text-secondary">
            Forwarded inbox emails can create recommendations, but the pipeline only changes after you approve and apply one.
          </div>
        </div>
      </div>
    </Card>
  );
}
