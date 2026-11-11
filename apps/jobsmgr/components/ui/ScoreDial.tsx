'use client';

import { cn } from '@/lib/utils';

interface ScoreDialProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function ScoreDial({ score, size = 'md', className }: ScoreDialProps) {
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;

  const sizeMap = {
    sm: 'w-10 h-10',
    md: 'w-12 h-12',
    lg: 'w-16 h-16',
  };

  const getColor = (s: number) => {
    if (s >= 90) return 'text-primary';
    if (s >= 70) return 'text-success';
    if (s >= 40) return 'text-warning';
    return 'text-danger';
  };

  return (
    <div className={cn('relative flex items-center justify-center', sizeMap[size], className)}>
      <svg className="w-full h-full -rotate-90" viewBox="0 0 44 44">
        {/* Background circle */}
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          className="text-card-border"
        />
        {/* Progress circle */}
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className={cn('transition-all duration-1000 ease-out-expo', getColor(score))}
        />
      </svg>
      <span className={cn(
        'absolute font-bold tracking-tighter',
        size === 'sm' ? 'text-xs' : size === 'md' ? 'text-xs' : 'text-base'
      )}>
        {score}
      </span>
    </div>
  );
}