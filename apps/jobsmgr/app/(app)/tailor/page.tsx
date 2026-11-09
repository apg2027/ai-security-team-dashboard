'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useTailor } from '@/hooks/useTailor';
import { getJobs, getProfile } from '@/lib/api';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { CvInput } from '@/components/tailor/CvInput';
import { KeywordSidebar } from '@/components/tailor/KeywordSidebar';
import { SectionCard } from '@/components/tailor/SectionCard';
import { SectionCardSkeleton } from '@/components/tailor/SectionCardSkeleton';
import { CoverLetterTab } from '@/components/tailor/CoverLetterTab';
import { FinalizePanel } from '@/components/tailor/FinalizePanel';
import { MetricsInterceptModal } from '@/components/tailor/MetricsInterceptModal';
import { UpgradeGate } from '@/components/billing/UpgradeGate';
import { useBillingStatus } from '@/hooks/useBillingStatus';

export default function TailorPage() {
  useRequireAuth();
  const { isLocked, loading: billingLoading, lockReason } = useBillingStatus();
  const t = useTranslations('tailor');

  const searchParams = useSearchParams();
  const preselectedJobId = searchParams.get('job_id') || '';

  const [jobs, setJobs] = useState<{ id: string; title: string; company_name?: string }[]>([]);
  const [savedCv, setSavedCv] = useState<string | undefined>();
  const [activeTab, setActiveTab] = useState<'cv' | 'cover-letter'>('cv');
  const [loadingData, setLoadingData] = useState(true);

  const {
    phase,
    loading,
    loadingMessage,
    interceptLoading,
    error,
    tailorResult,
    cardStates,
    session,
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
  } = useTailor();

  const isAuto = searchParams.get('auto') === '1';

  useEffect(() => {
    Promise.all([
      getJobs({ sort_by: 'match_score', sort_order: 'desc', page_size: 100 })
        .then((res) =>
          setJobs(res.data.map((j) => ({ id: j.id, title: j.title, company_name: j.company_name })))
        )
        .catch(() => {}),
      getProfile()
        .then((p) => {
          const cv = p.base_cv_markdown || undefined;
          setSavedCv(cv);
          if (isAuto && preselectedJobId && cv) {
            analyze(cv, preselectedJobId);
          }
        })
        .catch(() => {}),
    ]).finally(() => setLoadingData(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const approvedCount = cardStates.filter(
    (cs) => cs.status === 'accepted' || cs.status === 'edited'
  ).length;
  const hasApprovedSections = approvedCount > 0;
  const pendingCount = cardStates.filter((cs) => cs.status === 'pending').length;

  // The job ID used for cover letter regeneration — tracked in hook state
  const activeJobId = selectedJobId || preselectedJobId;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Page header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-text-primary">{t('title')}</h1>
        <p className="text-sm text-text-secondary mt-1">
          {t('subtitle')}
        </p>
      </div>

      {/* Metrics intercept modal — rendered above all page content */}
      {phase === 'intercepting' && session.prompts.length > 0 && (
        <MetricsInterceptModal
          prompts={session.prompts}
          onSubmit={submitMetrics}
          loading={interceptLoading}
        />
      )}

      {/* Phase indicator */}
      {phase !== 'setup' && phase !== 'intercepting' && (
        <div className="flex items-center gap-2 mb-6" aria-label="Progress">
          {(['setup', 'review', 'finalize'] as const).map((p, idx) => (
            <div key={p} className="flex items-center gap-2">
              <div
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  phase === p
                    ? 'bg-primary/10 text-primary border border-primary/20'
                    : idx < (['setup', 'review', 'finalize'] as const).indexOf(phase)
                    ? 'text-text-secondary'
                    : 'text-text-tertiary'
                }`}
              >
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-xs ${
                  idx < (['setup', 'review', 'finalize'] as const).indexOf(phase)
                    ? 'bg-green-600 text-white'
                    : phase === p
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface-alt text-text-tertiary'
                }`}>
                  {idx < (['setup', 'review', 'finalize'] as const).indexOf(phase) ? '✓' : idx + 1}
                </span>
                {t(p)}
              </div>
              {idx < 2 && <div className="w-8 h-px bg-border" />}
            </div>
          ))}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div
          className="mb-5 p-3.5 bg-red-900/20 border border-red-700/40 rounded-lg text-sm text-red-400 flex items-start gap-2"
          role="alert"
        >
          <svg className="w-4 h-4 flex-shrink-0 mt-0.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 3a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 018 4zm0 8a1 1 0 110-2 1 1 0 010 2z" />
          </svg>
          {error}
        </div>
      )}

      {/* Phase 1: Setup */}
      {phase === 'setup' && (
        <>
          {isLocked && lockReason === 'no_credits' && (
            <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              You’re out of AI credits. Upgrade or add credits to tailor a CV.
            </div>
          )}
          <UpgradeGate isLocked={isLocked} isLoading={billingLoading} featureName="AI document generation">
          <CvInput
            savedCv={savedCv}
            onAnalyze={analyze}
            jobs={jobs}
            preselectedJobId={preselectedJobId}
            loading={loading || loadingData}
            loadingLabel={
              loadingMessage === 'keywords' ? 'Extracting keywords...' :
              loadingMessage === 'gaps' ? 'Identifying metric gaps...' :
              'Drafting your tailored CV...'
            }
          />
          </UpgradeGate>
        </>
      )}

      {/* Phase 2: Review & Refine — and Phase 3: Finalize (same layout) */}
      {(phase === 'review' || phase === 'finalize') && tailorResult && (
        <div className="flex gap-6 items-start">
          {/* Keyword sidebar — sticky on desktop */}
          <aside
            className="w-72 flex-shrink-0 hidden lg:block sticky top-6"
            aria-label="Keyword analysis"
          >
            <KeywordSidebar analysis={tailorResult.keyword_analysis} />
          </aside>

          {/* Main content column */}
          <div className="flex-1 min-w-0">
            {/* Mobile: keyword analysis as collapsible */}
            <details className="lg:hidden mb-4 bg-surface border border-border rounded-xl group">
              <summary className="flex items-center justify-between p-4 text-sm font-medium text-text-primary cursor-pointer select-none list-none">
                <span>
                  {t('keywordAnalysis')}
                  <span className="ml-2 text-xs font-normal text-text-tertiary">
                    {tailorResult.keyword_analysis.summary.direct}/{tailorResult.keyword_analysis.summary.total} {t('matched')}
                  </span>
                </span>
                <svg className="w-4 h-4 text-text-tertiary transition-transform group-open:rotate-180" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </summary>
              <div className="px-4 pb-4">
                <KeywordSidebar analysis={tailorResult.keyword_analysis} />
              </div>
            </details>

            {/* Tab bar */}
            <div className="flex items-center gap-2 mb-4">
              <button
                type="button"
                onClick={() => setActiveTab('cv')}
                aria-pressed={activeTab === 'cv'}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                  activeTab === 'cv'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface border border-border text-text-secondary hover:text-text-primary'
                }`}
              >
                {t('cvSections')}
                {cardStates.length > 0 && (
                  <span className={`ml-1.5 text-xs ${activeTab === 'cv' ? 'text-white/70' : 'text-text-tertiary'}`}>
                    {approvedCount}/{cardStates.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('cover-letter')}
                aria-pressed={activeTab === 'cover-letter'}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                  activeTab === 'cover-letter'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface border border-border text-text-secondary hover:text-text-primary'
                }`}
              >
                {t('coverLetter')}
                {coverLetterLoading && (
                  <svg className="inline ml-1.5 w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                )}
              </button>

              {/* Accept all pending — shown in CV tab only */}
              {activeTab === 'cv' && pendingCount > 0 && (
                <button
                  type="button"
                  onClick={acceptAll}
                  className="ml-auto px-4 py-2 rounded-lg text-sm font-medium bg-green-600/20 text-green-400 hover:bg-green-600/30 border border-green-700/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400"
                >
                  {t('acceptAll')} ({pendingCount})
                </button>
              )}
            </div>

            {/* CV Section Cards */}
            {activeTab === 'cv' && (
              <div className="space-y-4" role="list" aria-label="CV sections to review">
                {loading ? (
                  <>
                    <SectionCardSkeleton />
                    <SectionCardSkeleton />
                    <SectionCardSkeleton />
                  </>
                ) : cardStates.length === 0 ? (
                  <div className="bg-surface border border-border rounded-xl p-10 text-center">
                    <p className="text-text-secondary text-sm">
                      {t('noSections')}
                    </p>
                  </div>
                ) : (
                  cardStates.map((cs, i) => (
                    <div key={cs.edit.section_name} role="listitem">
                      <SectionCard
                        edit={cs.edit}
                        status={cs.status}
                        manualText={cs.manualText}
                        onAccept={() => setCardStatus(i, 'accepted')}
                        onReject={() => setCardStatus(i, 'rejected')}
                        onEdit={(text) => setCardStatus(i, 'edited', text)}
                      />
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Cover Letter Tab */}
            {activeTab === 'cover-letter' && (
              <CoverLetterTab
                body={coverLetterText}
                loading={coverLetterLoading}
                onChange={setCoverLetterText}
                onRegenerate={() => regenerateCoverLetter(activeJobId)}
                hasApprovedSections={hasApprovedSections}
              />
            )}

            {/* Finalize panel — always visible in review/finalize phase */}
            <div className="mt-6">
              <FinalizePanel
                onFinalize={finalize}
                onExport={exportDoc}
                onShare={shareDoc}
                approvedCount={approvedCount}
                totalCount={cardStates.length}
              />
            </div>

            {/* Share link success state */}
            {shareUrl && (
              <div className="mt-4 p-4 bg-blue-900/20 border border-blue-700/40 rounded-xl text-sm flex flex-col gap-2">
                <div className="flex items-center gap-2 text-blue-400">
                  <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="18" cy="5" r="3" />
                    <circle cx="6" cy="12" r="3" />
                    <circle cx="18" cy="19" r="3" />
                    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                  </svg>
                  <span className="font-medium">Share link created</span>
                </div>
                <div className="flex items-center justify-between gap-4 mt-1 p-2 bg-background border border-border rounded-lg">
                  <span className="truncate text-text-secondary select-all">{shareUrl}</span>
                  <button 
                    onClick={() => navigator.clipboard && navigator.clipboard.writeText(shareUrl)}
                    className="flex-shrink-0 px-3 py-1.5 text-xs font-medium bg-surface-alt hover:bg-border rounded text-text-primary transition-colors"
                  >
                    Copy
                  </button>
                </div>
              </div>
            )}

            {/* Finalize success state */}
            {phase === 'finalize' && (
              <div className="mt-4 p-4 bg-green-900/20 border border-green-700/40 rounded-xl text-sm text-green-400 flex items-center gap-2">
                <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path fillRule="evenodd" d="M8 1a7 7 0 100 14A7 7 0 008 1zm3.22 4.47a.75.75 0 010 1.06l-3.5 3.5a.75.75 0 01-1.06 0l-1.5-1.5a.75.75 0 011.06-1.06L7 8.44l2.97-2.97a.75.75 0 011.06 0z" />
                </svg>
                {t('cvFinalized')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
