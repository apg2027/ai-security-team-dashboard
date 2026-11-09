'use client';

import { Card } from '@/components/ui/Card';
import { useToast } from '@/components/ui/Toast';
import { updateProfile } from '@/lib/api';
import type { UserProfile } from '@/lib/types';

const BOARDS = [
  { id: 'linkedin', label: 'LinkedIn', alwaysOn: true, hint: '' },
  { id: 'indeed', label: 'Indeed', alwaysOn: false, hint: 'Legacy alias for TheirStack search' },
  { id: 'glassdoor', label: 'Glassdoor', alwaysOn: false, hint: 'Legacy alias for TheirStack search' },
  { id: 'adzuna', label: 'Adzuna', alwaysOn: false, hint: 'Global aggregator · salary data · UK/US/EU/SG' },
  { id: 'jooble', label: 'Jooble', alwaysOn: false, hint: 'Worldwide · 70+ countries incl. Asia/Middle East' },
  { id: 'remote_ok', label: 'RemoteOK', alwaysOn: false, hint: 'Free · remote jobs only · ~30s per scan' },
] as const;

export function JobBoardsCard({
  profile,
  onSaved,
}: {
  profile: UserProfile | null;
  onSaved: (updated: UserProfile) => void;
}) {
  const { toast: addToast } = useToast();

  async function handleBoardToggle(boardId: string, checked: boolean) {
    if (!profile) return;
    const current = profile.enabled_boards ?? ['theirstack'];
    const next = checked
      ? Array.from(new Set([...current, boardId]))
      : current.filter((b) => b !== boardId);
    try {
      const updated = await updateProfile({ enabled_boards: next });
      onSaved(updated);
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to update job boards.';
      addToast(msg, 'error');
    }
  }

  return (
    <Card padding="lg">
      <h2 className="text-lg font-semibold text-text-primary mb-1">Job Boards</h2>
      <p className="text-sm text-text-secondary mb-4">
        Choose which job boards to include in each scan. The discovery layer now uses TheirStack, so extra boards have little effect.
      </p>
      <div className="space-y-3">
        {BOARDS.map((board) => {
          const enabledBoards = profile?.enabled_boards ?? ['theirstack'];
          const checked = board.alwaysOn || enabledBoards.includes(board.id);
          return (
            <label
              key={board.id}
              className={`flex items-start gap-3 p-3 rounded-lg border transition-colors ${
                board.alwaysOn
                  ? 'bg-card border-primary/30 opacity-75 cursor-not-allowed'
                  : checked
                  ? 'bg-card border-primary/30 hover:border-primary/50 cursor-pointer'
                  : 'bg-background border-border-subtle hover:border-card-border cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={board.alwaysOn}
                onChange={(e) => handleBoardToggle(board.id, e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-primary cursor-pointer disabled:cursor-not-allowed"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary leading-tight">
                  {board.label}
                  {board.alwaysOn && (
                    <span className="ml-2 text-xs font-normal text-text-tertiary">always on</span>
                  )}
                </p>
                {!board.alwaysOn && board.hint && (
                  <p className="text-xs text-text-tertiary mt-0.5">{board.hint}</p>
                )}
              </div>
            </label>
          );
        })}
      </div>
    </Card>
  );
}
