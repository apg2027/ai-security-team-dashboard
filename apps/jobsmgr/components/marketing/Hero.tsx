'use client';

import Link from 'next/link';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Badge } from './Badge';
import { buttonClasses } from './buttonClasses';
import { GradientText } from './GradientText';
import { ProductPreview } from './ProductPreview';
import { Reveal } from './Reveal';

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="marketing-grid absolute inset-0 -z-10 opacity-90" aria-hidden="true" />
      <div className="marketing-orb absolute right-[-6rem] top-[-5rem] h-72 w-72 -z-10" aria-hidden="true" />
      <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 py-20 lg:grid-cols-12 lg:py-28">
        <div className="lg:col-span-7">
          <Reveal>
            <Badge>
              <Sparkles className="h-3.5 w-3.5" />
              Open beta
            </Badge>
          </Reveal>

          <Reveal delay={0.05}>
            <h1 className="mt-6 max-w-3xl text-5xl font-semibold tracking-tight text-text-primary sm:text-6xl lg:text-7xl">
              Your job search, running on <GradientText>momentum</GradientText>.
            </h1>
          </Reveal>

          <Reveal delay={0.12}>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-text-secondary sm:text-xl">
              JobsMgr scans market signals, scores roles against your profile, and generates tailored materials so you
              move faster with less guesswork.
            </p>
          </Reveal>

          <Reveal delay={0.18}>
            <div className="mt-10 flex flex-col gap-3 sm:flex-row">
              <Link href="/login" className={buttonClasses('primary', 'lg')}>
                Get started free
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/pricing" className={buttonClasses('secondary', 'lg')}>
                View pricing
              </Link>
            </div>
          </Reveal>

          <Reveal delay={0.24}>
            <div className="mt-10 grid max-w-2xl gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-border bg-surface/90 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Fit score</p>
                <p className="mt-2 text-2xl font-semibold text-text-primary">94</p>
                <p className="mt-1 text-sm text-text-secondary">See the strongest match first.</p>
              </div>
              <div className="rounded-2xl border border-border bg-surface/90 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Jobs tracked</p>
                <p className="mt-2 text-2xl font-semibold text-text-primary">148</p>
                <p className="mt-1 text-sm text-text-secondary">Keep every application in view.</p>
              </div>
              <div className="rounded-2xl border border-border bg-surface/90 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Ready next step</p>
                <p className="mt-2 text-2xl font-semibold text-text-primary">Apply</p>
                <p className="mt-1 text-sm text-text-secondary">Tailored packet already prepared.</p>
              </div>
            </div>
          </Reveal>
        </div>

        <div className="lg:col-span-5">
          <Reveal delay={0.1}>
            <ProductPreview />
          </Reveal>
        </div>
      </div>
    </section>
  );
}
