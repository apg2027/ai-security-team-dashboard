'use client';

import { Card } from '@/components/ui/Card';
import type { UserProfile } from '@/lib/types';

const SIGNALS = [
  { key: 'skill_match', label: 'Skill Match', desc: 'Keywords in job vs your skills', weight: 30 },
  { key: 'recency', label: 'Recency', desc: 'How recently the job was posted', weight: 20 },
  { key: 'salary_fit', label: 'Salary Fit', desc: 'Overlap with your salary range', weight: 15 },
  { key: 'location_match', label: 'Location Match', desc: 'Remote/location alignment', weight: 15 },
  { key: 'company_rating', label: 'Company Rating', desc: 'Glassdoor rating normalised', weight: 10 },
  { key: 'seniority_match', label: 'Seniority Match', desc: 'Job level vs your experience', weight: 10 },
] as const;

export function ScoringSignalsCard({
  profile,
  savePreferences,
}: {
  profile: UserProfile | null;
  savePreferences: (partial: { disabled_signals: string[] }) => void;
}) {
  const disabledSignals =
    ((profile?.preferences as Record<string, unknown>)?.disabled_signals as string[]) ?? [];

  function toggle(key: string) {
    const next = disabledSignals.includes(key)
      ? disabledSignals.filter((s) => s !== key)
      : [...disabledSignals, key];
    savePreferences({ disabled_signals: next });
  }

  return (
    <Card padding="lg">
      <h2 className="text-lg font-semibold text-text-primary mb-1">Scoring Signals</h2>
      <p className="text-sm text-text-secondary mb-4">
        Toggle which signals contribute to a job&apos;s match score. Disabled signals redistribute their weight to the rest.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {SIGNALS.map((signal) => {
          const enabled = !disabledSignals.includes(signal.key);
          return (
            <button
              key={signal.key}
              type="button"
              onClick={() => toggle(signal.key)}
              className={`flex items-center gap-3 p-3 rounded-lg border transition-colors text-left ${
                enabled
                  ? 'bg-card border-primary/30 hover:border-primary/50'
                  : 'bg-background border-border-subtle hover:border-card-border opacity-60'
              }`}
            >
              <div className={`w-9 h-5 rounded-full flex-shrink-0 relative transition-colors ${
                enabled ? 'bg-primary' : 'bg-card-hover'
              }`}>
                <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                  enabled ? 'left-[18px]' : 'left-0.5'
                }`} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary leading-tight">
                  {signal.label}
                  <span className="text-text-tertiary font-normal ml-1 text-xs">{signal.weight}%</span>
                </p>
                <p className="text-xs text-text-tertiary truncate">{signal.desc}</p>
              </div>
            </button>
          );
        })}
      </div>
      {disabledSignals.length > 0 && (
        <p className="text-xs text-text-tertiary mt-3">
          {disabledSignals.length} signal{disabledSignals.length !== 1 ? 's' : ''} disabled — weights redistributed to active signals. Re-score jobs after changing.
        </p>
      )}
    </Card>
  );
}
