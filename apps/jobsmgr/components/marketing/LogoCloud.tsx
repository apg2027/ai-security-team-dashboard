import { Badge } from './Badge';
import { Reveal } from './Reveal';
import { BriefcaseBusiness, Search, Sparkles, Layers3 } from 'lucide-react';

const SOURCES = [
  { label: 'LinkedIn', icon: Search },
  { label: 'RemoteOK', icon: Layers3 },
  { label: 'Indeed', icon: BriefcaseBusiness },
  { label: 'Glassdoor', icon: Sparkles },
];

export function LogoCloud() {
  return (
    <section className="border-y border-border bg-surface/60">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <Reveal>
          <p className="text-center text-sm text-text-secondary">
            Coverage across the boards and signals job seekers already use.
          </p>
        </Reveal>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {SOURCES.map((source, index) => (
            <Reveal key={source.label} delay={index * 0.05}>
              <Badge className="px-4 py-2 text-[10px] tracking-[0.22em]">
                <source.icon className="h-3.5 w-3.5" />
                {source.label}
              </Badge>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
