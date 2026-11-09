'use client';

import React, { useState } from 'react';
import { getBackendOrigin } from '@/lib/api';

const BASE_URL = getBackendOrigin();

type State = 'idle' | 'down_text' | 'submitted';

export function FeedbackWidget({
  context,
  entityId,
}: {
  context: string;
  entityId: string;
}) {
  const [state, setState] = useState<State>('idle');
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(rating: 1 | -1, feedbackText?: string) {
    setLoading(true);
    try {
      await fetch(`${BASE_URL}/v1/feedback/submit`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context,
          entity_id: entityId,
          rating,
          feedback_text: feedbackText || undefined,
        }),
      });
    } finally {
      setLoading(false);
      setState('submitted');
    }
  }

  if (state === 'submitted') {
    return (
      <p className="text-xs text-text-tertiary" aria-live="polite">
        Thanks for your feedback!
      </p>
    );
  }

  if (state === 'down_text') {
    return (
      <div className="space-y-2">
        <textarea
          className="w-full text-xs bg-card border border-card-border rounded p-2 text-text-primary placeholder:text-text-tertiary resize-none focus:outline-none focus:border-primary"
          rows={2}
          placeholder="What seems off? (optional)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Feedback details"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => submit(-1, text)}
            className="text-xs px-3 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50"
          >
            Submit
          </button>
          <button
            type="button"
            onClick={() => setState('idle')}
            className="text-xs px-3 py-1 rounded text-text-tertiary hover:text-text-secondary"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-text-tertiary">Was this score helpful?</span>
      <button
        type="button"
        aria-label="Thumbs up"
        onClick={() => submit(1)}
        className="text-text-tertiary hover:text-success transition-colors"
      >
        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
          <path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 8.333A4 4 0 006 10.333z" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Thumbs down"
        onClick={() => setState('down_text')}
        className="text-text-tertiary hover:text-danger transition-colors"
      >
        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
          <path d="M18 9.5a1.5 1.5 0 11-3 0v-6a1.5 1.5 0 013 0v6zM14 9.667v-5.43a2 2 0 00-1.105-1.79l-.05-.025A4 4 0 0011.055 2H5.64a2 2 0 00-1.962 1.608l-1.2 6A2 2 0 004.44 12H8v4a2 2 0 002 2 1 1 0 001-1v-.667a4 4 0 01.8-2.4l1.4-1.866A4 4 0 0014 9.667z" />
        </svg>
      </button>
    </div>
  );
}
