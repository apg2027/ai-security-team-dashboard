import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { WaitlistForm } from './WaitlistForm';
import { buttonClasses } from './buttonClasses';
import { Reveal } from './Reveal';

export function CTASection() {
  return (
    <section className="border-t border-border bg-background py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-6">
        <Reveal>
          <div className="marketing-glass-strong rounded-[2rem] p-8 sm:p-10">
            <div className="grid gap-8 lg:grid-cols-[1.3fr_0.9fr] lg:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">Ready to move faster?</p>
                <h2 className="mt-4 text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl">
                  Keep momentum going.
                </h2>
                <p className="mt-4 max-w-2xl text-lg leading-8 text-text-secondary">
                  Track applications, tailor materials, and stay focused on the roles that matter most.
                </p>
                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <Link href="/login" className={buttonClasses('primary', 'lg')}>
                    Get started free
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link href="/pricing" className={buttonClasses('secondary', 'lg')}>
                    See pricing
                  </Link>
                </div>
              </div>

              <div className="rounded-[1.5rem] border border-border bg-surface/90 p-5">
                <p className="text-sm font-semibold text-text-primary">Join the waitlist</p>
                <p className="mt-2 text-sm text-text-secondary">Get an email when the next release window opens.</p>
                <div className="mt-4">
                  <WaitlistForm source="cta_section" />
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
