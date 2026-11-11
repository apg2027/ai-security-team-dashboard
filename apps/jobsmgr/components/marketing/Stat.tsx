'use client';

import { useCountUp } from './useCountUp';
import { cn } from '@/lib/utils';

interface StatProps {
  label: string;
  value: number;
  detail?: string;
  prefix?: string;
  suffix?: string;
  className?: string;
  icon?: React.ReactNode;
}

export function Stat({ label, value, detail, prefix = '', suffix = '', className, icon }: StatProps) {
  const current = useCountUp(value);

  return (
    <div className={cn('marketing-glass rounded-2xl p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">{label}</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-text-primary">
            {prefix}
            {current}
            {suffix}
          </p>
          {detail ? <p className="mt-1 text-sm text-text-secondary">{detail}</p> : null}
        </div>
        {icon ? (
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface-raised text-text-secondary">
            {icon}
          </div>
        ) : null}
      </div>
    </div>
  );
}
