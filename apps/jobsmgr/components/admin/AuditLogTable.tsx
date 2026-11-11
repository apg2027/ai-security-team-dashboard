'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAuditLog } from '@/hooks/admin/useAuditLog';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';

const EVENT_TYPE_OPTIONS = [
  '', 'auth.login', 'security.rate_limit', 'user.role', 'user.status',
  'scan.job', 'document.cv', 'document.cover_letter', 'api.extension',
];

export function AuditLogTable() {
  const t = useTranslations('admin');
  const [eventType, setEventType] = useState('');
  const [isSuccess, setIsSuccess] = useState<boolean | undefined>(undefined);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 50;

  const filters = {
    event_type: eventType || undefined,
    is_success: isSuccess,
  };

  const { events, total, loading, error } = useAuditLog(filters, page, PAGE_SIZE);
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const activeFilterCount = [eventType, isSuccess !== undefined ? 'outcome' : ''].filter(Boolean).length;
  const resetFilters = () => {
    setEventType('');
    setIsSuccess(undefined);
    setPage(0);
  };

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-5 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Security</p>
            <h2 className="text-sm font-semibold tracking-tight text-text-primary">Audit log</h2>
            <p className="text-xs text-text-secondary">Recent security and product events.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-background/80 text-text-secondary">{total.toLocaleString()} events</Badge>
            <Button variant="secondary" size="sm" onClick={resetFilters} disabled={activeFilterCount === 0}>
              Reset filters
            </Button>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-[1fr_0.8fr]">
          <Select
            label="Event type"
            value={eventType}
            onChange={e => { setEventType(e.target.value); setPage(0); }}
          >
            <option value="">{t('auditLog.allEventTypes')}</option>
            {EVENT_TYPE_OPTIONS.filter(Boolean).map(tp => (
              <option key={tp} value={tp}>{tp}.*</option>
            ))}
          </Select>
          <Select
            label="Outcome"
            value={isSuccess === undefined ? '' : String(isSuccess)}
            onChange={e => { setIsSuccess(e.target.value === '' ? undefined : e.target.value === 'true'); setPage(0); }}
          >
            <option value="">{t('auditLog.allOutcomes')}</option>
            <option value="true">{t('auditLog.success')}</option>
            <option value="false">{t('auditLog.failed')}</option>
          </Select>
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge className="bg-background/80 text-text-secondary">{total.toLocaleString()} events</Badge>
          <Badge className="bg-primary/10 text-primary">Tracked</Badge>
          <Badge className="bg-success/10 text-success">Queryable</Badge>
          {activeFilterCount > 0 && (
            <Badge className="bg-background/80 text-text-secondary">{activeFilterCount} filter{activeFilterCount === 1 ? '' : 's'} active</Badge>
          )}
        </div>
      </Card>

      {error && (
        <div className="rounded-2xl border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      <Card padding="none" className="overflow-hidden border-card-border/80 bg-card/95">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
              <tr className="border-b border-card-border">
                <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-[0.18em] text-text-tertiary">Event</th>
                <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-[0.18em] text-text-tertiary">User</th>
                <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-[0.18em] text-text-tertiary">IP</th>
                <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-[0.18em] text-text-tertiary">Status</th>
                <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-[0.18em] text-text-tertiary">Time</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-text-tertiary">Loading…</td>
                </tr>
              )}
              {!loading && events.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-text-tertiary">No events found</td>
                </tr>
              )}
              {events.map((e, i) => (
                <tr key={e.id ?? i} className="border-b border-card-border/70 transition-colors hover:bg-card-hover/80">
                  <td className="px-5 py-4 font-mono text-text-primary">{e.event_type}</td>
                  <td className="px-5 py-4 text-text-secondary">{e.user_email ?? '—'}</td>
                  <td className="px-5 py-4 font-mono text-text-tertiary">{e.ip_address ?? '—'}</td>
                  <td className="px-5 py-4">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                      e.is_success ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'
                    }`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${e.is_success ? 'bg-success' : 'bg-danger'}`} />
                      {e.is_success ? t('auditLog.success') : t('auditLog.failed')}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-text-tertiary">
                    {new Date(e.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-text-tertiary">
          <button
            onClick={() => setPage(p => Math.max(0, p - 1))}
            disabled={page === 0}
            className="rounded-lg border border-card-border bg-background px-3 py-1.5 transition-colors hover:bg-card-hover disabled:opacity-40"
          >
            Previous
          </button>
          <span>Page {page + 1} of {totalPages}</span>
          <button
            onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="rounded-lg border border-card-border bg-background px-3 py-1.5 transition-colors hover:bg-card-hover disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
