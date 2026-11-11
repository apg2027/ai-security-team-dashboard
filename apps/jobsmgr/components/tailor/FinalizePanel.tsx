import { Button } from '@/components/ui/Button';

interface FinalizePanelProps {
  onFinalize: (saveAsBase: boolean) => void;
  onExport: (format: 'docx' | 'pdf') => void;
  onShare?: () => void;
  approvedCount: number;
  totalCount: number;
}

export function FinalizePanel({ onFinalize, onExport, onShare, approvedCount, totalCount }: FinalizePanelProps) {
  const hasApproved = approvedCount > 0;
  const remaining = Math.max(totalCount - approvedCount, 0);

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-text-primary">Finalize & Export</h3>
          <p className="mt-1 text-sm text-text-secondary">
            {!hasApproved
              ? 'Accept or edit sections above before finalizing.'
              : approvedCount === totalCount
                ? 'All sections reviewed. Ready to finalize.'
                : `${remaining} section${remaining !== 1 ? 's' : ''} not yet reviewed.`}
          </p>
        </div>

        <div className="rounded-full border border-border bg-surface-raised px-3 py-1.5 text-xs text-text-secondary">
          <span className={hasApproved ? 'font-semibold text-primary' : 'font-medium text-text-tertiary'}>{approvedCount}</span>
          <span className="ml-1">/{totalCount} approved</span>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" variant="primary" onClick={() => onFinalize(false)} disabled={!hasApproved}>
          Finalize
        </Button>
        <Button type="button" variant="secondary" onClick={() => onFinalize(true)} disabled={!hasApproved}>
          Finalize & Save as Base CV
        </Button>
      </div>

      <div className="mt-5 border-t border-border pt-4">
        <p className="mb-3 text-xs text-text-tertiary">Export or share approved sections</p>

        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="ghost" onClick={() => onExport('docx')} disabled={!hasApproved}>
            Download DOCX
          </Button>
          <Button type="button" variant="ghost" onClick={() => onExport('pdf')} disabled={!hasApproved}>
            Download PDF
          </Button>

          {onShare ? (
            <Button type="button" variant="ghost" onClick={onShare} disabled={!hasApproved} className="ml-auto">
              Create Share Link
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
