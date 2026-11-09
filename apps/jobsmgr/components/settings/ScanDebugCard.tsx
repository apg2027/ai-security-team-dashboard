'use client';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import type { TriggerScanResult, ScanBoardResult } from '@/lib/api';

function formatScanBoardName(board: string) {
  if (board === 'theirstack') return 'TheirStack';
  return board
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function ScanDebugCard({
  scanResult,
  scanStep,
  scanMessage,
  scanning,
}: {
  scanResult: TriggerScanResult | null;
  scanStep: string;
  scanMessage: string;
  scanning: boolean;
}) {
  if (!scanResult && !scanStep && !scanMessage && !scanning) return null;

  const boardEntries = Object.entries(scanResult?.board_results ?? {});

  return (
    <Card padding="lg" className="border-primary/20 bg-primary/5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Last scan debug</h2>
          <p className="text-sm text-text-secondary mt-1">
            Use this to verify the scan actually ran and see what each board returned.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge colorClass="text-primary" bgClass="bg-primary-muted" borderClass="border-primary/20">
            {scanResult?.jobs_found ?? 0} found
          </Badge>
          <Badge colorClass="text-success" bgClass="bg-success-muted" borderClass="border-success/20">
            {scanResult?.jobs_new ?? 0} new
          </Badge>
          <Badge colorClass="text-text-secondary" bgClass="bg-card-hover" borderClass="border-border-subtle">
            {scanResult?.jobs_seen_before ?? Math.max((scanResult?.jobs_found ?? 0) - (scanResult?.jobs_new ?? 0), 0)} seen before
          </Badge>
        </div>
      </div>

      {scanning && (
        <div className="mt-4 rounded-lg border border-card-border bg-card px-3 py-2 text-sm text-text-secondary">
          Running: {scanStep || 'Starting scan...'}
        </div>
      )}

      {!scanning && scanResult && (
        <div className="mt-4 rounded-lg border border-card-border bg-card px-3 py-2 text-sm text-text-secondary">
          {scanResult.message}
        </div>
      )}

      {!scanning && !scanResult && scanMessage && (
        <div className="mt-4 rounded-lg border border-card-border bg-card px-3 py-2 text-sm text-text-secondary">
          {scanMessage}
        </div>
      )}

      {boardEntries.length > 0 && (
        <div className="mt-4 space-y-2">
          {boardEntries.map(([board, result]) => {
            const typed = result as ScanBoardResult;
            return (
              <div key={board} className="rounded-lg border border-card-border bg-card px-3 py-2">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-text-primary">{formatScanBoardName(board)}</span>
                    <Badge colorClass="text-text-secondary" bgClass="bg-card-hover" borderClass="border-border-subtle">
                      {typed.status ?? 'unknown'}
                    </Badge>
                  </div>
                  <span className="text-xs text-text-tertiary">{typed.bd_requests ?? 0} discovery requests</span>
                </div>
                <div className="mt-2 flex gap-3 text-xs text-text-secondary flex-wrap">
                  <span>{typed.found ?? 0} found</span>
                  <span>{typed.new ?? 0} new</span>
                  <span>{typed.seen_before ?? Math.max((typed.found ?? 0) - (typed.new ?? 0), 0)} seen before</span>
                  {typed.error && <span className="text-danger">{typed.error}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
