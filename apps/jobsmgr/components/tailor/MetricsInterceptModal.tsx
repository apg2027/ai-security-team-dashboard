'use client';

import { useState, useMemo } from 'react';
import type { MetricsPrompt } from '@/lib/types';

interface Props {
  prompts: MetricsPrompt[];
  onSubmit: (userMetrics: Record<string, string>) => void;
  loading: boolean;
}

export function MetricsInterceptModal({ prompts, onSubmit, loading }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(prompts.map((p) => [p.section_id, '']))
  );

  const hasAnyValue = useMemo(
    () => Object.values(values).some((v) => v.trim().length > 0),
    [values],
  );

  function handleSubmit() {
    // Strip empty strings before sending
    const sanitised = Object.fromEntries(
      Object.entries(values)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v.length > 0),
    );
    onSubmit(sanitised);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="metrics-modal-title"
    >
      <div className="bg-surface border border-border rounded-2xl w-full max-w-lg shadow-2xl">
        {/* Header */}
        <div className="p-6 border-b border-border">
          <h2 id="metrics-modal-title" className="text-lg font-semibold text-text-primary">
            Quantify your impact (Optional)
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            The AI can write a stronger CV if you provide a few real metrics. Add what you can, or skip.
          </p>
        </div>

        {/* Section cards */}
        <div className="p-6 space-y-5 max-h-[60vh] overflow-y-auto">
          {prompts.map((prompt) => (
            <div key={prompt.section_id} className="space-y-2">
              <div>
                <p className="text-sm font-medium text-text-primary">{prompt.title}</p>
                {prompt.snippet && (
                  <p className="mt-0.5 text-xs text-text-tertiary italic truncate">
                    &ldquo;{prompt.snippet}&rdquo;
                  </p>
                )}
              </div>
              <p className="text-sm text-text-secondary">{prompt.question}</p>
              <textarea
                value={values[prompt.section_id] ?? ''}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [prompt.section_id]: e.target.value }))
                }
                maxLength={200}
                rows={2}
                placeholder="e.g. team of 4, latency cut from 800ms to 200ms"
                disabled={loading}
                className="w-full px-3 py-2 text-sm bg-surface-alt border border-border rounded-lg
                           text-text-primary placeholder:text-text-tertiary resize-none
                           focus:outline-none focus:ring-2 focus:ring-purple-500
                           disabled:opacity-50"
              />
            </div>
          ))}
        </div>

        {/* Actions */}
        <div className="p-6 border-t border-border flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSubmit({})}
            disabled={loading}
            className="text-sm text-text-secondary hover:text-text-primary transition-colors disabled:opacity-50"
          >
            Skip All &amp; Tailor
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            aria-busy={loading}
            className="px-5 py-2 rounded-lg text-sm font-medium bg-purple-600 text-white
                       hover:bg-purple-700 transition-colors focus:outline-none
                       focus-visible:ring-2 focus-visible:ring-purple-500
                       disabled:opacity-60 flex items-center gap-2"
          >
            {loading && (
              <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            )}
            {loading ? 'Tailoring...' : hasAnyValue ? 'Tailor with Metrics' : 'Skip & Tailor'}
          </button>
        </div>
      </div>
    </div>
  );
}
