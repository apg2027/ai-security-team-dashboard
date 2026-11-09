'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';

import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ScoreDial } from '@/components/ui/ScoreDial';
import type { JobListing } from '@/lib/types';
import { cn, formatSalary, timeAgo } from '@/lib/utils';

export const SOURCE_CONFIG: Record<string, { label: string; className: string }> = {
  theirstack: { label: 'TheirStack', className: 'bg-primary-muted text-primary border-primary/20' },
  linkedin: { label: 'LinkedIn', className: 'js-brand-blue bg-blue-500/10 text-blue-600 border-blue-500/20' },
  indeed: { label: 'Indeed', className: 'bg-primary-muted text-primary border-primary/20' },
  glassdoor: { label: 'Glassdoor', className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' },
  adzuna: { label: 'Adzuna', className: 'bg-teal-500/10 text-teal-600 border-teal-500/20' },
  jooble: { label: 'Jooble', className: 'bg-violet-500/10 text-violet-600 border-violet-500/20' },
  remote_ok: { label: 'RemoteOK', className: 'bg-orange-500/10 text-orange-600 border-orange-500/20' },
};

export function SourceBadge({ source }: { source?: string }) {
  if (!source) return null;

  const cfg = SOURCE_CONFIG[source.toLowerCase()];
  if (!cfg) return null;

  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold uppercase tracking-wider', cfg.className)}>
      {cfg.label}
    </span>
  );
}

export function JobCard({ job, onClick, onApply }: { job: JobListing; onClick: () => void; onApply: () => void }) {
  const t = useTranslations('jobs');
  const isEliteMatch = job.match_score >= 95;
  const hasReadyCv = (job.tailored_cv_count ?? 0) > 0 || job.tailored_cv_status === 'ready';
  const isPreparingCv = !hasReadyCv && job.tailored_cv_status === 'processing';

  return (
    <Card
      hover
      padding="lg"
      className={cn(
        'group relative overflow-hidden rounded-lg border-border/75 bg-surface/82 backdrop-blur-xl transition-all duration-300 ease-out hover:-translate-y-1 hover:border-primary/50 hover:shadow-card-hover',
        isEliteMatch && 'ring-1 ring-primary/30 shadow-[0_0_24px_-6px_var(--accent-muted)]',
      )}
    >
      {/* Overlay button: the whole card opens the detail view, but real action
          controls (Quick Tailor / Apply) sit above it at a higher z-index. This
          avoids nesting interactive elements inside a role="button" container. */}
      <button
        type="button"
        onClick={onClick}
        aria-label={`${t('viewDetails')}: ${job.title}`}
        className="absolute inset-0 z-0 cursor-pointer rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      {isEliteMatch ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,var(--accent-muted),transparent_34%)]"
        />
      ) : null}

      <div className="pointer-events-none relative z-10 flex items-start gap-4">
        <div className="shrink-0">
          <ScoreDial score={job.match_score} size="md" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold tracking-[-0.01em] text-text-primary transition-colors group-hover:text-primary md:text-lg">{job.title}</p>
              <p className="mt-1 truncate text-sm text-text-secondary">
                {job.company_name ?? t('unknownCompany')}
                {job.company?.industry ? <span className="font-normal text-text-tertiary"> · {job.company.industry}</span> : null}
              </p>
            </div>

            <svg
              className="mt-0.5 h-4 w-4 text-text-tertiary transition-colors group-hover:text-primary"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SourceBadge source={job.source} />

          {job.ats_system === 'Easy Apply' ? (
            <span className="js-brand-blue inline-flex items-center gap-1.5 rounded-full border border-blue-500/20 bg-blue-500/10 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-blue-600">
              Easy Apply
            </span>
          ) : null}

          {hasReadyCv ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/20 bg-success-muted px-2 py-1 text-xs font-semibold text-success">
              CV ready
            </span>
          ) : isPreparingCv ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/20 bg-warning-muted px-2 py-1 text-xs font-semibold text-warning">
              CV preparing
            </span>
          ) : null}

          {job.location || job.is_remote ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2 py-1 text-xs text-text-secondary">
                {job.is_remote ? t('remote') : job.location}
              </span>
            ) : null}

            {(job.salary_min || job.salary_max) ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2 py-1 text-xs text-text-secondary">
                {formatSalary(job.salary_min, job.salary_max, job.salary_currency ?? 'GBP')}
              </span>
            ) : null}

            {job.employment_type ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2 py-1 text-xs text-text-secondary">
                {job.employment_type.replace(/_/g, ' ')}
              </span>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-2 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              {job.posted_at ? `${t('posted')} ${timeAgo(job.posted_at)}` : `${t('discovered')} ${timeAgo(job.discovered_at)}`}
            </span>

            {job.company?.glassdoor_rating != null && job.company.glassdoor_rating > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-warning/20 bg-warning-muted px-2 py-1 font-semibold text-warning">
                <svg className="h-3 w-3" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                  <path d="M6 1l1.27 2.57L10 4.07l-2 1.95.47 2.75L6 7.5l-2.47 1.27.47-2.75-2-1.95 2.73-.5L6 1z" />
                </svg>
                {job.company.glassdoor_rating.toFixed(1)}
              </span>
            ) : null}

            <Badge
              className={cn(
                'capitalize',
                job.status === 'new' ? 'border-transparent bg-primary text-primary-foreground' : 'border-transparent bg-surface-raised text-text-secondary',
              )}
            >
              {job.status}
            </Badge>
          </div>

          {job.description ? (
            <p className="mt-4 line-clamp-2 text-sm leading-6 text-text-secondary">
              {job.description.slice(0, 200)}
              {job.description.length > 200 ? '…' : ''}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {job.ats_system
              && job.ats_system !== 'Easy Apply'
              && job.ats_system.toLowerCase() !== job.source?.toLowerCase() ? (
              <Badge className="border-primary/20 bg-primary-muted text-primary">
                {job.ats_system}
              </Badge>
            ) : null}

          <div className="pointer-events-auto relative z-20 ml-auto flex items-center gap-2">
            <Link href={`/tailor?job_id=${job.id}&auto=1`}>
              <Button size="sm" variant="secondary" className="h-8 px-3 text-xs bg-surface-raised border border-primary/25 hover:border-primary">
                <span className="flex items-center gap-1.5 font-semibold text-primary group-hover/btn:text-primary-hover">
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  Quick Tailor
                </span>
              </Button>
            </Link>

            <Button
              size="sm"
              variant="secondary"
              onClick={onApply}
            >
              Apply
              <svg className="ml-1 h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path d="M2 10L10 2M5 2h5v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Button>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
