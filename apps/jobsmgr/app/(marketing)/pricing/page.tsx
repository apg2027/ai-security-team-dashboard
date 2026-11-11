'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PricingCard } from '@/components/marketing/PricingCard';
import { FAQ } from '@/components/marketing/FAQ';
import { Reveal } from '@/components/marketing/Reveal';
import { Stagger } from '@/components/marketing/Stagger';
import { Badge } from '@/components/marketing/Badge';
import { useAuth } from '@/lib/auth';
import { apiFetch, getProfile } from '@/lib/api';
import { currencyFromCountry, currencyFromLocale } from '@/lib/money';

const FREE_FEATURES = [
  'LinkedIn + RemoteOK discovery',
  'Basic match scoring',
  '5 AI credits/month',
  'Limited scans per day',
  'View your shortlist',
];

const STARTER_FEATURES = [
  'LinkedIn + RemoteOK + Indeed',
  'Full match breakdown',
  '40 AI credits/month',
  'CV tailoring & cover letters',
  'Application pipeline',
];

const PRO_FEATURES = [
  'LinkedIn + RemoteOK + Indeed + Glassdoor',
  'Full match breakdown',
  '150 AI credits/month',
  'CV tailoring, cover letters, outreach',
  'Full application pipeline',
  'Chrome extension scoring',
  'Interview prep briefs',
];

const MAX_FEATURES = [
  'Everything in Pro',
  '500 AI credits/month',
  'Priority generation queue',
  'Priority support',
  'Best for active job searches',
];

const ANNUAL_PRICE: Record<string, number> = {
  starter: 150,
  pro: 390,
  pro_unlimited: 790,
};

type Cycle = 'monthly' | 'annual';

export default function PricingPage() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const [profileCountry, setProfileCountry] = useState<string | null>(null);
  const [cycle, setCycle] = useState<Cycle>('monthly');

  useEffect(() => {
    if (!isAuthenticated) {
      setProfileCountry(null);
      return;
    }

    getProfile()
      .then((profile) => setProfileCountry(profile.country ?? null))
      .catch(() => {
        setProfileCountry(null);
      });
  }, [isAuthenticated]);

  const pricingCurrency =
    currencyFromCountry(profileCountry ?? undefined) ||
    currencyFromLocale(typeof navigator !== 'undefined' ? navigator.language : undefined);

  const handleSelect = async (plan: string) => {
    if (plan === 'free') {
      router.push('/signup');
      return;
    }

    if (isAuthenticated) {
      const origin = window.location.origin;
      const data = await apiFetch<{ checkout_url: string }>('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          plan,
          cycle,
          success_url: `${origin}/settings/billing?upgraded=1`,
          cancel_url: `${origin}/pricing`,
        }),
      });

      window.location.href = data.checkout_url;
      return;
    }

    router.push(`/login?plan=${plan}&cycle=${cycle}`);
  };

  return (
    <div className="min-h-screen bg-background text-text-primary">
      <div className="mx-auto max-w-7xl px-6 py-16 sm:py-20">
        <Reveal>
          <div className="mx-auto max-w-3xl text-center">
            <Badge className="mb-4">
              <span className="h-2 w-2 rounded-full bg-primary" />
              Flexible billing
            </Badge>
            <h1 className="text-5xl font-semibold tracking-tight text-text-primary sm:text-6xl">
              Pick the plan that matches your job hunt.
            </h1>
            <p className="mt-5 text-lg leading-8 text-text-secondary">
              Start free, then unlock paid boards and higher AI limits when you need them. No hidden fees.
            </p>
          </div>
        </Reveal>

        <Reveal delay={0.08}>
          <div className="mt-10 flex justify-center">
            <div className="inline-flex rounded-full border border-border bg-surface p-1">
              <button
                type="button"
                aria-pressed={cycle === 'monthly'}
                onClick={() => setCycle('monthly')}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  cycle === 'monthly'
                    ? 'bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)]'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                aria-pressed={cycle === 'annual'}
                onClick={() => setCycle('annual')}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  cycle === 'annual'
                    ? 'bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)]'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                Annual <span className="ml-1 text-xs text-text-secondary">save ~2 months</span>
              </button>
            </div>
          </div>
        </Reveal>

        <Stagger className="mt-12 grid gap-6 md:grid-cols-2 xl:grid-cols-4" step={0.08}>
          <PricingCard
            name="Free"
            monthlyPrice={null}
            currency={pricingCurrency}
            country={profileCountry ?? undefined}
            priceText="Free"
            features={FREE_FEATURES}
            onSelect={() => handleSelect('free')}
            ctaLabel="Get started"
          />
          <PricingCard
            name="Starter"
            monthlyPrice={15}
            annualPrice={ANNUAL_PRICE.starter}
            cycle={cycle}
            currency={pricingCurrency}
            country={profileCountry ?? undefined}
            features={STARTER_FEATURES}
            onSelect={() => handleSelect('starter')}
            ctaLabel="Start Starter"
          />
          <PricingCard
            name="Pro"
            monthlyPrice={39}
            annualPrice={ANNUAL_PRICE.pro}
            cycle={cycle}
            currency={pricingCurrency}
            country={profileCountry ?? undefined}
            features={PRO_FEATURES}
            isPopular
            onSelect={() => handleSelect('pro')}
            ctaLabel="Start Pro"
          />
          <PricingCard
            name="Max"
            monthlyPrice={79}
            annualPrice={ANNUAL_PRICE.pro_unlimited}
            cycle={cycle}
            currency={pricingCurrency}
            country={profileCountry ?? undefined}
            features={MAX_FEATURES}
            onSelect={() => handleSelect('pro_unlimited')}
            ctaLabel="Start Max"
          />
        </Stagger>

        <Reveal delay={0.1}>
          <p className="mt-8 text-center text-sm text-text-secondary">
            {cycle === 'annual' ? 'Annual plans are billed once per year.' : 'Switch to annual to save ~2 months.'}
          </p>
        </Reveal>
      </div>

      <FAQ compact />
    </div>
  );
}
