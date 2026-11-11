import { cn } from '@/lib/utils';

export type MarketingButtonVariant = 'primary' | 'secondary' | 'ghost';
export type MarketingButtonSize = 'sm' | 'md' | 'lg';

export function buttonClasses(
  variant: MarketingButtonVariant = 'primary',
  size: MarketingButtonSize = 'md',
  className?: string,
): string {
  const variants: Record<MarketingButtonVariant, string> = {
    primary:
      'marketing-sheen bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)] shadow-[var(--glow)] hover:shadow-[0_16px_48px_rgba(15,23,42,0.16),var(--glow)]',
    secondary:
      'bg-surface text-text-primary border border-border hover:bg-surface-raised hover:border-primary/30',
    ghost:
      'bg-transparent text-text-secondary hover:bg-surface-raised hover:text-text-primary',
  };

  const sizes: Record<MarketingButtonSize, string> = {
    sm: 'px-3.5 py-2 text-sm rounded-full',
    md: 'px-5 py-2.5 text-sm rounded-full',
    lg: 'px-6 py-3 text-base rounded-full',
  };

  return cn(
    'inline-flex items-center justify-center gap-2 font-semibold transition-all duration-200 active:translate-y-px',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
    'disabled:pointer-events-none disabled:opacity-50',
    variants[variant],
    sizes[size],
    className,
  );
}
