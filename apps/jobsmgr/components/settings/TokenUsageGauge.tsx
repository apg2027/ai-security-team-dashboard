'use client';

import { Card } from '@/components/ui/Card';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { useState, useEffect } from 'react';

export function TokenUsageGauge() {
  // Since we don't have the backend quota API connected yet, we use a mocked value
  // that simulates the monthly AI tokens used.
  const [tokensUsed, setTokensUsed] = useState(125000);
  const monthlyQuota = 500000;

  useEffect(() => {
    // Just a little animation on mount
    setTokensUsed(0);
    const t = setTimeout(() => setTokensUsed(125430), 100);
    return () => clearTimeout(t);
  }, []);

  const percentage = Math.min(100, Math.round((tokensUsed / monthlyQuota) * 100));
  
  return (
    <Card padding="lg">
      <SectionHeading
        title="AI Token Usage"
        subtitle="Your monthly quota for AI material generation (CV tailoring, cover letters)."
      />
      <div className="mt-6 flex flex-col gap-4">
        <div className="flex justify-between items-end">
          <div>
            <div className="text-3xl font-bold text-text-primary tabular-nums">
              {tokensUsed.toLocaleString()}
            </div>
            <div className="text-xs font-semibold text-text-tertiary uppercase tracking-wider mt-1">
              Tokens Used
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-medium text-text-secondary tabular-nums">
              / {monthlyQuota.toLocaleString()}
            </div>
            <div className="text-xs font-semibold text-text-tertiary uppercase tracking-wider mt-1">
              Monthly Quota
            </div>
          </div>
        </div>

        <div className="h-3 w-full bg-surface-raised rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-1000 ease-out ${
              percentage > 90 ? 'bg-danger' : percentage > 75 ? 'bg-warning' : 'bg-primary'
            }`}
            style={{ width: `${percentage}%` }}
          />
        </div>
        
        <div className="flex justify-between text-xs text-text-secondary">
          <span>Resets in 12 days</span>
          <span>{percentage}% used</span>
        </div>
      </div>
    </Card>
  );
}
