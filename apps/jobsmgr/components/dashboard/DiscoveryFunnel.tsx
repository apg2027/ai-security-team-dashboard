'use client';

import { Card } from '@/components/ui/Card';
import { SectionHeading } from '@/components/ui/SectionHeading';
import type { AnalyticsSummary } from '@/lib/api';
import type { ScanLog } from '@/lib/types';

function sumEvaluatedJobs(scanHistory: ScanLog[]): number {
  return scanHistory.reduce((total, scan) => {
    const breakdown = Object.values(scan.source_breakdown ?? {});
    const fromBreakdown = breakdown.reduce((sum, entry) => sum + (entry.raw ?? 0), 0);
    return total + (fromBreakdown > 0 ? fromBreakdown : scan.jobs_found ?? 0);
  }, 0);
}

export function DiscoveryFunnel({
  summary,
  scanHistory,
}: {
  summary: AnalyticsSummary;
  scanHistory: ScanLog[];
}) {
  const jobsMatched = summary?.total_jobs ?? 0;
  const jobsEvaluated = sumEvaluatedJobs(scanHistory);
  const highSignal = summary?.strong_matches ?? 0;
  const shortlisted = summary?.total_applications ?? 0;
  const maxVal = Math.max(jobsEvaluated, jobsMatched, highSignal, shortlisted, 1);

  const funnelSteps = [
    {
      id: 'evaluated',
      label: 'Jobs Evaluated',
      value: jobsEvaluated,
      color: 'from-slate-500/80 to-slate-600/80 shadow-slate-500/10',
      width: '100%',
      desc: 'Listings processed from live scan history',
    },
    {
      id: 'matched',
      label: 'Jobs Matched',
      value: jobsMatched,
      color: 'from-blue-500 to-indigo-500 shadow-blue-500/10',
      width: `${Math.max(10, (jobsMatched / maxVal) * 100)}%`,
      desc: 'Listings that met your role and location filters',
    },
    {
      id: 'high-signal',
      label: 'High Signal',
      value: highSignal,
      color: 'from-primary to-primary-hover shadow-primary/10',
      width: `${Math.max(5, (highSignal / maxVal) * 100)}%`,
      desc: 'Matches scoring 70+ from profile analysis',
    },
    {
      id: 'shortlisted',
      label: 'Shortlisted',
      value: shortlisted,
      color: 'from-success to-emerald-500 shadow-success/10',
      width: `${Math.max(2, (shortlisted / maxVal) * 100)}%`,
      desc: 'Jobs moved into the active application pipeline',
    },
  ];

  return (
    <Card padding="lg" className="h-full">
      <SectionHeading
        title="AI Discovery Funnel"
        subtitle="How your Agent Fleet narrows down the noise to find you the best matches."
      />

      <div className="mt-6 flex flex-col gap-6">
        {funnelSteps.map((step, index) => (
          <div key={step.id} className="relative">
            <div className="mb-2 flex items-end justify-between">
              <div>
                <div className="text-sm font-semibold text-text-primary">{step.label}</div>
                <div className="mt-0.5 text-xs text-text-tertiary">{step.desc}</div>
              </div>
              <div className="text-lg font-bold text-text-primary tabular-nums">
                {step.value.toLocaleString()}
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-raised/20 border border-border/10">
              <div
                className={`h-full rounded-full bg-gradient-to-r ${step.color} transition-all duration-1000 ease-out`}
                style={{ width: step.width }}
              />
            </div>

            {index < funnelSteps.length - 1 && (
              <div className="absolute -bottom-6 left-1/2 h-4 w-0.5 bg-gradient-to-b from-border/50 to-transparent" />
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
