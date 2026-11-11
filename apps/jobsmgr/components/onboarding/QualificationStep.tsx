'use client';
import { useState } from 'react';

const ROLES = [
  'Software Engineer',
  'Product Manager',
  'Designer',
  'Data / Analytics',
  'Operations',
  'Sales',
  'Marketing',
  'Finance',
  'HR / People',
  'Customer Success',
  'Other',
];
const SENIORITIES = [
  { label: 'Junior (0–2 yrs)', value: 'junior' },
  { label: 'Mid (3–5 yrs)', value: 'mid' },
  { label: 'Senior (6–10 yrs)', value: 'senior' },
  { label: 'Staff / Principal', value: 'staff' },
  { label: 'Manager / Lead', value: 'manager' },
];

interface QualificationValues {
  job_search_role: string;
  job_search_seniority: string;
  job_search_active: boolean;
}

export function QualificationStep({ onNext }: { onNext: (v: QualificationValues) => void }) {
  const [role, setRole] = useState('');
  const [seniority, setSeniority] = useState('');
  const [active, setActive] = useState(true);

  const canContinue = role && seniority;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-base font-semibold tracking-tight text-text-primary">What kind of work are you targeting?</p>
        <p className="mt-1 text-sm text-text-secondary">Choose the lane you want us to optimize for.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {ROLES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`rounded-full border px-3.5 py-2 text-sm font-medium transition-all ${
                role === r
                  ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                  : 'border-card-border bg-surface text-text-secondary hover:border-primary/40 hover:bg-card-hover hover:text-text-primary'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-base font-semibold tracking-tight text-text-primary">What seniority level?</p>
        <p className="mt-1 text-sm text-text-secondary">This helps tune the kind of roles we prioritize.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {SENIORITIES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => setSeniority(s.value)}
              className={`rounded-full border px-3.5 py-2 text-sm font-medium transition-all ${
                seniority === s.value
                  ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                  : 'border-card-border bg-surface text-text-secondary hover:border-primary/40 hover:bg-card-hover hover:text-text-primary'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between rounded-2xl border border-card-border/70 bg-surface/80 p-4 shadow-sm">
        <div>
          <p className="text-sm font-semibold text-text-primary">Actively job searching right now?</p>
          <p className="mt-0.5 text-xs text-text-tertiary">We can tune discovery for active searches or passive browsing.</p>
        </div>
        <button
          role="switch"
          aria-checked={active}
          type="button"
          onClick={() => setActive((v) => !v)}
          className={`relative h-6 w-11 rounded-full transition-colors ${active ? 'bg-primary' : 'bg-card-border'}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform shadow-sm ${
              active ? 'translate-x-5' : ''
            }`}
          />
        </button>
      </div>

      <button
        type="button"
        disabled={!canContinue}
        onClick={() => onNext({ job_search_role: role, job_search_seniority: seniority, job_search_active: active })}
        className="w-full rounded-xl bg-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-40"
      >
        Continue
      </button>
    </div>
  );
}
