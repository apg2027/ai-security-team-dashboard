'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import confetti from 'canvas-confetti';
import { getMomentum, setWeeklyGoal, trackAnalyticsEvent } from '@/lib/api';
import type { Momentum, MomentumAction, UserProfile } from '@/lib/types';

// The current, forward-looking milestone journey — this set is the badge
// row's "locked/unlocked" denominator (X / 6 Unlocked).
const MILESTONE_LABELS: Record<string, string> = {
  first_interview: '1st Interview',
  five_interviews: '5 Interviews',
  second_round: 'Reached 2nd Round',
  final_round: 'Reached Final Round',
  first_offer: '1st Offer',
  first_job: '1st Job Secured',
};

const MILESTONE_ICONS: Record<string, string> = {
  first_interview: '🗣️',
  five_interviews: '🎯',
  second_round: '🔁',
  final_round: '🏁',
  first_offer: '✉️',
  first_job: '💼',
};

// Achievement keys from a retired milestone scheme. No longer earnable, but
// real users already unlocked these — show them as permanent bonus badges
// instead of letting them silently disappear when the naming changed.
const LEGACY_MILESTONE_LABELS: Record<string, string> = {
  first_step: 'Profile Started',
  three_day_streak: 'Consistent Hunter',
  pipeline_builder: 'Pipeline Builder',
  closer: 'Finalist',
  signed: 'Offer Accepted',
};

const LEGACY_MILESTONE_ICONS: Record<string, string> = {
  first_step: '🚀',
  three_day_streak: '🔥',
  pipeline_builder: '🗂️',
  closer: '🤝',
  signed: '🖋️',
};

const GOAL_PRESETS = [3, 5, 7, 10];

const TONE_ACCENT: Record<string, string> = {
  strong: 'text-success',
  steady: 'text-primary',
  slowing: 'text-warning',
  stalled: 'text-text-secondary',
};

function fmtDelta(delta: number): { text: string; tone: string } {
  if (delta > 0) return { text: `▲ ${delta} vs last week`, tone: 'text-success' };
  if (delta < 0) return { text: `▼ ${Math.abs(delta)} vs last week`, tone: 'text-warning' };
  return { text: 'Same as last week', tone: 'text-text-tertiary' };
}

export function OperationsBriefing({
  profile,
  onScan,
}: {
  profile: UserProfile | null;
  onScan?: () => void;
}) {
  const profileId = profile?.id ?? '';
  const [momentum, setMomentum] = useState<Momentum | null>(null);
  const [loading, setLoading] = useState(true);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);

  const briefingTracked = useRef(false);
  const goalCompleteTracked = useRef(false);
  const prevMilestones = useRef<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getMomentum();
      setMomentum(data);
    } catch {
      setMomentum(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!profileId) return;
    void load();
  }, [profileId, load]);

  // Fire confetti only on real celebrations: a newly unlocked milestone.
  useEffect(() => {
    if (!momentum) return;
    const current = momentum.milestones.filter((m) => m in MILESTONE_LABELS);
    if (prevMilestones.current && current.length > prevMilestones.current.length) {
      confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
    }
    prevMilestones.current = current;
  }, [momentum]);

  const level = momentum?.health.score ?? 0;
  const streak = momentum?.weekly_goal.active_weeks ?? 0;

  useEffect(() => {
    if (!profileId || !momentum || briefingTracked.current) return;
    briefingTracked.current = true;
    void trackAnalyticsEvent({
      event_type: 'engagement.briefing_view',
      source: 'dashboard',
      metadata: { profile_id: profileId, health: level, streak, tone: momentum.verdict.tone },
    });
  }, [profileId, momentum, level, streak]);

  useEffect(() => {
    if (!profileId || !momentum || goalCompleteTracked.current) return;
    const { done, target } = momentum.weekly_goal;
    if (done < target) return;
    goalCompleteTracked.current = true;
    confetti({ particleCount: 80, spread: 60, origin: { y: 0.7 } });
    void trackAnalyticsEvent({
      event_type: 'engagement.weekly_goal_complete',
      source: 'dashboard',
      metadata: { profile_id: profileId, target, active_weeks: streak },
    });
  }, [profileId, momentum, streak]);

  const trackActionClick = useCallback(
    (action: string) => {
      if (!profileId) return;
      void trackAnalyticsEvent({
        event_type: 'engagement.next_best_action_click',
        source: 'dashboard',
        metadata: { profile_id: profileId, action },
      });
    },
    [profileId],
  );

  const handleAction = useCallback(
    (action: MomentumAction) => {
      trackActionClick(action.id);
      if (action.id === 'scan') onScan?.();
    },
    [trackActionClick, onScan],
  );

  const handleSetGoal = useCallback(
    async (target: number) => {
      setSavingGoal(true);
      try {
        await setWeeklyGoal(target);
        setMomentum((prev) =>
          prev ? { ...prev, weekly_goal: { ...prev.weekly_goal, target } } : prev,
        );
        goalCompleteTracked.current = false;
      } catch {
        // best-effort; leave prior goal in place
      } finally {
        setSavingGoal(false);
        setEditingGoal(false);
      }
    },
    [],
  );

  const milestoneCount = useMemo(
    () => (momentum?.milestones ?? []).filter((m) => m in MILESTONE_LABELS).length,
    [momentum],
  );

  const earnedLegacyMilestones = useMemo(
    () => (momentum?.milestones ?? []).filter((m) => m in LEGACY_MILESTONE_LABELS),
    [momentum],
  );

  if (!profile) return null;

  if (loading || !momentum) {
    return (
      <div className="border border-border/30 bg-surface/40 backdrop-blur-md rounded-2xl p-6 shadow-card h-full">
        <div className="animate-pulse space-y-4">
          <div className="h-6 w-2/3 rounded bg-surface-raised/40" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 rounded-xl bg-surface-raised/40" />
            ))}
          </div>
          <div className="h-2 w-full rounded-full bg-surface-raised/40" />
          <div className="h-20 rounded-xl bg-surface-raised/40" />
        </div>
      </div>
    );
  }

  const { verdict, health, stats, weekly_goal, actions } = momentum;
  const appliedDelta = fmtDelta(stats.applied.delta);
  const goalPct = weekly_goal.target > 0 ? Math.min(weekly_goal.done / weekly_goal.target, 1) : 0;

  const circumference = 2 * Math.PI * 16;
  const dashOffset = circumference * (1 - Math.min(Math.max(health.score, 0), 100) / 100);

  return (
    <div
      className="relative overflow-hidden border border-border/30 bg-surface/40 backdrop-blur-md rounded-2xl p-6 shadow-card h-full"
      aria-labelledby="momentum-title"
    >
      <div className="pointer-events-none absolute -right-4 -top-4 h-32 w-32 rounded-full bg-primary/5 blur-3xl" />

      <div className="relative z-10 space-y-6">
        {/* Header: verdict + health ring */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 id="momentum-title" className="text-xs font-black uppercase tracking-[0.2em] text-text-tertiary">
              Search Momentum
            </h2>
            <p className="mt-1 text-lg font-bold leading-snug text-text-primary text-balance">
              <span className={TONE_ACCENT[verdict.tone] ?? 'text-text-primary'}>{verdict.headline}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowBreakdown((v) => !v)}
            aria-expanded={showBreakdown}
            className="flex shrink-0 items-center gap-2.5 rounded-xl border border-border/40 bg-surface/60 px-3 py-2 text-left transition-all hover:border-primary/30"
          >
            <span className="relative grid h-11 w-11 place-items-center">
              <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true" className="-rotate-90">
                <circle cx="22" cy="22" r="16" fill="none" stroke="var(--surface-raised)" strokeWidth="5" />
                <circle
                  cx="22"
                  cy="22"
                  r="16"
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  className="transition-[stroke-dashoffset] duration-1000 ease-out"
                />
              </svg>
              <span className="absolute text-xs font-black tabular-nums text-text-primary">{health.score}</span>
            </span>
            <span className="leading-tight">
              <span className="block text-[0.6rem] font-black uppercase tracking-wider text-text-tertiary">
                Search Health
              </span>
              <span className="block text-sm font-bold text-text-primary">{health.word}</span>
            </span>
          </button>
        </div>

        {/* Health breakdown (expandable) */}
        {showBreakdown && (
          <div className="grid grid-cols-1 gap-2 rounded-xl border border-border/25 bg-surface/20 p-3 sm:grid-cols-2">
            {health.breakdown.map((c) => (
              <div key={c.key} className="flex items-start gap-2.5">
                <span className="mt-0.5 w-9 shrink-0 text-right text-xs font-black tabular-nums text-primary">
                  {c.score}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-text-primary">{c.label}</span>
                  <span className="block text-xs text-text-tertiary">{c.hint}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Momentum stats */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile
            label="Applied"
            value={stats.applied.n}
            detail={appliedDelta.text}
            detailTone={appliedDelta.tone}
          />
          <StatTile
            label="Responses"
            value={stats.responses.n}
            detail={stats.responses.rate > 0 ? `${stats.responses.rate}% reply rate` : 'No replies yet'}
            detailTone={stats.responses.n > 0 ? 'text-success' : 'text-text-tertiary'}
          />
          <StatTile
            label="Interviews"
            value={stats.interviews.n}
            detail={
              stats.interviews.next
                ? `${stats.interviews.next.when_label} · ${stats.interviews.next.company ?? 'Scheduled'}`
                : 'None scheduled'
            }
            detailTone={stats.interviews.next ? 'text-primary' : 'text-text-tertiary'}
          />
          <StatTile
            label="Need follow-up"
            value={stats.stale.n}
            detail={
              stats.stale.n > 0
                ? `oldest ${stats.stale.oldest_days ?? 0} days`
                : 'All current'
            }
            detailTone={stats.stale.n > 0 ? 'text-warning' : 'text-text-tertiary'}
          />
        </div>

        {/* Weekly goal */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-text-primary">
              <span>
                Weekly goal: {weekly_goal.done} of {weekly_goal.target} applications
              </span>
              {!editingGoal && (
                <button
                  type="button"
                  onClick={() => setEditingGoal(true)}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  Edit
                </button>
              )}
            </div>
            {streak > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary-muted px-2.5 py-0.5 text-xs font-bold text-primary">
                <span className="animate-pulse">🔥</span>
                {streak} active week{streak !== 1 ? 's' : ''}
              </span>
            )}
          </div>

          {editingGoal ? (
            <div className="flex flex-wrap items-center gap-2">
              {GOAL_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={savingGoal}
                  onClick={() => handleSetGoal(n)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-all disabled:opacity-50 ${
                    n === weekly_goal.target
                      ? 'border-primary/30 bg-primary-muted text-primary'
                      : 'border-border/55 bg-surface/50 text-text-secondary hover:border-primary/30'
                  }`}
                >
                  {n}/week
                </button>
              ))}
              <button
                type="button"
                onClick={() => setEditingGoal(false)}
                className="text-xs font-medium text-text-tertiary hover:text-text-secondary"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <div
                className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full border border-border/10 bg-surface-raised/20 p-px"
                role="progressbar"
                aria-valuenow={weekly_goal.done}
                aria-valuemin={0}
                aria-valuemax={weekly_goal.target}
                aria-label={`Weekly goal: ${weekly_goal.done} of ${weekly_goal.target}`}
              >
                {Array.from({ length: weekly_goal.target }).map((_, i) => (
                  <span
                    key={i}
                    className={`flex-1 rounded-full transition-all duration-500 ${
                      i < weekly_goal.done
                        ? 'bg-gradient-to-r from-primary to-primary-hover shadow-[0_0_12px_var(--accent-muted)]'
                        : 'bg-transparent'
                    }`}
                  />
                ))}
              </div>
              <p className="text-xs text-text-tertiary">
                {goalPct >= 1
                  ? 'Goal met — nicely paced. Weekends off, no daily pressure.'
                  : `${weekly_goal.target - weekly_goal.done} more this week keeps your streak alive.`}
              </p>
            </>
          )}
        </div>

        {/* Next best actions */}
        {actions.length > 0 && (
          <div className="space-y-3">
            <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-text-tertiary">
              <span className="h-1 w-4 rounded-full bg-primary" />
              Next Best Actions
            </h3>
            <div className="flex flex-col gap-2.5">
              {actions.map((action) => (
                <ActionRow key={action.id} action={action} onAct={handleAction} />
              ))}
            </div>
          </div>
        )}

        {/* Milestones */}
        <div className="rounded-xl border border-border/25 bg-surface/20 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-text-tertiary">
              <span className="h-1 w-1 rounded-full bg-warning" />
              Milestones
            </h3>
            <span className="text-xs font-bold uppercase text-text-tertiary">
              <span className="text-warning">{milestoneCount}</span> / {Object.keys(MILESTONE_LABELS).length} Unlocked
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {Object.keys(MILESTONE_LABELS).map((achievement) => {
              const isUnlocked = momentum.milestones.includes(achievement);
              const label = MILESTONE_LABELS[achievement] ?? achievement.replace(/_/g, ' ');
              return (
                <div
                  key={achievement}
                  className={`group relative flex h-10 w-10 items-center justify-center rounded-xl border text-lg shadow-sm transition-all ${
                    isUnlocked
                      ? 'border-warning/30 bg-warning/5 hover:scale-105 hover:bg-warning/10'
                      : 'border-border/40 bg-surface/10 opacity-40 grayscale hover:opacity-75'
                  }`}
                  aria-label={label}
                >
                  <span aria-hidden="true">{MILESTONE_ICONS[achievement] ?? '🏆'}</span>
                  {isUnlocked && (
                    <div className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border border-background bg-success shadow-sm" />
                  )}
                  <div className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-text-primary opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                    {label}
                  </div>
                </div>
              );
            })}
            {earnedLegacyMilestones.map((achievement) => {
              const label = LEGACY_MILESTONE_LABELS[achievement] ?? achievement.replace(/_/g, ' ');
              return (
                <div
                  key={achievement}
                  className="group relative flex h-10 w-10 items-center justify-center rounded-xl border border-warning/30 bg-warning/5 text-lg shadow-sm transition-all hover:scale-105 hover:bg-warning/10"
                  aria-label={label}
                >
                  <span aria-hidden="true">{LEGACY_MILESTONE_ICONS[achievement] ?? '🏆'}</span>
                  <div className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border border-background bg-success shadow-sm" />
                  <div className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-text-primary opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                    {label}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  detail,
  detailTone,
}: {
  label: string;
  value: number;
  detail: string;
  detailTone: string;
}) {
  return (
    <div className="rounded-xl border border-border/30 bg-surface/30 p-3">
      <p className="text-[0.6rem] font-black uppercase tracking-wider text-text-tertiary">{label}</p>
      <p className="text-2xl font-black leading-tight tabular-nums text-text-primary">{value}</p>
      <p className={`mt-0.5 truncate text-xs font-semibold ${detailTone}`}>{detail}</p>
    </div>
  );
}

function ActionRow({
  action,
  onAct,
}: {
  action: MomentumAction;
  onAct: (action: MomentumAction) => void;
}) {
  const stripe = action.kind === 'risk' ? 'border-l-warning' : 'border-l-primary';

  const button: ReactNode = action.href ? (
    <Link
      href={action.href}
      onClick={() => onAct(action)}
      className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
        action.kind === 'risk'
          ? 'border border-transparent bg-primary-muted text-primary hover:bg-primary hover:text-white'
          : 'border border-border/55 bg-surface/50 text-text-secondary hover:border-primary/30 hover:text-primary'
      }`}
    >
      {action.cta}
    </Link>
  ) : (
    <button
      type="button"
      onClick={() => onAct(action)}
      className="shrink-0 rounded-lg border border-transparent bg-primary-muted px-3 py-1.5 text-xs font-bold text-primary transition-all hover:bg-primary hover:text-white"
    >
      {action.cta}
    </button>
  );

  return (
    <div
      className={`flex items-center justify-between gap-4 rounded-xl border border-l-[3px] border-border/40 bg-surface/30 p-3 shadow-sm transition-all hover:bg-surface/40 ${stripe}`}
    >
      <div className="min-w-0">
        <p className="text-sm font-bold leading-tight text-text-primary">{action.title}</p>
        <p className="mt-0.5 text-xs text-text-tertiary">{action.reason}</p>
      </div>
      {button}
    </div>
  );
}
