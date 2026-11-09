'use client';

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownEditorProps {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
}

export function MarkdownEditor({ value, onChange, rows = 16, placeholder }: MarkdownEditorProps) {
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');

  return (
    <div className="border border-card-border rounded-md overflow-hidden bg-card">
      {/* Tab bar */}
      <div className="flex items-center gap-0 border-b border-card-border bg-background/50">
        <button
          type="button"
          onClick={() => setTab('edit')}
          className={`px-4 py-2 text-xs font-medium transition-colors relative ${
            tab === 'edit'
              ? 'text-text-primary'
              : 'text-text-tertiary hover:text-text-secondary'
          }`}
        >
          Edit
          {tab === 'edit' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-full" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab('preview')}
          className={`px-4 py-2 text-xs font-medium transition-colors relative ${
            tab === 'preview'
              ? 'text-text-primary'
              : 'text-text-tertiary hover:text-text-secondary'
          }`}
        >
          Preview
          {tab === 'preview' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-full" />
          )}
        </button>

        {value && (
          <span className="ml-auto pr-3 text-xs text-text-tertiary tabular-nums">
            {value.split('\n').length} lines
          </span>
        )}
      </div>

      {/* Content */}
      {tab === 'edit' ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          placeholder={placeholder}
          className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-tertiary px-4 py-3 font-mono focus:outline-none resize-y"
          spellCheck={false}
        />
      ) : (
        <div
          className="px-4 py-3 prose-dark overflow-auto"
          style={{ minHeight: `${rows * 1.25}rem` }}
        >
          {value ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
          ) : (
            <p className="text-xs text-text-tertiary italic">Nothing to preview</p>
          )}
        </div>
      )}
    </div>
  );
}
