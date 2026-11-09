import type { ReactNode } from 'react';

interface SectionHeadingProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}

export function SectionHeading({ title, subtitle, action }: SectionHeadingProps) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0">
        <div
          aria-hidden="true"
          className="mt-1 w-0.5 shrink-0 self-stretch rounded-full bg-gradient-to-b from-primary to-transparent"
        />
        <div className="min-w-0">
          <h2 className="font-serif text-xl leading-tight text-text-primary truncate">{title}</h2>
          {subtitle && (
            <p className="mt-0.5 text-xs text-text-secondary">{subtitle}</p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
