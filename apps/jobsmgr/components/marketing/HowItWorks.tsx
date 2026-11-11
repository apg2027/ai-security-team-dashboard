import { Reveal } from './Reveal';
import { Stagger } from './Stagger';
import { Search, SlidersHorizontal, Send } from 'lucide-react';

const STEPS = [
  {
    step: '01',
    title: 'Scan',
    desc: 'Monitor relevant boards daily based on role targets and location.',
    icon: Search,
  },
  {
    step: '02',
    title: 'Score',
    desc: 'Rank each role against your profile, experience, and preferences.',
    icon: SlidersHorizontal,
  },
  {
    step: '03',
    title: 'Generate',
    desc: 'Create tailored CVs, cover letters, and outreach in one click.',
    icon: Send,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="border-t border-border bg-surface py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-6">
        <Reveal>
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">The workflow</p>
            <h2 className="mt-4 text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Built for speed.
            </h2>
            <p className="mt-4 text-lg text-text-secondary">
              A simple three-step loop that keeps your search moving without adding clutter.
            </p>
          </div>
        </Reveal>

        <Stagger className="mt-14 grid gap-6 md:grid-cols-3" step={0.08}>
          {STEPS.map((item) => (
            <article key={item.step} className="marketing-glass marketing-hover-lift rounded-[1.75rem] p-6 sm:p-8">
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)]">
                  <item.icon className="h-5 w-5" />
                </div>
                <span className="text-sm font-semibold text-text-tertiary">{item.step}</span>
              </div>
              <h3 className="mt-6 text-2xl font-semibold tracking-tight text-text-primary">{item.title}</h3>
              <p className="mt-3 text-sm leading-7 text-text-secondary">{item.desc}</p>
            </article>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
