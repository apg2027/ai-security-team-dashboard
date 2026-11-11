'use client';

import { useState } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, Textarea } from '@/components/ui/Input';
import { createManualApplication } from '@/lib/api';
import type { Application, ManualApplicationDetails } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ManualApplicationModalProps {
  onClose: () => void;
  onSaved?: (app?: Application) => void;
}

const STAGES = [
  { key: 'preparing', label: 'Preparing' },
  { key: 'applied', label: 'Applied' },
  { key: 'interviewing', label: 'Interviewing' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'offer', label: 'Offer' },
];

export function ManualApplicationModal({
  onClose,
  onSaved,
}: ManualApplicationModalProps) {
  const dialogRef = useModalA11y(onClose);
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formData, setFormData] = useState<ManualApplicationDetails>({
    job_title: '',
    company_name: '',
    location: '',
    source_url: '',
    description: '',
    status: 'preparing',
    notes: '',
    is_remote: false,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.job_title || !formData.company_name) {
      setError('Job title and company name are required');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const newApp = await createManualApplication(formData);
      toast('Application added successfully', 'success');
      onSaved?.(newApp);
      onClose();
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to add application';
      setError(message);
      toast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 z-40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <Card
          ref={dialogRef}
          padding="none"
          className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-surface border border-card-border shadow-2xl animate-in fade-in zoom-in duration-200"
          role="dialog"
          aria-modal="true"
          aria-label="Add Manual Application"
          tabIndex={-1}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-card-border sticky top-0 bg-surface z-10">
            <div>
              <h2 className="text-lg font-semibold text-text-primary">
                Add Manual Application
              </h2>
              <p className="text-xs text-text-secondary mt-0.5">
                Track a job that wasn&apos;t discovered automatically
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-md hover:bg-card-hover text-text-tertiary hover:text-text-primary transition-colors"
              aria-label="Close"
            >
              <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none">
                <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="px-6 py-5 space-y-5">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Job Title *
                  </label>
                  <Input
                    required
                    value={formData.job_title}
                    onChange={(e) => setFormData({ ...formData, job_title: e.target.value })}
                    placeholder="e.g. Senior Software Engineer"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Company Name *
                  </label>
                  <Input
                    required
                    value={formData.company_name}
                    onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
                    placeholder="e.g. Acme Corp"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Location
                  </label>
                  <Input
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                    placeholder="e.g. London, UK or Remote"
                  />
                </div>
                <div className="space-y-1.5 flex flex-col justify-end">
                  <div className="flex items-center h-10 px-3 rounded-lg bg-card border border-card-border">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.is_remote}
                        onChange={(e) => setFormData({ ...formData, is_remote: e.target.checked })}
                        className="w-4 h-4 rounded border-card-border bg-background text-primary focus:ring-primary/50"
                      />
                      <span className="text-sm text-text-primary">Remote Position</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                  Source URL
                </label>
                <Input
                  value={formData.source_url}
                  onChange={(e) => setFormData({ ...formData, source_url: e.target.value })}
                  placeholder="https://job-board.com/your-job-link"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                  Initial Status
                </label>
                <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-card border border-card-border">
                  {STAGES.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setFormData({ ...formData, status: s.key })}
                      className={cn(
                        'flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-all whitespace-nowrap',
                        formData.status === s.key
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-text-tertiary hover:text-text-primary hover:bg-card-hover'
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                  Description / Job Brief
                </label>
                <Textarea
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Paste job description or key requirements here..."
                  className="min-h-[100px]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                  Notes
                </label>
                <Textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Any internal notes about your progress..."
                  className="min-h-[60px]"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-danger-muted border border-danger/20">
                <p className="text-xs text-danger font-medium">{error}</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
                Cancel
              </Button>
              <Button type="submit" loading={loading} disabled={loading}>
                {loading ? 'Adding...' : 'Add Application'}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
