import { Card } from './Card';
import { AnimatedNumber } from './AnimatedNumber';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

interface StatTileProps {
  label: string;
  value: number;
  caption?: string;
  delta?: string;
  icon?: ReactNode;
  loading?: boolean;
  variant?: 'default' | 'accent';
  format?: (n: number) => string;
}

export function StatTile({
  label,
  value,
  caption,
  delta,
  icon,
  loading = false,
  variant = 'default',
  format,
}: StatTileProps) {
  const isAccent = variant === 'accent';

  return (
    <Card
      variant={isAccent ? 'glow' : 'raised'}
      padding="md"
      className="relative overflow-hidden"
    >
      {isAccent && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-accent opacity-60"
        />
      )}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className={cn(
            'text-xs font-bold uppercase tracking-[0.18em]',
            isAccent ? 'text-primary' : 'text-text-tertiary',
          )}>
            {label}
          </p>
          {icon && (
            <span className={cn(
              'inline-flex h-8 w-8 items-center justify-center rounded-lg',
              isAccent ? 'bg-primary/10 text-primary' : 'bg-card-hover text-text-secondary',
            )}>
              {icon}
            </span>
          )}
        </div>

        {loading ? (
          <div className="h-10 w-24 animate-pulse rounded-md bg-card-hover" />
        ) : (
          <p className={cn(
            'font-bold tabular-nums tracking-tight text-text-primary',
            isAccent ? 'font-serif text-display-md' : 'text-3xl',
          )}>
            <AnimatedNumber value={value} format={format} />
          </p>
        )}

        {(delta || caption) && (
          <p className="text-xs text-text-secondary">{delta ?? caption}</p>
        )}
      </div>
    </Card>
  );
}
