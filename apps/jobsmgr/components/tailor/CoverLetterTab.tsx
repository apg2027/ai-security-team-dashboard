'use client';

interface CoverLetterTabProps {
  body: string;
  loading: boolean;
  onChange: (text: string) => void;
  onRegenerate: () => void;
  hasApprovedSections: boolean;
}

export function CoverLetterTab({
  body,
  loading,
  onChange,
  onRegenerate,
  hasApprovedSections,
}: CoverLetterTabProps) {
  return (
    <div className="bg-surface border border-border rounded-xl p-5">
      <div className="flex items-center justify-between mb-3 gap-3">
        <div>
          <h3 className="text-base font-semibold text-text-primary">Cover Letter</h3>
          <p className="text-xs text-text-tertiary mt-0.5">
            Auto-generated from your CV and the job description. Edit freely.
          </p>
        </div>

        {hasApprovedSections && (
          <button
            type="button"
            onClick={onRegenerate}
            disabled={loading}
            className="flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-600/20 text-purple-400 hover:bg-purple-600/30 border border-purple-700/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? (
              <span className="flex items-center gap-1.5">
                <svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Regenerating...
              </span>
            ) : (
              'Regenerate with approved CV'
            )}
          </button>
        )}
      </div>

      {/* Warning when approved sections exist but cover letter was generated before edits */}
      {hasApprovedSections && !loading && body && (
        <div className="flex items-start gap-2 text-xs text-amber-400 bg-amber-900/20 border border-amber-700/30 rounded-lg p-2.5 mb-3" role="alert">
          <svg className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 3a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 018 4zm0 8a1 1 0 110-2 1 1 0 010 2z" />
          </svg>
          <span>
            Your cover letter was generated before CV edits. Regenerate to reflect your approved sections.
          </span>
        </div>
      )}

      {loading ? (
        <div className="h-64 bg-background border border-border rounded-lg animate-pulse" aria-label="Cover letter loading" />
      ) : (
        <textarea
          value={body}
          onChange={(e) => onChange(e.target.value)}
          className="w-full h-64 bg-background border border-border rounded-lg p-4 text-text-primary text-sm resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-purple-500 placeholder:text-text-tertiary"
          placeholder="Cover letter will appear here after analysis..."
          aria-label="Cover letter content"
        />
      )}

      {body && !loading && (
        <p className="mt-1.5 text-xs text-text-tertiary text-right">
          {body.length.toLocaleString()} characters
        </p>
      )}
    </div>
  );
}
