import type {
  JobListing,
  Application,
  Material,
  UserProfile,
  ScanLog,
  HealthStatus,
  JobFilters,
  PaginatedResponse,
  ApiError,
  TailorCvResult,
  TailorAnalyzeResult,
  TailorExecuteResult,
  CoverLetterResult,
  ResumeAnalysisResult,
  ResumeVersionResponse,
  LinkedInAuditResult,
  MockInterviewResult,
  MockInterviewSession,
  AdminUserRecord,
  AdminUserDetail,
  DailyMetric,
  TopConsumer,
  AuditLogPage,
  SystemCosts,
  BrightDataReconciliation,
  BrightDataBalanceSnapshot,
  Connection,
  ConnectionsResponse,
  ConnectionInsights,
  ConnectionTouchpoint,
  JobContactsResponse,
  ReferralAdminStats,
  HermesRecommendation,
} from './types';
import { cacheBillingStatus, getBillingLockReason, getCachedBillingStatus, type BillingStatus } from '@/lib/billing-state';

export function getBackendOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : "";
}

export function getApiBaseUrl(): string {
  return '/api/jobsmgr/v1';
}

const BASE_URL = getApiBaseUrl();

// Auth0 token getter — set by the app via setTokenGetter()
let _tokenGetter: (() => Promise<string>) | null = null;

export function setTokenGetter(getter: () => Promise<string>) {
  _tokenGetter = getter;
}

async function getAuthToken(): Promise<string | null> {
  // Alfred uses its HttpOnly session cookie; no app/provider token is read.
  return null;
}

function makeAiAccessError(message: string, status = 402): { message: string; status: number } {
  return { message, status };
}

async function ensureAiCreditsAvailable(): Promise<void> {
  const cached = getCachedBillingStatus();
  if (cached?.is_system_account) {
    return;
  }
  const cachedReason = getBillingLockReason(cached);
  if (cachedReason === null && cached) return;

  const token = await getAuthToken();
  const headers: HeadersInit = {
    'Accept-Language': typeof window !== 'undefined' ? localStorage.getItem('APP_LOCALE') || 'en' : 'en',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetch(`${BASE_URL}/billing/status`, { headers });
  if (!response.ok) {
    throw makeAiAccessError('Unable to verify AI credits right now. Please try again.', response.status);
  }

  const status = (await response.json()) as BillingStatus;
  cacheBillingStatus(status);
  if (status.is_system_account) {
    return;
  }
  const reason = getBillingLockReason(status);
  if (reason === 'no_credits') {
    throw makeAiAccessError('You’re out of AI credits. Upgrade or add credits to continue.');
  }
  if (reason === 'subscription') {
    throw makeAiAccessError('Your plan does not include AI generation right now. Upgrade or add credits to continue.');
  }
}

export async function apiFetch<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const [pathname, qs] = path.split('?');
  // FastAPI collection routes are slash-terminated. Avoid redirecting the
  // browser to an upstream private hostname when it canonicalizes the URL.
  const canonicalPath = /^\/(jobs|applications|materials|reminders|connections|communications)$/.test(pathname)
    ? `${pathname}/` : pathname;
  path = qs ? `${canonicalPath}?${qs}` : canonicalPath;

  const token = await getAuthToken();
  const locale = typeof window !== 'undefined' ? localStorage.getItem('APP_LOCALE') || 'en' : 'en';
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    'Accept-Language': locale,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers ?? {}),
  };

  const { timeoutMs, ...fetchOptions } = options;
  const controller = new AbortController();
  const timeout = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...fetchOptions,
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  if (!response.ok) {
    let errorMessage = `Request failed: ${response.status} ${response.statusText}`;
    try {
      const errorBody = await response.json();
      const detail = errorBody?.detail;
      if (typeof detail === 'string') {
        errorMessage = detail;
      } else if (detail && typeof detail === 'object') {
        if ('message' in detail && typeof detail.message === 'string') {
          errorMessage = detail.message;
        } else if ('error' in detail && typeof detail.error === 'string') {
          errorMessage = detail.error;
        }
      } else if (errorBody.message) {
        errorMessage = errorBody.message;
      } else if (errorBody.error) {
        errorMessage = errorBody.error;
      }
    } catch {}
    if (response.status === 402 && errorMessage === `Request failed: 402 Payment Required`) {
      errorMessage = 'Your plan does not include AI generation right now. Upgrade or add credits to continue.';
    }
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('jobsmgr-auth-expired'));
    }
    const error: ApiError = { message: errorMessage, status: response.status };
    throw error;
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

// Jobs
export async function getJobs(filters?: JobFilters): Promise<PaginatedResponse<JobListing>> {
  const params = new URLSearchParams();
  const page = filters?.page ?? 1;
  const pageSize = filters?.page_size ?? 20;

  if (filters) {
    if (filters.search) params.set('search', filters.search);
    if (filters.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters.source) params.set('source', filters.source);
    if (filters.location) params.set('location', filters.location);
    if (filters.min_score != null) params.set('min_score', String(filters.min_score));
    if (filters.salary_min != null) params.set('salary_min', String(filters.salary_min));
    if (filters.salary_max != null) params.set('salary_max', String(filters.salary_max));
    if (filters.sort_by) params.set('sort_by', filters.sort_by);
    if (filters.sort_order) params.set('sort_order', filters.sort_order);
  }

  params.set('limit', String(pageSize));
  params.set('offset', String((page - 1) * pageSize));

  const query = params.toString();
  const raw = await apiFetch<{ data: JobListing[]; total: number; limit: number; offset: number }>(
    `/jobs${query ? `?${query}` : ''}`
  );

  return {
    data: raw.data,
    total: raw.total,
    page,
    page_size: pageSize,
    has_more: raw.offset + raw.data.length < raw.total,
  };
}

export async function getJobLocations(): Promise<string[]> {
  const res = await apiFetch<{ locations: string[] }>('/jobs/locations');
  return res.locations;
}

export async function getJob(id: string): Promise<JobListing> {
  return apiFetch<JobListing>(`/jobs/${id}`);
}

export async function updateJobStatus(id: string, status: string): Promise<JobListing> {
  return apiFetch<JobListing>(`/jobs/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
}

export async function getJobContacts(jobId: string, limit = 5): Promise<JobContactsResponse> {
  return apiFetch<JobContactsResponse>(`/jobs/${jobId}/connections?limit=${limit}`);
}

export async function getJobConnections(jobId: string, limit = 5): Promise<JobContactsResponse> {
  return getJobContacts(jobId, limit);
}

// Applications
export async function getApplications(): Promise<Application[]> {
  const raw = await apiFetch<{ data: Application[] } | Application[]>('/applications');
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

export async function createApplication(jobListingId: string): Promise<Application> {
  return apiFetch<Application>('/applications', { method: 'POST', body: JSON.stringify({ job_listing_id: jobListingId }) });
}

export async function createManualApplication(details: import('./types').ManualApplicationDetails): Promise<Application> {
  return apiFetch<Application>('/applications', { method: 'POST', body: JSON.stringify(details) });
}

export async function updateApplication(id: string, data: Partial<Application>): Promise<Application> {
  return apiFetch<Application>(`/applications/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

// Materials
export async function getMaterials(jobListingId: string): Promise<Material[]> {
  const raw = await apiFetch<{ data: Material[] } | Material[]>(`/materials?job_id=${jobListingId}`);
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

export async function getAllMaterials(type?: string): Promise<Material[]> {
  const params = new URLSearchParams();
  if (type) params.set('type', type);
  const query = params.toString();
  const raw = await apiFetch<{ data: Material[] } | Material[]>(`/materials${query ? `?${query}` : ''}`);
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

export async function generateMaterial(jobListingId: string, type: string): Promise<Material> {
  await ensureAiCreditsAvailable();
  return apiFetch<Material>(`/materials/${jobListingId}/generate`, { method: 'POST', body: JSON.stringify({ type }) });
}

export async function updateMaterial(materialId: string, data: Partial<Material>): Promise<void> {
  await apiFetch(`/materials/${materialId}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export async function scoreResume(body: {
  job_listing_id: string;
  resume_text?: string;
  material_id?: string;
}): Promise<ResumeAnalysisResult> {
  return apiFetch<ResumeAnalysisResult>('/tailor/resume/score', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function createResumeVersion(body: {
  job_listing_id: string;
  version_label?: string;
  resume_text?: string;
  material_id?: string;
  template_id?: string;
}): Promise<ResumeVersionResponse> {
  return apiFetch<ResumeVersionResponse>('/tailor/resume/version', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function getJobResumeAnalysis(jobId: string): Promise<ResumeAnalysisResult> {
  return apiFetch<ResumeAnalysisResult>(`/jobs/${jobId}/resume-analysis`);
}

// Profile
export async function getProfile(): Promise<UserProfile> {
  return apiFetch<UserProfile>('/profile/');
}

export async function updateProfile(data: Partial<UserProfile>): Promise<UserProfile> {
  return apiFetch<UserProfile>('/profile/', { method: 'PATCH', body: JSON.stringify(data) });
}

export interface AlfredLinkPreview {
  alfred_user_id: string | null;
  alfred_display_name: string | null;
  alfred_org_id: string | null;
  expires_at: string | null;
}

export interface AlfredLinkResult {
  linked: boolean;
  alfred_user_id: string | null;
  alfred_org_id: string | null;
}

export interface AlfredLinkStatus {
  linked: boolean;
  alfred_user_id: string | null;
  alfred_display_name: string | null;
  alfred_org_id: string | null;
}

function safeAlfredIdentityValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  // Never surface email addresses, even if a backend response violates the contract.
  return normalized && !normalized.includes('@') ? normalized : null;
}

export async function previewAlfredLink(code: string): Promise<AlfredLinkPreview> {
  const response = await apiFetch<Record<string, unknown>>('/profile/link-alfred/preview', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

  return {
    alfred_user_id: safeAlfredIdentityValue(response.alfred_user_id),
    alfred_display_name: safeAlfredIdentityValue(response.alfred_display_name),
    alfred_org_id: safeAlfredIdentityValue(response.alfred_org_id),
    expires_at: typeof response.expires_at === 'string' ? response.expires_at : null,
  };
}

export async function linkAlfred(code: string): Promise<AlfredLinkResult> {
  const response = await apiFetch<Record<string, unknown>>('/profile/link-alfred', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

  return {
    linked: response.linked === true,
    alfred_user_id: safeAlfredIdentityValue(response.alfred_user_id),
    alfred_org_id: safeAlfredIdentityValue(response.alfred_org_id),
  };
}

export async function getAlfredLinkStatus(): Promise<AlfredLinkStatus> {
  const response = await apiFetch<Record<string, unknown>>('/profile/link-alfred/status');
  return {
    linked: response.linked === true,
    alfred_user_id: safeAlfredIdentityValue(response.alfred_user_id),
    alfred_display_name: safeAlfredIdentityValue(response.alfred_display_name),
    alfred_org_id: safeAlfredIdentityValue(response.alfred_org_id),
  };
}

export async function unlinkAlfred(): Promise<void> {
  await apiFetch<unknown>('/profile/link-alfred', { method: 'DELETE' });
}

export async function getLinkedInAudit(): Promise<LinkedInAuditResult> {
  return apiFetch<LinkedInAuditResult>('/profile/linkedin-audit');
}

export async function getMomentum(): Promise<import('./types').Momentum> {
  return apiFetch<import('./types').Momentum>('/momentum/');
}

export async function setWeeklyGoal(target: number): Promise<{ target: number }> {
  return apiFetch<{ target: number }>('/momentum/goal', {
    method: 'POST',
    body: JSON.stringify({ target }),
  });
}

export async function recomputeLinkedInAudit(body?: {
  headline?: string;
  profile_summary?: string;
  open_to_work?: boolean;
}): Promise<LinkedInAuditResult> {
  return apiFetch<LinkedInAuditResult>('/profile/linkedin-audit/recompute', {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  });
}

export async function createMockInterview(body: {
  job_listing_id: string;
  session_id?: string;
  responses?: Record<string, string>;
}): Promise<MockInterviewResult> {
  return apiFetch<MockInterviewResult>('/interview/mock', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function getMockInterviewHistory(jobId?: string): Promise<MockInterviewSession[]> {
  const params = new URLSearchParams();
  if (jobId) params.set('job_id', jobId);
  const query = params.toString();
  const raw = await apiFetch<{ data: MockInterviewSession[] } | MockInterviewSession[]>(
    `/interview/history${query ? `?${query}` : ''}`
  );
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

export async function hydrateProfile(): Promise<{ hydrated: boolean; profile: UserProfile }> {
  return apiFetch<{ hydrated: boolean; profile: UserProfile }>('/profile/hydrate', { method: 'POST' });
}

export async function resetOnboarding(): Promise<{ reset: boolean; profile: UserProfile | null }> {
  return apiFetch<{ reset: boolean; profile: UserProfile | null }>('/profile/reset-onboarding', { method: 'POST' });
}

export interface ScanBoardResult {
  status?: string;
  found?: number;
  new?: number;
  seen_before?: number;
  bd_requests?: number;
  error?: string;
}

export interface TriggerScanResult {
  message: string;
  jobs_found: number;
  jobs_new: number;
  jobs_seen_before: number;
  board_results: Record<string, ScanBoardResult>;
}

function formatBoardName(board: string): string {
  if (board === 'theirstack') return 'TheirStack';
  if (board === 'linkedin') return 'LinkedIn';
  if (board === 'remote_ok') return 'RemoteOK';
  return board
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeBoardName(board: string): string {
  const lowered = board.trim().toLowerCase();
  if (lowered === 'glassdaor') return 'glassdoor';
  return lowered;
}

function normalizeEnabledBoards(boards: string[] | null | undefined): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();
  let sawLegacyTheirstack = false;
  for (const board of boards ?? []) {
    const key = normalizeBoardName(board);
    if (!key || seen.has(key)) continue;
    if (key === 'theirstack') {
      sawLegacyTheirstack = true;
      continue;
    }
    seen.add(key);
    normalized.push(key);
  }
  if (normalized.length === 0 && sawLegacyTheirstack) {
    return ['linkedin', 'indeed', 'glassdoor', 'remote_ok'];
  }
  return normalized.length > 0 ? normalized : ['linkedin'];
}

// Scans — per-board parallel discovery + score + enrich
export async function triggerScan(
  onProgress?: (step: string, status: 'running' | 'done' | 'error', detail?: string) => void,
  _enabledBoards?: string[] | null,
): Promise<TriggerScanResult> {
  const results: string[] = [];
  const startTime = Date.now();

  // Step 1: Rate-limit gate — get enabled boards
  let enabledBoards: string[] = [];
  let scanSessionId = '';
  try {
    const beginRes = await apiFetch<{ profile_id: string; enabled_boards: string[]; scan_session_id?: string }>('/scan/begin', {
      method: 'POST',
      timeoutMs: 30_000,
    });
    scanSessionId = beginRes.scan_session_id ?? '';
    if (!scanSessionId) throw { message: 'The search service is not ready. Please try again later.' };
    enabledBoards = normalizeEnabledBoards(
      (_enabledBoards && _enabledBoards.length > 0)
        ? _enabledBoards
        : (beginRes.enabled_boards ?? ['linkedin']),
    );
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err
      ? (err as { message: string }).message : 'failed';
    results.push(`Scan gate: ${msg}`);
    onProgress?.('Discovering jobs', 'error', msg);
    return {
      message: results.join(' → '),
      jobs_found: 0,
      jobs_new: 0,
      jobs_seen_before: 0,
      board_results: {},
    };
  }

  // Step 2: Discover jobs in parallel across all enabled boards.
  // POST /scan/discover/{board} returns immediately with scan_id (non-blocking).
  // We then poll GET /scan/status/{scan_id} until each board completes or times out.
  onProgress?.('Discovering jobs', 'running');
  const boardResults: Record<string, ScanBoardResult> = {};
  let totalFound = 0;
  let totalNew = 0;
  let totalSeenBefore = 0;
  let totalBdRequests = 0;

  // Helper: poll until status is not 'running', max 4 minutes
  async function pollScanStatus(scanId: string): Promise<{
    found: number; new: number; seen_before?: number; bd_requests: number; status: string; error?: string;
  }> {
    const maxMs = 8 * 60 * 1000;
    const intervalMs = 5_000;
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, intervalMs));
      const s = await apiFetch<{
        status: string; found: number; new: number; seen_before?: number; bd_requests: number; error?: string;
      }>(`/scan/status/${scanId}`, { timeoutMs: 15_000 });
      if (s.status !== 'running') return s;
    }
    return { found: 0, new: 0, bd_requests: 0, status: 'timeout' };
  }

  const boardSettled = await Promise.allSettled(
    enabledBoards.map(async (board) => {
      const queued = await apiFetch<{ scan_id: string; board: string; status: string }>(
        `/scan/discover/${board}`,
        { method: 'POST', body: JSON.stringify({ scan_session_id: scanSessionId }), timeoutMs: 30_000 },
      );
      const result = await pollScanStatus(queued.scan_id);
      return { board, ...result };
    }),
  );

  let anyBoardError = false;
  const boardFailures: string[] = [];
  for (let i = 0; i < enabledBoards.length; i++) {
    const board = enabledBoards[i];
    const outcome = boardSettled[i];
    if (outcome.status === 'fulfilled' && outcome.value.status === 'completed') {
      const seenBefore = outcome.value.seen_before ?? Math.max((outcome.value.found ?? 0) - (outcome.value.new ?? 0), 0);
      boardResults[board] = { ...outcome.value, seen_before: seenBefore };
      totalFound += outcome.value.found ?? 0;
      totalNew += outcome.value.new ?? 0;
      totalSeenBefore += seenBefore;
      totalBdRequests += outcome.value.bd_requests ?? 0;
    } else {
      anyBoardError = true;
      const msg = outcome.status === 'rejected'
        ? (outcome.reason?.message ?? 'failed')
        : (outcome.value?.error ?? outcome.value?.status ?? 'failed');
      boardResults[board] = { error: msg };
      const boardLabel = formatBoardName(board);
      const lowerMsg = String(msg).toLowerCase();
      const failureText =
        lowerMsg.includes('timeout')
          ? `${boardLabel} timed out`
          : lowerMsg === 'failed'
            ? `${boardLabel} failed`
            : `${boardLabel}: ${msg}`;
      boardFailures.push(failureText);
    }
  }

  const durationSeconds = (Date.now() - startTime) / 1000;
  const discoverDetail = JSON.stringify({
    found: totalFound,
    new: totalNew,
    bd_requests: totalBdRequests,
  });
  results.push(
    anyBoardError
      ? `Discovering jobs: partial${boardFailures.length > 0 ? ` (${boardFailures.join('; ')})` : ''}`
      : 'Discovering jobs: OK',
  );
  onProgress?.('Discovering jobs', anyBoardError ? 'error' : 'done', discoverDetail);

  // Step 3: Commit consolidated scan_log row
  try {
    await apiFetch('/scan/commit', {
      method: 'POST',
      body: JSON.stringify({
        board_results: boardResults,
        total_found: totalFound,
        total_new: totalNew,
        duration_seconds: durationSeconds,
        bd_requests: totalBdRequests,
      }),
      timeoutMs: 30_000,
    });
  } catch {
    // Non-fatal — scan data is already saved
  }

  // Step 4: Score matches
  onProgress?.('Scoring matches', 'running');
  try {
    const res = await apiFetch<Record<string, unknown>>('/scan/score', { method: 'POST', timeoutMs: 120_000 });
    results.push(`Scoring matches: OK`);
    onProgress?.('Scoring matches', 'done', JSON.stringify(res));
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err
      ? (err as { message: string }).message : 'failed';
    results.push(`Scoring matches: ${msg}`);
    onProgress?.('Scoring matches', 'error', msg);
  }

  // Step 5: Enrich companies (global enrich kept disabled in Alfred integration)
  onProgress?.('Enriching companies', 'running');
  results.push('Enriching companies: skipped');
  onProgress?.('Enriching companies', 'done', JSON.stringify({ skipped: true, reason: 'global_enrich_disabled' }));

  const message =
    totalFound === 0
      ? `${results.join(' → ')} — no jobs were found.`
      : results.join(' → ');

  return {
    message,
    jobs_found: totalFound,
    jobs_new: totalNew,
    jobs_seen_before: totalSeenBefore,
    board_results: boardResults,
  };
}

export async function getScanHistory(): Promise<ScanLog[]> {
  const raw = await apiFetch<{ data: ScanLog[] } | ScanLog[]>('/scan/history');
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

// Analytics
export interface AnalyticsSummary {
  total_jobs: number;
  strong_matches: number;
  total_applications: number;
  total_materials: number;
  pending_reminders: number;
  jobs_this_week?: number;
  response_rate?: number;
  avg_score?: number;
  last_scan_at?: string;
  applications_by_status: Record<string, number>;
  score_distribution: { range: string; count: number }[];
  jobs_by_source: { source: string; count: number }[];
  jobs_by_ats: { ats_system: string; count: number }[];
  jobs_over_time: { date: string; count: number }[];
  response_by_size: { size: string | null; total: number; responded: number }[];
  recent_events: { to_status: string; event_date: string; title: string; company_name: string }[];
  application_velocity: { week: string; count: number }[];
  time_to_response: { avg_days: number | null; min_days: number | null; max_days: number | null } | null;
  gamification: {
    app_open_count: number;
    briefing_view_count: number;
    next_best_action_click_count: number;
    scan_completed_count: number;
    daily_goal_complete_count: number;
    streak_milestone_count: number;
    level_up_count: number;
    xp_award_count: number;
    last_event_at: string | null;
  };
  retention: {
    first_event_at: string | null;
    last_event_at: string | null;
    events_7d: number;
    events_30d: number;
    active_days_7d: number;
    active_days_30d: number;
  };
}

export async function getAnalyticsSummary(): Promise<AnalyticsSummary> {
  const raw = await apiFetch<Record<string, unknown>>('/analytics/summary');
  // Normalize backend shape to frontend shape
  const totals = (raw.totals as Record<string, number>) ?? {};
  // Compute response rate from funnel data
  const totalApps = totals.total_applications ?? 0;
  const appliedCount = ((raw.applications_by_status as Record<string, number>) ?? {})['applied'] ?? 0;
  const preparingCount = ((raw.applications_by_status as Record<string, number>) ?? {})['preparing'] ?? 0;
  const respondedCount = totalApps - appliedCount - preparingCount;
  const responseRate = totalApps > 0 ? respondedCount / totalApps : undefined;

  return {
    total_jobs: totals.total_jobs ?? 0,
    strong_matches: totals.strong_matches ?? 0,
    total_applications: totals.total_applications ?? 0,
    total_materials: totals.total_materials ?? 0,
    pending_reminders: totals.pending_reminders ?? 0,
    jobs_this_week: totals.jobs_this_week ?? 0,
    response_rate: responseRate,
    avg_score: totals.avg_score ?? undefined,
    last_scan_at: raw.last_scan_at as string | undefined,
    applications_by_status: (raw.applications_by_status as Record<string, number>) ?? {},
    score_distribution: (raw.score_distribution as { range: string; count: number }[]) ?? [],
    jobs_by_source: (raw.jobs_by_source as { source: string; count: number }[]) ?? [],
    jobs_by_ats: (raw.jobs_by_ats as { ats_system: string; count: number }[]) ?? [],
    jobs_over_time: (raw.jobs_over_time as { date: string; count: number }[]) ?? [],
    response_by_size: (raw.response_by_size as { size: string | null; total: number; responded: number }[]) ?? [],
    recent_events: (raw.recent_events as { to_status: string; event_date: string; title: string; company_name: string }[]) ?? [],
    application_velocity: (raw.application_velocity as { week: string; count: number }[]) ?? [],
    time_to_response: (raw.time_to_response as { avg_days: number | null; min_days: number | null; max_days: number | null }) ?? null,
    gamification: (raw.gamification as AnalyticsSummary['gamification']) ?? {
      app_open_count: 0,
      briefing_view_count: 0,
      next_best_action_click_count: 0,
      scan_completed_count: 0,
      daily_goal_complete_count: 0,
      streak_milestone_count: 0,
      level_up_count: 0,
      xp_award_count: 0,
      last_event_at: null,
    },
    retention: (raw.retention as AnalyticsSummary['retention']) ?? {
      first_event_at: null,
      last_event_at: null,
      events_7d: 0,
      events_30d: 0,
      active_days_7d: 0,
      active_days_30d: 0,
    },
  };
}

export interface AnalyticsEventPayload {
  event_type: string;
  source?: string;
  entity_type?: string;
  entity_id?: string;
  metadata?: Record<string, unknown>;
}

export async function trackAnalyticsEvent(payload: AnalyticsEventPayload): Promise<void> {
  try {
    await apiFetch<{ status: string }>('/analytics/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch {
    // best-effort telemetry
  }
}

// Communications
export interface Communication {
  id: string;
  application_id: string;
  direction: string;
  channel: string;
  contact_name?: string;
  contact_email?: string;
  contact_role?: string;
  subject?: string;
  body?: string;
  sent_at: string;
}

export async function getCommunications(applicationId: string): Promise<Communication[]> {
  const raw = await apiFetch<{ data: Communication[] }>(`/communications?application_id=${applicationId}`);
  return raw.data ?? [];
}

export async function createCommunication(data: Omit<Communication, 'id' | 'sent_at'>): Promise<{ id: string }> {
  return apiFetch<{ id: string }>('/communications', { method: 'POST', body: JSON.stringify(data) });
}

export async function sendEmail(data: {
  to: string;
  subject: string;
  body: string;
  application_id?: string;
  contact_name?: string;
  contact_role?: string;
  reply_to?: string;
}): Promise<{ status: string; resend_id: string; comm_id: string }> {
  return apiFetch<{ status: string; resend_id: string; comm_id: string }>('/communications/send', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

// Reminders
export async function getReminders(showCompleted = false): Promise<import('./types').Reminder[]> {
  const params = showCompleted ? '?completed=true' : '';
  const raw = await apiFetch<{ data: import('./types').Reminder[] }>(`/reminders${params}`);
  return raw.data ?? [];
}

export async function createReminder(data: {
  application_id: string;
  type: string;
  title: string;
  due_date: string;
}): Promise<{ id: string }> {
  return apiFetch<{ id: string }>('/reminders', { method: 'POST', body: JSON.stringify(data) });
}

export async function updateReminder(id: string, data: { completed?: boolean; title?: string; due_date?: string }): Promise<void> {
  await apiFetch(`/reminders/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

// Health
export async function getHealth(): Promise<HealthStatus> {
  return apiFetch<HealthStatus>('/health');
}


// Tailor
export async function tailorCv(cvText: string, jobListingId: string): Promise<TailorCvResult> {
  await ensureAiCreditsAvailable();
  return apiFetch<TailorCvResult>('/tailor/cv', {
    method: 'POST',
    body: JSON.stringify({ cv_text: cvText, job_listing_id: jobListingId }),
  });
}

export async function tailorAnalyze(
  cvText: string,
  jobListingId: string,
): Promise<TailorAnalyzeResult> {
  await ensureAiCreditsAvailable();
  return apiFetch<TailorAnalyzeResult>('/tailor/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cv_text: cvText, job_listing_id: jobListingId }),
  });
}

export async function tailorExecute(
  materialId: string,
  userMetrics: Record<string, string>,
): Promise<TailorExecuteResult> {
  await ensureAiCreditsAvailable();
  return apiFetch<TailorExecuteResult>('/tailor/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ material_id: materialId, user_metrics: userMetrics }),
  });
}

export async function tailorCoverLetter(jobListingId: string, tailoredCvText: string): Promise<CoverLetterResult> {
  await ensureAiCreditsAvailable();
  return apiFetch<CoverLetterResult>('/tailor/cover-letter', {
    method: 'POST',
    body: JSON.stringify({ job_listing_id: jobListingId, tailored_cv_text: tailoredCvText }),
  });
}

export async function tailorExport(materialId: string, format: 'docx' | 'pdf'): Promise<Blob> {
  const token = await getAuthToken();
  const response = await fetch(`${BASE_URL}/tailor/export`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ material_id: materialId, format }),
  });
  if (!response.ok) throw { message: 'Export failed', status: response.status };
  return response.blob();
}

export async function parseCvFile(file: File): Promise<{ text: string }> {
  const token = await getAuthToken();
  const form = new FormData();
  form.append('file', file);
  const response = await fetch(`${BASE_URL}/tailor/parse-cv`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!response.ok) {
    let msg = `Parse failed: ${response.status}`;
    try { const b = await response.json(); if (b.error) msg = b.error; } catch {}
    throw { message: msg, status: response.status };
  }
  return response.json();
}

export async function tailorFinalize(
  materialId: string,
  approvedSections: { section_name: string; text: string }[],
  originalCvText?: string,
  saveAsBase?: boolean,
): Promise<void> {
  await apiFetch('/tailor/finalize', {
    method: 'PATCH',
    body: JSON.stringify({
      material_id: materialId,
      approved_sections: approvedSections,
      original_cv_text: originalCvText,
      save_as_base: saveAsBase,
    }),
  });
}

// Communications generation
export async function generateComm(data: import('./types').CommGenerateRequest): Promise<import('./types').CommGenerateResponse> {
  await ensureAiCreditsAvailable();
  return apiFetch<import('./types').CommGenerateResponse>('/comms/generate', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function saveComm(data: import('./types').CommSaveRequest): Promise<import('./types').CommSaveResponse> {
  return apiFetch<import('./types').CommSaveResponse>('/comms/save', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function getHermesRecommendations(): Promise<HermesRecommendation[]> {
  const raw = await apiFetch<{ data: HermesRecommendation[] } | HermesRecommendation[]>('/hermes/recommendations?status=pending');
  return Array.isArray(raw) ? raw : raw.data ?? [];
}

export async function approveHermesRecommendation(id: string): Promise<{ id: string; status: string }> {
  return apiFetch<{ id: string; status: string }>(`/hermes/recommendations/${id}/approve`, {
    method: 'POST',
  });
}

export async function dismissHermesRecommendation(id: string): Promise<{ id: string; status: string }> {
  return apiFetch<{ id: string; status: string }>(`/hermes/recommendations/${id}/dismiss`, {
    method: 'POST',
  });
}

export async function applyHermesRecommendation(id: string): Promise<{ id: string; status: string; application_id: string; application_status: string; suggested_status: string }> {
  return apiFetch<{ id: string; status: string; application_id: string; application_status: string; suggested_status: string }>(`/hermes/recommendations/${id}/apply`, {
    method: 'POST',
  });
}

// ── Apply Assistant ─────────────────────────────────────────────────────────

export async function getApplyAssistantData(jobId: string): Promise<import('./types').ApplyAssistantData> {
  return apiFetch<import('./types').ApplyAssistantData>(`/apply-assistant/${jobId}`);
}

export async function generatePitch(jobId: string): Promise<{ pitch: string }> {
  await ensureAiCreditsAvailable();
  return apiFetch<{ pitch: string }>(`/apply-assistant/${jobId}/generate-pitch`, { method: 'POST' });
}

// Application Questions
export interface AppQuestion {
  text: string;
  type: 'text' | 'textarea' | 'select' | 'radio';
  options?: { value: string; text: string }[];
  maxLength?: number;
  isRequired?: boolean;
}

export interface DraftedAnswer {
  question: string;
  answer: string;
}

export async function draftAnswers(
  jobId: string,
  questions: AppQuestion[],
): Promise<{ answers: DraftedAnswer[] }> {
  return apiFetch<{ answers: DraftedAnswer[] }>(`/apply-assistant/${jobId}/draft-answer`, {
    method: 'POST',
    body: JSON.stringify({ questions }),
    timeoutMs: 60_000,
  });
}

// Persisted Application Questions
export interface SavedAppQuestion {
  id: string;
  question_text: string;
  question_type: string;
  is_required: boolean;
  max_length?: number | null;
  options?: { value: string; text: string }[] | null;
  drafted_answer: string;
}

export async function getAppQuestions(jobId: string): Promise<SavedAppQuestion[]> {
  const raw = await apiFetch<{ data: SavedAppQuestion[] }>(`/app-questions/${jobId}`);
  return raw.data ?? [];
}

export async function saveAppQuestions(
  jobId: string,
  questions: { question_text: string; question_type?: string; is_required?: boolean; max_length?: number; options?: unknown; drafted_answer?: string }[],
): Promise<{ saved: number }> {
  return apiFetch<{ saved: number }>(`/app-questions/${jobId}`, {
    method: 'POST',
    body: JSON.stringify({ questions }),
  });
}

export async function updateAppQuestion(jobId: string, questionId: string, draftedAnswer: string): Promise<void> {
  await apiFetch(`/app-questions/${jobId}/${questionId}`, {
    method: 'PATCH',
    body: JSON.stringify({ drafted_answer: draftedAnswer }),
  });
}

export interface ParsedProfile {
  full_name: string | null;
  location: string | null;
  current_title: string | null;
  current_company: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  skills: string[];
  experience_years: number | null;
  target_roles: string[];
  summary: string | null;
  base_cv_markdown?: string | null;
  confidence: 'high' | 'low' | 'failed';
  message: string;
}

export async function parseCV(
  payload: { type: 'file'; file: File } | { type: 'linkedin'; url: string }
): Promise<ParsedProfile> {
  const token = await getAuthToken();
  const form = new FormData();
  if (payload.type === 'file') {
    form.append('file', payload.file);
  } else {
    form.append('linkedin_url', payload.url);
  }
  // Do NOT set Content-Type — browser sets it automatically with boundary
  const res = await fetch(`${BASE_URL}/onboarding/parse-cv`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  if (!res.ok) {
    let message = `parse-cv failed: ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) message = body.detail;
      else if (body?.message) message = body.message;
    } catch {
      try {
        const text = await res.text();
        if (text) message = text;
      } catch {}
    }
    throw Object.assign(new Error(message), { status: res.status });
  }
  return res.json();
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export async function adminListUsers(params: {
  search?: string;
  is_active?: boolean;
  role?: string;
  limit?: number;
  offset?: number;
}): Promise<{ data: AdminUserRecord[]; total: number }> {
  const q = new URLSearchParams();
  if (params.search) q.set('search', params.search);
  if (params.is_active !== undefined) q.set('is_active', String(params.is_active));
  if (params.role) q.set('role', params.role);
  if (params.limit) q.set('limit', String(params.limit));
  if (params.offset) q.set('offset', String(params.offset));
  return apiFetch<{ data: AdminUserRecord[]; total: number }>(`/admin/users?${q}`);
}

export async function adminGetUser(userId: string): Promise<AdminUserDetail> {
  return apiFetch<AdminUserDetail>(`/admin/users/${userId}`);
}

export async function adminPatchRole(userId: string, role: string): Promise<void> {
  await apiFetch(`/admin/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export async function adminPatchStatus(userId: string, is_active: boolean): Promise<void> {
  await apiFetch(`/admin/users/${userId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active }),
  });
}

export async function adminDeleteUser(userId: string): Promise<void> {
  await apiFetch(`/admin/users/${userId}`, { method: 'DELETE' });
}

export async function adminResetWizard(
  userId: string,
  options: { clear_imported_fields?: boolean; clear_scan_data?: boolean } = {},
): Promise<{ reset: boolean; user_id: string; clear_imported_fields: boolean; clear_scan_data: boolean }> {
  return apiFetch<{ reset: boolean; user_id: string; clear_imported_fields: boolean; clear_scan_data: boolean }>(
    '/admin/users/reset-wizard',
    {
      method: 'POST',
      body: JSON.stringify({
        user_id: userId,
        ...options,
      }),
    },
  );
}

export async function adminMetricsDaily(): Promise<{ data: DailyMetric[] }> {
  return apiFetch<{ data: DailyMetric[] }>('/admin/metrics/daily');
}

export async function adminTopConsumers(days = 7): Promise<{ data: TopConsumer[]; days: number }> {
  return apiFetch<{ data: TopConsumer[]; days: number }>(`/admin/usage/top-consumers?days=${days}`);
}

export async function adminSystemCosts(days = 30): Promise<SystemCosts> {
  return apiFetch<SystemCosts>(`/admin/usage/system-costs?days=${days}`);
}

export async function adminBrightDataReconciliation(days = 30): Promise<BrightDataReconciliation> {
  return apiFetch<BrightDataReconciliation>(`/admin/usage/brightdata-reconciliation?days=${days}`);
}

export async function adminBrightDataBalance(days = 30): Promise<BrightDataBalanceSnapshot> {
  return apiFetch<BrightDataBalanceSnapshot>(`/admin/usage/brightdata-balance?days=${days}`);
}

export async function adminReferralStats(): Promise<ReferralAdminStats> {
  return apiFetch<ReferralAdminStats>('/admin/referrals/stats');
}

export async function adminAuditLog(params: {
  event_type?: string;
  profile_id?: string;
  is_success?: boolean;
  start_date?: string;
  end_date?: string;
  limit?: number;
  offset?: number;
}): Promise<AuditLogPage> {
  const q = new URLSearchParams();
  if (params.event_type) q.set('event_type', params.event_type);
  if (params.profile_id) q.set('profile_id', params.profile_id);
  if (params.is_success !== undefined) q.set('is_success', String(params.is_success));
  if (params.start_date) q.set('start_date', params.start_date);
  if (params.end_date) q.set('end_date', params.end_date);
  if (params.limit) q.set('limit', String(params.limit));
  if (params.offset) q.set('offset', String(params.offset));
  return apiFetch<AuditLogPage>(`/admin/audit-log?${q}`);
}

// ─── Connections ──────────────────────────────────────────────────────────────

export async function uploadConnections(file: File): Promise<{ imported: number }> {
  const token = await getAuthToken();
  const form = new FormData();
  form.append('file', file);
  // Do NOT set Content-Type — browser sets it automatically with multipart boundary
  const res = await fetch(`${BASE_URL}/connections/upload/`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  if (!res.ok) throw new Error(`uploadConnections failed: ${res.status}`);
  return res.json();
}

export async function getConnections(): Promise<ConnectionsResponse> {
  return apiFetch<ConnectionsResponse>('/connections/');
}

export async function getConnectionInsights(): Promise<ConnectionInsights> {
  return apiFetch<ConnectionInsights>('/connections/insights');
}

export async function updateConnection(connectionId: string, data: Partial<Connection>): Promise<{ status: string }> {
  return apiFetch<{ status: string }>(`/connections/${connectionId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function logConnectionTouchpoint(
  connectionId: string,
  data: {
    channel: string;
    direction?: string;
    subject?: string;
    body?: string;
    status?: string;
    next_followup_at?: string;
  },
): Promise<{ status: string; touchpoint: ConnectionTouchpoint; connection: Connection }> {
  return apiFetch<{ status: string; touchpoint: ConnectionTouchpoint; connection: Connection }>(
    `/connections/${connectionId}/touch`,
    { method: 'POST', body: JSON.stringify(data) },
  );
}

export async function deleteConnections(): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>('/connections/', { method: 'DELETE' });
}

// Referrals
export interface ReferralStats {
  code: string;
  url: string;
  signed_up: number;
  rewarded: number;
  credits_earned_usd: number;
}

export async function getReferralStats(): Promise<ReferralStats> {
  return apiFetch<ReferralStats>('/referrals/stats');
}

export async function claimReferral(code: string): Promise<{ claimed: boolean; reason?: string }> {
  return apiFetch<{ claimed: boolean; reason?: string }>('/referrals/claim', {
    method: 'POST',
    body: JSON.stringify({ referral_code: code }),
  });
}

export async function sendBetaInvites(emails: string[]): Promise<{ sent: string[]; skipped: string[]; failed: string[]; invite_urls: Record<string, string> }> {
  return apiFetch('/admin/invites', { method: 'POST', body: JSON.stringify({ emails }) });
}

export async function getRecentInvites(): Promise<{ email: string; invited_at: string; used_at: string | null; expires_at: string | null; status: string; plan: string; credits_limit: number }[]> {
  return apiFetch('/admin/invites/recent');
}

export async function provisionFromInvite(token: string): Promise<{ provisioned: boolean; plan?: string; credits?: number }> {
  return apiFetch(`/me/provision-from-invite?token=${encodeURIComponent(token)}`, { method: 'POST' });
}

// ─── Shares ───────────────────────────────────────────────────────────────────

export interface ShareLink {
  id: string;
  material_id: string;
  material_title: string;
  name: string | null;
  status: string;
  expires_at: string | null;
  revoked_at: string | null;
  view_count: number;
  download_pdf_count: number;
  download_docx_count: number;
  last_accessed_at: string | null;
  created_at: string;
}

export async function createShare(materialId: string, name?: string, expiresAt?: string): Promise<{ share_id: string; raw_token: string; status: string }> {
  return apiFetch('/shares', {
    method: 'POST',
    body: JSON.stringify({ material_id: materialId, name: name || undefined, expires_at: expiresAt || undefined }),
  });
}

export async function getShares(): Promise<ShareLink[]> {
  return apiFetch<ShareLink[]>('/shares');
}

export async function revokeShare(shareId: string): Promise<{ status: string }> {
  return apiFetch(`/shares/${shareId}/revoke`, { method: 'PATCH' });
}

export async function deleteShare(shareId: string): Promise<{ status: string }> {
  return apiFetch(`/shares/${shareId}`, { method: 'DELETE' });
}

export async function getPublicShare(token: string): Promise<{ title: string; candidate_name: string }> {
const response = await fetch(`${BASE_URL}/public/share/${token}`);
if (!response.ok) throw new Error('Share link not found or expired');
return response.json();
}

export async function listChatConversations(): Promise<import('./types').ChatConversationListItem[]> {
  const response = await apiFetch<{ data: import('./types').ChatConversationListItem[] }>('/chat/conversations');
  return response.data;
}

export async function getChatConversation(conversationId: string): Promise<import('./types').ChatConversation> {
  return apiFetch<import('./types').ChatConversation>(`/chat/conversations/${conversationId}`);
}

export async function sendChatMessage(
  data: import('./types').ChatSendRequest,
): Promise<import('./types').ChatSendResponse> {
  return apiFetch<import('./types').ChatSendResponse>('/chat/send', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function deleteChatConversation(conversationId: string): Promise<{ archived: boolean }> {
  return apiFetch<{ archived: boolean }>(`/chat/conversations/${conversationId}`, { method: 'DELETE' });
}

export interface RescoreResult {
  profile_id: string;
  total: number;
  strong_matches_old?: number;
  strong_matches_new?: number;
  min_score?: number;
  max_score?: number;
  distribution?: Record<string, number>;
  dry_run?: boolean;
  rescored?: number;
}

export async function rescoreJobs(dryRun: boolean): Promise<RescoreResult> {
  return apiFetch<RescoreResult>(`/scan/rescore${dryRun ? '?dry_run=true' : ''}`, { method: 'POST' });
}
