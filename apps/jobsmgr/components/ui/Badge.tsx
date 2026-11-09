import { cn } from '@/lib/utils';

interface BadgeProps {
  children: React.ReactNode;
  colorClass?: string;
  bgClass?: string;
  borderClass?: string;
  className?: string;
}

export function Badge({ children, colorClass, bgClass, borderClass, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
        colorClass || 'text-text-secondary',
        bgClass || 'bg-surface-raised',
        borderClass || 'border-border',
        className,
      )}
    >
      {children}
    </span>
  );
}
