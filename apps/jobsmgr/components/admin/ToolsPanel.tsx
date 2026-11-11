'use client';

import { useState } from 'react';
import { rescoreJobs, type RescoreResult } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

export function ToolsPanel() {
  const [preview, setPreview] = useState<RescoreResult | null>(null);
  const [loading, setLoading] = useState<'preview' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  async function runPreview() {
    setLoading('preview');
    setError(null);
    try {
      const result = await rescoreJobs(true);
      setPreview(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed');
    } finally {
      setLoading(null);
    }
  }

  async function applyRescore() {
    setLoading('apply');
    setError(null);
    try {
      const result = await rescoreJobs(false);
      setPreview(result);
      setApplied(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Rescore failed');
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Rescore all jobs</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Re-applies the scoring algorithm to every discovered job using the current profile and weights.
            Use dry-run first to preview the impact before committing.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={runPreview}
            disabled={loading !== null}
          >
            {loading === 'preview' ? 'Running preview…' : 'Dry-run preview'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={applyRescore}
            disabled={loading !== null || applied}
          >
            {loading === 'apply' ? 'Rescoring…' : applied ? 'Rescore applied ✓' : 'Apply rescore'}
          </Button>
        </div>

        {error && (
          <p className="rounded-xl border border-danger/20 bg-danger-muted px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}

        {preview && (
          <div className="rounded-2xl border border-border bg-surface-raised p-4 space-y-3">
            <p className="text-xs uppercase tracking-widest text-text-tertiary">
              {preview.dry_run ? 'Dry-run preview' : 'Applied'} — {preview.total} jobs
            </p>

            {preview.strong_matches_old !== undefined && preview.strong_matches_new !== undefined && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Strong matches before" value={preview.strong_matches_old} />
                <Stat label="Strong matches after" value={preview.strong_matches_new} highlight />
                {preview.min_score !== undefined && <Stat label="Min score" value={`${preview.min_score?.toFixed(1)}`} />}
                {preview.max_score !== undefined && <Stat label="Max score" value={`${preview.max_score?.toFixed(1)}`} />}
              </div>
            )}

            {preview.distribution && (
              <div>
                <p className="mb-2 text-xs text-text-tertiary">Score distribution</p>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(preview.distribution)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([bucket, count]) => (
                      <span key={bucket} className="rounded-lg border border-border bg-surface px-2 py-1 text-xs text-text-secondary">
                        {bucket}–{Number(bucket) + 9}: <strong className="text-text-primary">{count}</strong>
                      </span>
                    ))}
                </div>
              </div>
            )}

            {preview.rescored !== undefined && (
              <p className="text-sm text-success">{preview.rescored} jobs rescored successfully.</p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string | number; highlight?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2">
      <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${highlight ? 'text-primary' : 'text-text-primary'}`}>{value}</p>
    </div>
  );
}
