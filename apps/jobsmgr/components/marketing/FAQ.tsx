import { ChevronDown } from 'lucide-react';
import { Reveal } from './Reveal';

const ITEMS = [
  {
    question: 'How does JobsMgr help me move faster?',
    answer:
      'It scans the roles that match your profile, scores them, and lets you generate tailored application material without bouncing between tools.',
  },
  {
    question: 'Does the site work in both light and dark mode?',
    answer:
      'Yes. The revamp is built on theme tokens so the new glass, gradient, and ring treatments stay legible in both modes.',
  },
  {
    question: 'Can I still use the existing funnels?',
    answer:
      'Yes. Login, pricing checkout, waitlist, and the `/jobs` flow remain intact.',
  },
  {
    question: 'Is the motion optional?',
    answer:
      'Yes. Animations are treated as progressive enhancement and fall back to static layouts when reduced motion is enabled.',
  },
];

interface FAQProps {
  compact?: boolean;
}

export function FAQ({ compact = false }: FAQProps) {
  const items = compact ? ITEMS.slice(0, 3) : ITEMS;

  return (
    <section className="border-t border-border bg-surface py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-6">
        <Reveal>
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">FAQ</p>
            <h2 className="mt-4 text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Questions, answered.
            </h2>
          </div>
        </Reveal>

        <div className="mt-12 space-y-4">
          {items.map((item) => (
            <details key={item.question} className="group marketing-glass rounded-[1.4rem] p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left">
                <span className="text-base font-semibold text-text-primary">{item.question}</span>
                <ChevronDown className="h-5 w-5 shrink-0 text-text-tertiary transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-4 pr-8 text-sm leading-7 text-text-secondary">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
