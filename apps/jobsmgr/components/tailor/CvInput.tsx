'use client';

import { useState } from 'react';

import { parseCvFile } from '@/lib/api';
import { BLANK_CV_TEMPLATE, SAMPLE_CV } from '@/lib/cv-templates';

interface CvInputProps {
  savedCv?: string;
  onAnalyze: (cvText: string, jobListingId: string) => void;
  jobs: { id: string; title: string; company_name?: string }[];
  preselectedJobId?: string;
  loading: boolean;
  loadingLabel?: string;
}

export function CvInput({ savedCv, onAnalyze, jobs, preselectedJobId, loading, loadingLabel }: CvInputProps) {
  const [tab, setTab] = useState<'paste' | 'upload'>('paste');
  const [cvText, setCvText] = useState(savedCv ? '' : BLANK_CV_TEMPLATE);
  const [jobId, setJobId] = useState(preselectedJobId || '');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleUseSaved = () => {
    if (savedCv) {
      setCvText(savedCv);
      setTab('paste');
    }
  };

  const handleUseSample = () => {
    setCvText(SAMPLE_CV);
    setTab('paste');
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadError(null);

    try {
      const { text } = await parseCvFile(file);
      setCvText(text);
      setTab('paste');
    } catch (err: unknown) {
      const message = (err as { message?: string })?.message || 'Failed to parse file';
      setUploadError(message);
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  };

  const canAnalyze = cvText.trim().length > 50 && jobId;
  const lacksHeadings = cvText.trim().length > 50 && !cvText.includes('##');

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('paste')}
          aria-pressed={tab === 'paste'}
          className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
            tab === 'paste'
              ? 'bg-primary text-primary-foreground'
              : 'border border-border bg-surface text-text-secondary hover:bg-surface-raised hover:text-text-primary'
          }`}
        >
          Paste Text
        </button>
        <button
          type="button"
          onClick={() => setTab('upload')}
          aria-pressed={tab === 'upload'}
          className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
            tab === 'upload'
              ? 'bg-primary text-primary-foreground'
              : 'border border-border bg-surface text-text-secondary hover:bg-surface-raised hover:text-text-primary'
          }`}
        >
          Upload File
        </button>
        <button
          type="button"
          onClick={handleUseSample}
          className="rounded-md bg-primary-muted px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/15"
        >
          Try Sample CV
        </button>

        {savedCv ? (
          <button
            type="button"
            onClick={handleUseSaved}
            className="ml-auto rounded-md bg-primary-muted px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/15"
          >
            Use Saved CV
          </button>
        ) : null}
      </div>

      {tab === 'paste' ? (
        <textarea
          value={cvText}
          onChange={(event) => setCvText(event.target.value)}
          placeholder="Paste your CV in Markdown format..."
          aria-label="CV text"
          className="h-64 w-full resize-y rounded-lg border border-border bg-background p-4 font-mono text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
      ) : (
        <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-border bg-background">
          {uploading ? (
            <div className="text-center">
              <svg className="mx-auto mb-3 h-8 w-8 animate-spin text-primary" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <p className="text-sm text-text-secondary">Parsing file...</p>
            </div>
          ) : (
            <label className="cursor-pointer px-6 text-center">
              <div className="mb-3 text-text-tertiary">
                <svg className="mx-auto h-8 w-8" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M12 16V4m0 0L8 8m4-4l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 20h18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </div>
              <p className="mb-1 text-sm text-text-secondary">Drop a file or click to upload</p>
              <p className="text-xs text-text-tertiary">.docx, .pdf supported (text-based only)</p>
              <input type="file" accept=".docx,.pdf" onChange={handleFileUpload} className="hidden" aria-label="Upload CV file" />
              {uploadError ? <p className="mt-3 text-xs text-danger">{uploadError}</p> : null}
            </label>
          )}
        </div>
      )}

      {cvText.length > 0 ? (
        <p className="mt-1.5 text-right text-xs text-text-tertiary">{cvText.length.toLocaleString()} characters</p>
      ) : null}

      {lacksHeadings ? (
        <p className="mt-1.5 text-right text-xs text-warning">
          Tip: Adding headings like <code className="font-mono">## Experience</code> helps AI tailor your CV more accurately.
        </p>
      ) : null}

      <div className="mt-4">
        <label htmlFor="job-select" className="mb-1.5 block text-sm font-medium text-text-secondary">
          Target Job
        </label>
        <select
          id="job-select"
          value={jobId}
          onChange={(event) => setJobId(event.target.value)}
          className="w-full appearance-none rounded-md border border-border bg-background p-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        >
          <option value="">Select a job...</option>
          {jobs.map((job) => (
            <option key={job.id} value={job.id}>
              {job.title}
              {job.company_name ? ` at ${job.company_name}` : ''}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        onClick={() => {
          if (canAnalyze) onAnalyze(cvText, jobId);
        }}
        disabled={!canAnalyze || loading}
        aria-busy={loading}
        className="mt-4 w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? (
          <span className="flex items-center justify-center gap-2">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            {loadingLabel ?? 'Analyzing...'}
          </span>
        ) : (
          'Analyze & Tailor'
        )}
      </button>

      {!canAnalyze && cvText.trim().length > 0 && cvText.trim().length <= 50 ? (
        <p className="mt-2 text-center text-xs text-text-tertiary">CV text is too short. Please paste full CV content.</p>
      ) : null}
    </div>
  );
}
