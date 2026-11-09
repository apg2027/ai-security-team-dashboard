import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

type CardVariant = 'flat' | 'raised' | 'glow';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  hover?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  variant?: CardVariant;
}

const paddingStyles = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
};

const variantStyles: Record<CardVariant, string> = {
  flat: '[background:var(--card-bg)] backdrop-blur-md border-border shadow-card',
  raised: '[background:var(--card-bg)] backdrop-blur-md border-border shadow-raised',
  glow: 'bg-surface-raised/60 backdrop-blur-md border-primary/30 shadow-[0_0_24px_var(--accent-muted)]',
};

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { className, hover = false, padding = 'md', variant = 'flat', children, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cn(
        'border rounded-xl transition-all duration-300 ease-out-expo',
        variantStyles[variant],
        hover && 'hover:-translate-y-0.5 hover:shadow-floating hover:border-primary/40 cursor-pointer',
        paddingStyles[padding],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
});
