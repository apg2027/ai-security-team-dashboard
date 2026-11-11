'use client';

import { useState, type FormEvent } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import { getBackendOrigin } from '@/lib/api';
import { buttonClasses } from './buttonClasses';
import { cn } from '@/lib/utils';

export function WaitlistForm({ source = 'landing_page' }: { source?: string }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'dupe'>('idle');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState('loading');

    try {
      const response = await fetch(`${getBackendOrigin()}/api/jobsmgr/v1/waitlist/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, source }),
      });
      const data = await response.json();
      setState(data.joined ? 'done' : 'dupe');
    } catch {
      setState('idle');
    }
  }

  if (state === 'done') {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-success">
        <Check className="h-4 w-4" />
        You&apos;re on the list. We&apos;ll email you when early access opens.
      </p>
    );
  }

  if (state === 'dupe') {
    return <p className="text-sm text-text-secondary">You&apos;re already registered. We&apos;ll be in touch.</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
      <label className="sr-only" htmlFor={`waitlist-email-${source}`}>
        Email address
      </label>
      <input
        id={`waitlist-email-${source}`}
        type="email"
        required
        placeholder="your@email.com"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="marketing-focus-ring min-w-0 flex-1 rounded-full border border-border bg-surface px-4 py-3 text-sm text-text-primary placeholder:text-text-tertiary"
      />
      <button type="submit" disabled={state === 'loading'} className={cn(buttonClasses('primary', 'md'), 'sm:w-auto')}>
        {state === 'loading' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : 'Join waitlist'}
      </button>
    </form>
  );
}
