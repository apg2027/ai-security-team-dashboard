'use client';

import type { KeywordAnalysis } from '@/lib/types';

interface KeywordSidebarProps {
  analysis: KeywordAnalysis;
}

const tierColors = {
  direct: { bg: 'bg-green-900/30', text: 'text-green-400', border: 'border-green-700/50' },
  adjacent: { bg: 'bg-amber-900/30', text: 'text-amber-400', border: 'border-amber-700/50' },
  missing: { bg: 'bg-red-900/30', text: 'text-red-400', border: 'border-red-700/50' },
};

const tierLabels = {
  direct: 'Matched',
  adjacent: 'Can Reframe',
  missing: 'Gaps',
};

const tierDescriptions = {
  direct: 'Keywords already present in your CV',
  adjacent: 'Related skills you can reframe',
  missing: 'Genuine gaps — do not fabricate',
};

export function KeywordSidebar({ analysis }: KeywordSidebarProps) {
  const { keywords, summary } = analysis;
  const coverage =
    summary.total > 0
      ? Math.round(((summary.direct + summary.adjacent) / summary.total) * 100)
      : 0;

  const coverageColor =
    coverage >= 70
      ? 'bg-green-500'
      : coverage >= 40
      ? 'bg-amber-500'
      : 'bg-red-500';

  return (
    <div className="bg-surface border border-border rounded-xl p-4 space-y-4">
      <h3 className="text-sm font-semibold text-text-primary">Keyword Analysis</h3>

      {/* Coverage progress bar */}
      <div className="p-3 bg-background rounded-lg border border-border">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-text-secondary">Coverage</span>
          <span className="text-sm font-semibold text-text-primary">{coverage}%</span>
        </div>
        <div className="w-full h-2 bg-surface-alt rounded-full overflow-hidden" role="progressbar" aria-valuenow={coverage} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={`h-full ${coverageColor} rounded-full transition-all duration-500`}
            style={{ width: `${coverage}%` }}
          />
        </div>
        <div className="flex gap-3 mt-2">
          <span className="text-xs text-green-400">{summary.direct} matched</span>
          <span className="text-xs text-amber-400">{summary.adjacent} reframeable</span>
          <span className="text-xs text-red-400">{summary.missing} gaps</span>
        </div>
      </div>

      {/* Keyword chips by tier */}
      {(['direct', 'adjacent', 'missing'] as const).map((tier) => {
        const items = keywords.filter((k) => k.tier === tier);
        if (items.length === 0) return null;
        const colors = tierColors[tier];
        return (
          <div key={tier}>
            <div className="flex items-center justify-between mb-1.5">
              <h4 className={`text-xs font-semibold ${colors.text} uppercase tracking-wide`}>
                {tierLabels[tier]}
              </h4>
              <span className={`text-xs ${colors.text} opacity-70`}>{items.length}</span>
            </div>
            <p className="text-xs text-text-tertiary mb-2">{tierDescriptions[tier]}</p>
            <div className="flex flex-wrap gap-1.5">
              {items.map((kw) => (
                <span
                  key={kw.keyword}
                  className={`px-2 py-0.5 rounded text-xs border ${colors.bg} ${colors.text} ${colors.border} cursor-default`}
                  title={kw.suggestion || kw.evidence || kw.keyword}
                >
                  {kw.keyword}
                </span>
              ))}
            </div>
          </div>
        );
      })}

      {keywords.length === 0 && (
        <p className="text-xs text-text-tertiary text-center py-2">No keywords extracted.</p>
      )}
    </div>
  );
}
