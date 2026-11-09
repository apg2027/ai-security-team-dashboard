import { Reveal } from './Reveal';
import { Stagger } from './Stagger';
import { Search, SlidersHorizontal, FilePenLine, CircleCheckBig } from 'lucide-react';
import { cn } from '@/lib/utils';

const FEATURES = [
  {
    title: 'Fewer dead ends.',
    desc: 'Filter out low-fit roles before they clutter your shortlist.',
    icon: Search,
  },
  {
    title: 'One resume, every job.',
    desc: 'Upload one base CV and generate tailored versions for each role.',
    icon: FilePenLine,
  },
  {
    title: 'Applications stay tracked.',
    desc: 'Keep every application, reminder, and response in one place.',
    icon: CircleCheckBig,
  },
  {
    title: 'Resume-first setup.',
    desc: 'Skip long forms. Upload your CV and start scouting fast.',
    icon: SlidersHorizontal,
  },
];

export function BentoFeatures() {
  return (
    <section id="features" className="bg-background py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-6">
        <Reveal>
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">The power</p>
            <h2 className="mt-4 text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Your career, supercharged.
            </h2>
            <p className="mt-4 text-lg text-text-secondary">
              A cleaner way to scan, score, and act on roles without losing momentum.
            </p>
          </div>
        </Reveal>

        <Stagger className="mt-14 grid gap-6 md:grid-cols-2" step={0.07}>
          {FEATURES.map((feature, index) => (
            <article
              key={feature.title}
              className={cn(
                'marketing-glass marketing-hover-lift rounded-[1.75rem] p-6 sm:p-8',
                index === 0 || index === 3 ? 'md:col-span-1' : '',
              )}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface-raised text-primary">
                <feature.icon className="h-5 w-5" />
              </div>
              <h3 className="mt-6 text-2xl font-semibold tracking-tight text-text-primary">{feature.title}</h3>
              <p className="mt-3 max-w-md text-sm leading-7 text-text-secondary">{feature.desc}</p>
            </article>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
