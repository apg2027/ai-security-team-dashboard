'use client';

import Image from 'next/image';
import { useState, useRef, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { parseCV, type ParsedProfile } from '@/lib/api';
import type { UserProfile } from '@/lib/types';
import { withBasePath } from '@/lib/paths';

const LINKEDIN_RE = /^https:\/\/(www\.)?linkedin\.com\/in\/.+/i;
const MAX_BYTES = 5 * 1024 * 1024;
const LOADING_MESSAGES_KEYS = ['importing', 'analyzing', 'extracting', 'structuring'] as const;
const PROFILE_FIELD_LABELS = [
  { key: 'full_name', label: 'full name' },
  { key: 'location', label: 'location' },
  { key: 'current_title', label: 'current title' },
  { key: 'current_company', label: 'current company' },
  { key: 'portfolio_url', label: 'portfolio URL' },
  { key: 'skills', label: 'skills' },
  { key: 'experience_years', label: 'years of experience' },
] as const;

type UploadFieldSummary = {
  imported: string[];
  missing: string[];
};

export function UploadStep({
  onComplete,
  onBack,
}: {
  onComplete: (data: Partial<UserProfile> & { _uploadConfidence?: 'high' | 'low' | 'failed'; _uploadMessage?: string; _uploadFields?: UploadFieldSummary; _uploadSource?: 'file' | 'linkedin' }) => void;
  onBack: () => void;
}) {
  const t = useTranslations('onboarding.upload');
  const fileRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMsgIdx, setLoadingMsgIdx] = useState(0);
  const [fileError, setFileError] = useState('');
  const [linkedInUrl, setLinkedInUrl] = useState('');
  const [linkedInError, setLinkedInError] = useState('');
  const [shakeFile, setShakeFile] = useState(false);
  const [shakeLinkedIn, setShakeLinkedIn] = useState(false);

  const mountedRef = useRef(true);
  const cycleIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (cycleIntervalRef.current) clearInterval(cycleIntervalRef.current);
    };
  }, []);

  const startLoadingCycle = useCallback(() => {
    setLoadingMsgIdx(0);
    const id = setInterval(() => {
      setLoadingMsgIdx((i) => (i + 1) % LOADING_MESSAGES_KEYS.length);
    }, 2000);
    cycleIntervalRef.current = id;
    return id;
  }, []);

  function shake(type: 'file' | 'linkedin') {
    if (type === 'file') { setShakeFile(true); setTimeout(() => setShakeFile(false), 500); }
    else { setShakeLinkedIn(true); setTimeout(() => setShakeLinkedIn(false), 500); }
  }

  function beginRequest(): boolean {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    setLoading(true);
    startLoadingCycle();
    return true;
  }

  function endRequest() {
    inFlightRef.current = false;
  }

  function mapParsed(p: ParsedProfile): Partial<UserProfile> {
    return {
      full_name: p.full_name ?? undefined,
      location: p.location ?? undefined,
      current_title: p.current_title ?? undefined,
      current_company: p.current_company ?? undefined,
      linkedin_url: p.linkedin_url ?? undefined,
      portfolio_url: p.portfolio_url ?? undefined,
      skills: p.skills,
      ...(p.experience_years != null ? { experience_years: p.experience_years } : {}),
      target_roles: p.target_roles,
      summary: p.summary ?? undefined,
      base_cv_markdown: p.base_cv_markdown ?? undefined,
    };
  }

  function summarizeFields(p: ParsedProfile): UploadFieldSummary {
    const imported: string[] = [];
    const missing: string[] = [];
    for (const field of PROFILE_FIELD_LABELS) {
      const value = p[field.key as keyof ParsedProfile];
      const filled = Array.isArray(value) ? value.length > 0 : value != null && value !== '';
      (filled ? imported : missing).push(field.label);
    }
    return { imported, missing };
  }

  function handleParsedFailure(source: 'file' | 'linkedin', message?: string) {
    const fallback =
      source === 'linkedin'
        ? "Couldn't import LinkedIn right now. Please fill in manually below."
        : 'Upload failed — please fill in manually below.';

    if (source === 'file') setFileError(message || fallback);
    else setLinkedInError(message || fallback);
  }

  async function handleFile(file: File) {
    setFileError('');
    if (file.size > MAX_BYTES) {
      setFileError(t('fileTooLarge'));
      shake('file');
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext !== 'pdf' && ext !== 'docx') {
      setFileError(t('fileWrongType'));
      shake('file');
      return;
    }
    if (!beginRequest()) return;
    try {
      const result = await parseCV({ type: 'file', file });
      if (result.confidence === 'failed') {
        if (mountedRef.current) {
          handleParsedFailure('file', result.message);
          shake('file');
        }
        onComplete({ _uploadConfidence: 'failed', _uploadMessage: result.message });
        return;
      }
      onComplete({ ...mapParsed(result), _uploadFields: summarizeFields(result), _uploadSource: 'file' });
    } catch (err: unknown) {
      const e = err as { message?: string; status?: number };
      if (mountedRef.current) {
        const message =
          e?.status === 429
            ? 'Too many upload attempts. Please try again later or fill in manually below.'
            : e?.message || 'Upload failed — please fill in manually below.';
        setFileError(message);
        shake('file');
      }
      onComplete({
        _uploadConfidence: 'failed',
        _uploadMessage:
          (e?.status === 429
            ? 'Too many upload attempts. Please try again later or fill in manually below.'
            : e?.message) || 'Upload failed — please fill in manually below.',
      });
    } finally {
      if (cycleIntervalRef.current) clearInterval(cycleIntervalRef.current);
      endRequest();
      if (mountedRef.current) setLoading(false);
    }
  }

  async function handleLinkedIn() {
    setLinkedInError('');
    if (!LINKEDIN_RE.test(linkedInUrl)) {
      setLinkedInError('Please enter a valid linkedin.com/in/... URL');
      shake('linkedin');
      return;
    }
    if (!beginRequest()) return;
    try {
      const result = await parseCV({ type: 'linkedin', url: linkedInUrl });
      if (result.confidence === 'failed') {
        if (mountedRef.current) {
          handleParsedFailure('linkedin', result.message);
          shake('linkedin');
        }
        onComplete({ _uploadConfidence: 'failed', _uploadMessage: result.message });
        return;
      }
      onComplete({ ...mapParsed(result), _uploadFields: summarizeFields(result), _uploadSource: 'linkedin' });
    } catch (err: unknown) {
      const e = err as { message?: string; status?: number };
      if (mountedRef.current) {
        const message =
          e?.status === 404
            ? 'LinkedIn import is currently disabled on the backend. Please fill in manually below.'
            : e?.status === 429
              ? 'Too many upload attempts. Please try again later or fill in manually below.'
              : e?.message || "Couldn't import LinkedIn right now. Please fill in manually below.";
        setLinkedInError(message);
        shake('linkedin');
      }
      onComplete({
        _uploadConfidence: 'failed',
        _uploadMessage:
          e?.status === 404
            ? 'LinkedIn import is currently disabled on the backend. Please fill in manually below.'
            : e?.status === 429
              ? 'Too many upload attempts. Please try again later or fill in manually below.'
              : e?.message || "Couldn't import LinkedIn right now. Please fill in manually below.",
      });
    } finally {
      if (cycleIntervalRef.current) clearInterval(cycleIntervalRef.current);
      endRequest();
      if (mountedRef.current) setLoading(false);
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center space-y-4 py-8">
        <div className="relative mb-2 h-32 w-full overflow-hidden rounded-2xl border border-card-border/70 shadow-sm">
          <Image src={withBasePath('/images/onboarding-cv-upload.jpg')} alt="AI scanning your CV" fill className="object-cover" />
          <div className="absolute inset-0 bg-gradient-to-br from-background/40 via-background/10 to-primary/20" />
          <motion.div
            className="absolute inset-x-0 h-0.5 bg-gradient-to-r from-primary via-primary-hover to-success shadow-[0_0_8px_2px_rgba(168,85,247,0.6)]"
            animate={{ top: ['10%', '90%', '10%'] }}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>
        <motion.div
          className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent"
          animate={{ rotate: 360 }}
          transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }}
        />
        <div className="h-6 overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.p
              key={loadingMsgIdx}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
              className="text-sm text-text-secondary text-center"
            >
              {t(LOADING_MESSAGES_KEYS[loadingMsgIdx])}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-text-primary">{t('title')}</h2>
        <p className="mt-1.5 text-base text-text-secondary">{t('subtitle')}</p>
      </div>

      <div className="space-y-4">
        <motion.div
          animate={shakeFile ? { x: [-10, 10, -8, 8, -4, 4, 0] } : { x: 0 }}
          transition={{ duration: 0.4 }}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileRef.current?.click()}
          className={`
            relative cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-colors duration-200
            ${isDragging
              ? 'border-primary bg-primary/5'
              : 'border-card-border hover:border-primary/50 hover:bg-card-hover'
            }
          `}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleFile(f);
            }}
          />
          <svg className="mx-auto mb-3 h-8 w-8 text-text-tertiary" viewBox="0 0 24 24" fill="none">
            <path d="M12 15V3m0 0L8 7m4-4l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 15v4a2 2 0 002 2h14a2 2 0 002-2v-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <p className="text-sm font-semibold text-text-primary">{t('dropzone')}</p>
          <p className="text-xs text-text-tertiary mt-1">{t('dropzoneHint')}</p>
          <span className="mt-3 inline-block text-xs font-medium text-primary hover:underline">{t('browse')}</span>
        </motion.div>

        {fileError && (
          <p className="text-xs text-danger">{fileError}</p>
        )}

        <div className="space-y-2">
          <p className="text-xs font-medium text-text-tertiary text-center">{t('orLinkedIn')}</p>
          <motion.div
            animate={shakeLinkedIn ? { x: [-10, 10, -8, 8, -4, 4, 0] } : { x: 0 }}
            transition={{ duration: 0.4 }}
            className="flex gap-2"
          >
            <input
              type="url"
              value={linkedInUrl}
              onChange={(e) => { setLinkedInUrl(e.target.value); setLinkedInError(''); }}
              placeholder={t('linkedInPlaceholder')}
              disabled={loading}
              className="flex-1 rounded-xl border border-card-border bg-surface px-3.5 py-2.5 text-sm text-text-primary shadow-sm outline-none transition-all placeholder:text-text-tertiary focus:border-primary focus:ring-2 focus:ring-primary/20"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleLinkedIn();
                }
              }}
            />
            <Button
              onClick={handleLinkedIn}
              type="button"
              disabled={!LINKEDIN_RE.test(linkedInUrl) || loading}
              size="md"
            >
              {t('importLinkedIn')}
            </Button>
          </motion.div>
          {linkedInError && <p className="text-xs text-danger">{linkedInError}</p>}
        </div>
      </div>

      <div className="flex items-center justify-between pt-1">
        <button
          onClick={onBack}
          className="flex items-center gap-1 text-xs text-text-tertiary transition-colors hover:text-text-secondary"
        >
          <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none">
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t('back')}
        </button>
        <button
          onClick={() => onComplete({})}
          className="text-xs text-text-tertiary transition-colors hover:text-text-secondary"
        >
          {t('skipManual')}
        </button>
      </div>
    </div>
  );
}
