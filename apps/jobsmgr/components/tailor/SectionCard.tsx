'use client';

import { useState } from 'react';

import type { CardStatus } from '@/hooks/useTailor';
import type { SectionEdit } from '@/lib/types';
import { DiffViewer } from './DiffViewer';
import { Button } from '@/components/ui/Button';

interface SectionCardProps {
  edit: SectionEdit;
  status: CardStatus;
  manualText?: string;
  onAccept: () => void;
  onReject: () => void;
  onEdit: (text: string) => void;
}

const statusConfig: Record<CardStatus, { border: string; badge: string; label: string }> = {
  pending: { border: 'border-border', badge: 'bg-surface-raised text-text-secondary', label: 'Pending' },
  accepted: { border: 'border-success/30', badge: 'bg-success/10 text-success', label: 'Accepted' },
  rejected: { border: 'border-danger/30', badge: 'bg-danger-muted text-danger', label: 'Rejected' },
  edited: { border: 'border-primary/30', badge: 'bg-primary-muted text-primary', label: 'Edited' },
};

export function SectionCard({ edit, status, manualText, onAccept, onReject, onEdit }: SectionCardProps) {
  const [showDiff, setShowDiff] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(manualText || edit.rewritten_text);
  const cfg = statusConfig[status];

  const handleSaveEdit = () => {
    onEdit(editText);
    setEditing(false);
  };

  const handleCancelEdit = () => {
    setEditText(manualText || edit.rewritten_text);
    setEditing(false);
  };

  const displayText = status === 'edited' && manualText ? manualText : edit.rewritten_text;
  const confidencePct = Math.round(edit.confidence * 100);
  const confidenceColor =
    confidencePct >= 80 ? 'text-success' : confidencePct >= 50 ? 'text-warning' : 'text-danger';

  return (
    <div className={`rounded-2xl border bg-surface p-5 shadow-card ${cfg.border}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${cfg.badge}`}>{cfg.label}</span>
            <span className={`text-xs font-semibold ${confidenceColor}`} title="AI confidence in edit">
              {confidencePct}% confidence
            </span>
          </div>
          <h3 className="mt-2 text-lg font-semibold text-text-primary">{edit.section_name}</h3>
        </div>

        {!editing ? (
          <button
            type="button"
            onClick={() => setShowDiff((prev) => !prev)}
            className="rounded-md border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-primary-muted hover:text-text-primary"
            aria-pressed={showDiff}
          >
            {showDiff ? 'Highlight' : 'Full Diff'}
          </button>
        ) : null}
      </div>

      <div className="mt-4">
        {editing ? (
          <div>
            <textarea
              value={editText}
              onChange={(event) => setEditText(event.target.value)}
              className="h-40 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm text-text-primary font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
              aria-label={`Edit ${edit.section_name} section`}
            />
            <div className="mt-3 flex gap-2">
              <Button type="button" size="sm" onClick={handleSaveEdit}>
                Save Edit
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={handleCancelEdit}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <DiffViewer original={edit.original_text} modified={displayText} showDiff={showDiff} />
        )}
      </div>

      {edit.changes.length > 0 && !editing ? (
        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Keyword changes">
          {edit.changes.map((change, index) => (
            <span
              key={index}
              className={`rounded-full border px-2 py-0.5 text-xs ${
                change.tier === 'direct'
                  ? 'border-success/20 bg-success/10 text-success'
                  : 'border-warning/20 bg-warning/10 text-warning'
              }`}
              title={change.rationale}
            >
              {change.keyword}
            </span>
          ))}
        </div>
      ) : null}

      {edit.error ? (
        <p className="mt-4 rounded-lg border border-danger/20 bg-danger-muted p-3 text-xs text-danger">
          Could not generate suggestions: {edit.error}. You can skip or manually edit this section.
        </p>
      ) : null}

      {status === 'pending' && !editing ? (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onAccept}>
            Accept
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onReject}>
            Reject
          </Button>
        </div>
      ) : null}

      {status !== 'pending' && !editing ? (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onAccept}>
            Accept
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onReject}>
            Reject
          </Button>
        </div>
      ) : null}
    </div>
  );
}
