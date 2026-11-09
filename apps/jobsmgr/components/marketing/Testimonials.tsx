import { Quote } from 'lucide-react';
import { Reveal } from './Reveal';
import { Stagger } from './Stagger';

const TESTIMONIALS = [
  {
    quote: 'The scoring cut out the noise. I could see what was worth a tailored application immediately.',
    name: 'Alicia M.',
    role: 'Product Designer',
  },
  {
    quote: 'The tailored CV and cover letter flow saved me a full evening every week.',
    name: 'David R.',
    role: 'Operations Lead',
  },
  {
    quote: 'I finally stopped juggling notes and spreadsheets. The pipeline view is the part I check first.',
    name: 'Priya S.',
    role: 'Career Switcher',
  },
];

export function Testimonials() {
  return (
    <section className="bg-background py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-6">
        <Reveal>
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">Early feedback</p>
            <h2 className="mt-4 text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              The part people notice first.
            </h2>
          </div>
        </Reveal>

        <Stagger className="mt-14 grid gap-6 md:grid-cols-3" step={0.08}>
          {TESTIMONIALS.map((item) => (
            <figure key={item.name} className="marketing-glass marketing-hover-lift rounded-[1.75rem] p-6 sm:p-8">
              <Quote className="h-5 w-5 text-primary" />
              <blockquote className="mt-5 text-base leading-7 text-text-primary">“{item.quote}”</blockquote>
              <figcaption className="mt-6">
                <p className="font-semibold text-text-primary">{item.name}</p>
                <p className="text-sm text-text-secondary">{item.role}</p>
              </figcaption>
            </figure>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
