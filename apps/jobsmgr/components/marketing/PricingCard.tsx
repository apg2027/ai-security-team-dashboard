'use client';

import { CheckCircle2 } from 'lucide-react';
import { useLocale } from '@/lib/locale';
import { currencyFromCountry, currencyFromLocale, formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { buttonClasses } from './buttonClasses';

interface PricingCardProps {
  name: string;
  monthlyPrice: number | null;
  annualPrice?: number | null;
  cycle?: 'monthly' | 'annual';
  currency?: string;
  country?: string;
  priceText?: string;
  features: string[];
  isPopular?: boolean;
  onSelect: () => void;
  ctaLabel?: string;
}

export function PricingCard({
  name,
  monthlyPrice,
  annualPrice = null,
  cycle = 'monthly',
  currency,
  country,
  priceText,
  features,
  isPopular = false,
  onSelect,
  ctaLabel = 'Get started',
}: PricingCardProps) {
  const { locale } = useLocale();
  const browserLocale = typeof navigator !== 'undefined' ? navigator.language : undefined;
  const resolvedCurrency =
    currency || (country ? currencyFromCountry(country) : '') || currencyFromLocale(locale || browserLocale);
  const fmtLocale = locale || browserLocale || 'en-GB';
  const showAnnual = cycle === 'annual' && annualPrice != null && annualPrice > 0;
  const annualMonthly = showAnnual ? Math.round((annualPrice as number) / 12) : null;
  const annualSavingsPct =
    showAnnual && monthlyPrice ? Math.round((1 - (annualPrice as number) / (monthlyPrice * 12)) * 100) : 0;

  return (
    <article
      className={cn(
        'marketing-glass marketing-hover-lift flex h-full flex-col rounded-[1.75rem] p-6 sm:p-7',
        isPopular && 'border-primary/30 bg-[linear-gradient(180deg,var(--glass-bg),color-mix(in_srgb,var(--glass-bg)_75%,transparent))]',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold tracking-tight text-text-primary">{name}</h3>
        {isPopular ? (
          <span className="rounded-full bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[color:var(--text-on-accent)]">
            Most Popular
          </span>
        ) : null}
      </div>

      <div className="mt-6">
        {priceText ? (
          <span className="text-4xl font-semibold tracking-tight text-text-primary">{priceText}</span>
        ) : (
          <div className="flex items-end gap-2">
            <span className="text-4xl font-semibold tracking-tight text-text-primary">
              {formatMoney(showAnnual ? (annualMonthly as number) : (monthlyPrice ?? 0), resolvedCurrency, fmtLocale)}
            </span>
            <span className="pb-1 text-sm text-text-secondary">/mo</span>
          </div>
        )}

        {!priceText && showAnnual ? (
          <p className="mt-2 text-xs text-text-tertiary">
            Billed annually at {formatMoney(annualPrice as number, resolvedCurrency, fmtLocale)}/yr
            {annualSavingsPct > 0 ? ` · save ${annualSavingsPct}%` : ''}
          </p>
        ) : null}
      </div>

      <ul className="mt-6 space-y-3">
        {features.map((feature) => (
          <li key={feature} className="flex items-start gap-2 text-sm text-text-secondary">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <button type="button" onClick={onSelect} className={cn('mt-6 w-full', buttonClasses(isPopular ? 'primary' : 'secondary', 'md'))}>
        {ctaLabel}
      </button>
    </article>
  );
}
