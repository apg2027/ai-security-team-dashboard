'use client';

import { useState, useCallback } from 'react';
import type { TailorExecuteResult, MetricsPrompt, SectionEdit } from '@/lib/types';
import { tailorAnalyze, tailorExecute, tailorCoverLetter, tailorExport, tailorFinalize, createShare } from '@/lib/api';

export type TailorPhase = 'setup' | 'intercepting' | 'review' | 'finalize';
export type LoadingMessage = 'keywords' | 'gaps' | 'drafting' | null;
export type CardStatus = 'pending' | 'accepted' | 'rejected' | 'edited';

export interface CardState {
  edit: SectionEdit;
  status: CardStatus;
  manualText?: string;
}

export interface TailorSessionState {
  material_id: string | null;
  prompts: MetricsPrompt[];
  user_metrics: Record<string, string>;
}

export function useTailor() {
  const [phase, setPhase] = useState<TailorPhase>('setup');
  const [loadingMessage, setLoadingMessage] = useState<LoadingMessage>(null);
  const [error, setError] = useState<string | null>(null);
  const [interceptLoading, setInterceptLoading] = useState(false);

  const [tailorResult, setTailorResult] = useState<TailorExecuteResult | null>(null);
  const [cardStates, setCardStates] = useState<CardState[]>([]);
  const [session, setSession] = useState<TailorSessionState>({
    material_id: null,
    prompts: [],
    user_metrics: {},
  });

  const [coverLetter, setCoverLetter] = useState<{ body: string; tone: string; key_points: string[] } | null>(null);
  const [coverLetterLoading, setCoverLetterLoading] = useState(false);
  const [coverLetterText, setCoverLetterText] = useState('');
  const [originalCvText, setOriginalCvText] = useState('');
  const [selectedJobId, setSelectedJobId] = useState('');
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  const analyze = useCallback(async (cvText: string, jobListingId: string) => {
    setError(null);
    setOriginalCvText(cvText);
    setSelectedJobId(jobListingId);
    setLoadingMessage('keywords');

    try {
      const analyzeResult = await tailorAnalyze(cvText, jobListingId);
      setSession({ material_id: analyzeResult.material_id, prompts: analyzeResult.metrics_prompts, user_metrics: {} });

      if (analyzeResult.metrics_prompts.length > 0) {
        // Show intercept modal
        setLoadingMessage(null);
        setPhase('intercepting');
      } else {
        // Skip modal — go straight to execute
        setLoadingMessage('drafting');
        await _execute(analyzeResult.material_id, {}, jobListingId, cvText);
      }
    } catch (err: unknown) {
      const message = (err as { message?: string })?.message ?? 'Analysis failed';
      setError(message);
      setLoadingMessage(null);
    }
  }, []);

  const submitMetrics = useCallback(async (userMetrics: Record<string, string>) => {
    if (!session.material_id) return;
    setInterceptLoading(true);
    setLoadingMessage('drafting');

    try {
      await _execute(session.material_id, userMetrics, selectedJobId, originalCvText);
    } finally {
      setInterceptLoading(false);
    }
  }, [session.material_id, selectedJobId, originalCvText]);

  async function _execute(
    materialId: string,
    userMetrics: Record<string, string>,
    jobListingId: string,
    cvText: string,
  ) {
    try {
      const executeResult = await tailorExecute(materialId, userMetrics);
      setTailorResult(executeResult);
      setCardStates(
        executeResult.section_edits.map((edit) => ({ edit, status: 'pending' as CardStatus }))
      );
      setPhase('review');

      // Generate cover letter in parallel (non-blocking)
      setCoverLetterLoading(true);
      tailorCoverLetter(jobListingId, cvText)
        .then((cl) => { setCoverLetter(cl); setCoverLetterText(cl.body); })
        .catch(() => {})
        .finally(() => setCoverLetterLoading(false));
    } catch (err: unknown) {
      const message = (err as { message?: string })?.message ?? 'Tailoring failed';
      setError(message);
      setPhase('setup');
    } finally {
      setLoadingMessage(null);
    }
  }

  const setCardStatus = useCallback((index: number, status: CardStatus, manualText?: string) => {
    setCardStates((prev) =>
      prev.map((cs, i) => i === index ? { ...cs, status, manualText: manualText ?? cs.manualText } : cs)
    );
  }, []);

  const acceptAll = useCallback(() => {
    setCardStates((prev) =>
      prev.map((cs) => cs.status === 'pending' ? { ...cs, status: 'accepted' as CardStatus } : cs)
    );
  }, []);

  const finalize = useCallback(async (saveAsBase: boolean) => {
    if (!tailorResult) return;
    const approvedSections = cardStates
      .filter((cs) => cs.status === 'accepted' || cs.status === 'edited')
      .map((cs) => ({
        section_name: cs.edit.section_name,
        text: cs.status === 'edited' && cs.manualText ? cs.manualText : cs.edit.rewritten_text,
      }));
    try {
      await tailorFinalize(
        tailorResult.material_id,
        approvedSections,
        saveAsBase ? originalCvText : undefined,
        saveAsBase,
      );
      setPhase('finalize');
    } catch (err: unknown) {
      setError((err as { message?: string })?.message ?? 'Finalize failed');
    }
  }, [tailorResult, cardStates, originalCvText]);

  const exportDoc = useCallback(async (format: 'docx' | 'pdf') => {
    if (!tailorResult) return;
    const blob = await tailorExport(tailorResult.material_id, format);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tailored_cv.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }, [tailorResult]);

  const regenerateCoverLetter = useCallback(async (jobListingId: string) => {
    if (!tailorResult) return;
    setCoverLetterLoading(true);
    const tailoredCv = cardStates
      .filter((cs) => cs.status === 'accepted' || cs.status === 'edited')
      .map((cs) => `## ${cs.edit.section_name}\n${cs.status === 'edited' && cs.manualText ? cs.manualText : cs.edit.rewritten_text}`)
      .join('\n\n');
    try {
      const cl = await tailorCoverLetter(jobListingId, tailoredCv);
      setCoverLetter(cl);
      setCoverLetterText(cl.body);
    } catch { /* silent */ }
    finally { setCoverLetterLoading(false); }
  }, [tailorResult, cardStates]);

  const shareDoc = useCallback(async () => {
    if (!tailorResult) return;
    try {
      const { raw_token } = await createShare(tailorResult.material_id);
      const url = `${window.location.origin}/share?token=${raw_token}`;
      setShareUrl(url);
      
      // Attempt to copy to clipboard automatically
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      }
      return url;
    } catch (err: unknown) {
      setError((err as { message?: string })?.message ?? 'Failed to generate share link');
      return null;
    }
  }, [tailorResult]);

  return {
    phase,
    loadingMessage,
    loading: loadingMessage !== null,
    interceptLoading,
    error,
    tailorResult,
    cardStates,
    session,
    coverLetter,
    coverLetterLoading,
    coverLetterText,
    setCoverLetterText,
    selectedJobId,
    shareUrl,
    analyze,
    submitMetrics,
    setCardStatus,
    acceptAll,
    finalize,
    exportDoc,
    shareDoc,
    regenerateCoverLetter,
  };
}
