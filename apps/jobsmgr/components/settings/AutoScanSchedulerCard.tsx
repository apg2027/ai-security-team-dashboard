'use client';

import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import type { UserProfile } from '@/lib/types';
import { SectionHeading } from '@/components/ui/SectionHeading';

type ScanFrequency = 'realtime' | 'hourly' | 'daily' | 'weekly' | 'manual';

export function AutoScanSchedulerCard({
  profile,
  savePreferences,
}: {
  profile: UserProfile | null;
  savePreferences: (partial: { auto_scan_frequency?: ScanFrequency }) => Promise<void>;
}) {
  const t = useTranslations('profile');
  
  if (!profile) return null;

  const currentPrefs = (profile.preferences as Record<string, unknown>) ?? {};
  const currentFrequency = (currentPrefs.auto_scan_frequency as ScanFrequency) || 'manual';

  const frequencies: { value: ScanFrequency; label: string; desc: string }[] = [
    { value: 'realtime', label: 'Real-time (Every 15m)', desc: 'Mission Control agent runs constantly to find jobs as soon as they are posted.' },
    { value: 'hourly', label: 'Hourly', desc: 'Checks boards at the top of every hour.' },
    { value: 'daily', label: 'Daily', desc: 'Checks once a day before your morning digest.' },
    { value: 'weekly', label: 'Weekly', desc: 'Batch processes everything over the weekend.' },
    { value: 'manual', label: 'Manual Only', desc: 'Scans only run when you explicitly click "Run a scan".' },
  ];

  return (
    <Card padding="lg">
      <SectionHeading
        title="Auto-Scan Schedule"
        subtitle="Configure how often the Headhunter agent automatically searches for new matches."
      />
      
      <div className="mt-4 space-y-3">
        {frequencies.map(({ value, label, desc }) => {
          const isSelected = currentFrequency === value;
          return (
            <label
              key={value}
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                isSelected ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface-raised'
              }`}
            >
              <div className="flex h-5 items-center">
                <input
                  type="radio"
                  name="auto_scan_frequency"
                  value={value}
                  checked={isSelected}
                  onChange={() => savePreferences({ auto_scan_frequency: value })}
                  className="h-4 w-4 border-gray-300 text-primary focus:ring-primary"
                />
              </div>
              <div className="min-w-0 flex-1 text-sm">
                <div className={`font-medium ${isSelected ? 'text-primary' : 'text-text-primary'}`}>
                  {label}
                </div>
                <div className="text-text-secondary mt-0.5">{desc}</div>
              </div>
            </label>
          );
        })}
      </div>
    </Card>
  );
}
