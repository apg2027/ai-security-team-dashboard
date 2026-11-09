'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { useToast } from '@/components/ui/Toast';
import { updateProfile } from '@/lib/api';
import type { UserProfile } from '@/lib/types';

export function EmailDigestCard({
  profile,
  onSaved,
}: {
  profile: UserProfile | null;
  onSaved: (updated: UserProfile) => void;
}) {
  const t = useTranslations('profile');
  const { toast: addToast } = useToast();
  const frequency = profile?.digest_frequency ?? 'daily';
  const [minScore, setMinScore] = useState(profile?.digest_min_score ?? 80);

  async function handleDigestUpdate(update: { digest_frequency?: 'daily' | 'weekly' | 'off'; digest_min_score?: number }) {
    try {
      const updated = await updateProfile(update);
      onSaved(updated);
    } catch {
      addToast(t('digestUpdateError'), 'error');
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-text-primary mb-4">{t('emailDigest')}</h2>
      <div className="space-y-5">
        {/* Frequency */}
        <div className="space-y-2">
          <label className="text-sm font-medium text-text-primary">{t('digestFrequency')}</label>
          <div className="flex gap-2">
            {(['off', 'daily', 'weekly'] as const).map((freq) => (
              <button
                key={freq}
                type="button"
                aria-pressed={frequency === freq}
                aria-label={`Set digest frequency to ${freq}`}
                onClick={() => {
                  if (frequency !== freq) handleDigestUpdate({ digest_frequency: freq });
                }}
                className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-colors capitalize ${
                  frequency === freq
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-card-border text-text-secondary hover:border-primary/50'
                }`}
              >
                {freq === 'off' ? t('digestOff') : freq === 'daily' ? t('digestDaily') : t('digestWeekly')}
              </button>
            ))}
          </div>
          {frequency !== 'off' && (
            <p className="text-xs text-text-tertiary">
              {frequency === 'weekly' ? t('digestWeeklyHint') : t('digestDailyHint')}
            </p>
          )}
        </div>

        {/* Min score — only shown when digest is enabled */}
        {frequency !== 'off' && (
          <div className="space-y-2">
            <label className="text-sm font-medium text-text-primary">
              {t('digestMinScore')}{' '}
              <span className="text-primary font-semibold">{minScore}</span>
            </label>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              onMouseUp={(e) => handleDigestUpdate({ digest_min_score: Number((e.target as HTMLInputElement).value) })}
              onTouchEnd={(e) => handleDigestUpdate({ digest_min_score: Number((e.target as HTMLInputElement).value) })}
              className="w-full accent-primary"
            />
            <div className="flex justify-between text-xs text-text-tertiary">
              <span>50 — broader</span>
              <span>100 — strict</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
