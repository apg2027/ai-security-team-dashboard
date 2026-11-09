export interface JobListing {
  id: string;
  source: string;
  source_id: string;
  source_url?: string;
  apply_url?: string;
  title: string;
  company_name?: string;
  company_id?: string;
  location?: string;
  is_remote: boolean;
  salary_min?: number;
  salary_max?: number;
  salary_currency?: string;
  description?: string;
  requirements?: string;
  seniority_level?: string;
  employment_type?: string;
  posted_at?: string;
  match_score: number;
  tailored_cv_count?: number;
  tailored_cv_status?: string | null;
  score_breakdown?: ScoreBreakdown;
  score_breakdown_meta?: ScoreBreakdownMeta;
  ats_system?: string;
  apply_friction?: { level: number; label: string; ats: string } | null;
  alt_sources?: { source: string; source_url: string; source_id?: string; ats_system?: string }[];
  status: string;
  discovered_at: string;
  company?: Company;
}

export interface ScoreBreakdown {
  skill_match: number;
  salary_fit: number;
  location_match: number;
  company_rating: number;
  recency: number;
  seniority_match: number;
}

export interface ScoreBreakdownSignalMeta {
  placeholder?: boolean;
  reasons?: string[];
  display_value?: string;
}

export interface ScoreBreakdownMeta {
  skill_match?: ScoreBreakdownSignalMeta;
  salary_fit?: ScoreBreakdownSignalMeta;
  location_match?: ScoreBreakdownSignalMeta;
  company_rating?: ScoreBreakdownSignalMeta;
  recency?: ScoreBreakdownSignalMeta;
  seniority_match?: ScoreBreakdownSignalMeta;
}

export interface Company {
  id: string;
  name: string;
  linkedin_url?: string;
  website?: string;
  industry?: string;
  size?: string;
  description?: string;
  glassdoor_rating?: number;
  headquarters?: string;
}

export interface JobContact {
  id: string;
  first_name: string | null;
  last_name: string | null;
  company: string;
  title: string | null;
  connected_on: string | null;
  relationship?: string | null;
  notes?: string | null;
  company_id?: string | null;
  job_listing_id?: string | null;
  priority?: number;
  source?: string | null;
  source_url?: string | null;
  next_followup_at?: string | null;
  last_contacted_at?: string | null;
  last_outreach_channel?: string | null;
  last_outreach_status?: string | null;
  last_outreach_at?: string | null;
  created_at?: string;
}

export interface JobContactsResponse {
  company_name: string | null;
  normalized_company?: string;
  contacts: JobContact[];
  total: number;
}

export interface Application {
  id: string;
  job_listing_id: string;
  status: string;
  applied_at?: string;
  applied_via?: string;
  application_url?: string;
  referral_contact?: string;
  notes?: string;
  next_action?: string;
  next_action_date?: string;
  salary_offered?: number;
  created_at: string;
  updated_at: string;
  job?: JobListing;
}

export interface ManualApplicationDetails {
  job_title: string;
  company_name: string;
  location?: string;
  is_remote?: boolean;
  source_url?: string;
  description?: string;
  status?: string;
  notes?: string;
}

export interface ApplicationEvent {
  id: string;
  application_id: string;
  from_status?: string;
  to_status: string;
  notes?: string;
  event_date: string;
}

export interface Material {
  id: string;
  job_listing_id: string;
  type: string;
  title?: string;
  body?: string;
  pdf_url?: string;
  ai_model?: string;
  tokens_used: number;
  status: string;
  template_id?: string | null;
  source_job_listing_id?: string | null;
  ats_score?: number | null;
  ats_feedback?: {
    summary?: string;
    strengths?: string[];
    gaps?: string[];
    recommendations?: string[];
  } | null;
  version_label?: string | null;
  parent_material_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GamificationMetadata {
  achievements?: string[];
  awarded_events?: Record<string, string>;
  daily?: {
    date?: string;
    completed_actions?: string[];
    goal?: number;
  };
  streak_count?: number;
  last_active_at?: string;
  total_scans?: number;
  total_tailored?: number;
  total_applied?: number;
}

export type MomentumTone = 'strong' | 'steady' | 'slowing' | 'stalled';
export type MomentumActionKind = 'risk' | 'opportunity';

export interface MomentumHealthComponent {
  key: string;
  label: string;
  score: number;
  hint: string;
}

export interface MomentumUpcomingInterview {
  company: string | null;
  when_label: string;
  when: string;
}

export interface MomentumAction {
  id: string;
  kind: MomentumActionKind;
  title: string;
  reason: string;
  cta: string;
  href: string | null;
}

export interface Momentum {
  verdict: { tone: MomentumTone; headline: string };
  health: { score: number; word: string; breakdown: MomentumHealthComponent[] };
  stats: {
    applied: { n: number; delta: number };
    responses: { n: number; rate: number };
    interviews: { n: number; next: MomentumUpcomingInterview | null };
    stale: { n: number; oldest_days: number | null };
  };
  weekly_goal: { target: number; done: number; active_weeks: number };
  actions: MomentumAction[];
  milestones: string[];
}

export interface UserProfile {
  id: string;
  username: string;
  role?: string;
  full_name?: string;
  email?: string;
  picture?: string | null;
  phone?: string;
  location?: string;
  linkedin_url?: string;
  portfolio_url?: string;
  headline?: string;
  profile_summary?: string;
  open_to_work?: boolean;
  linkedin_audit_score?: number | null;
  country?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  address_line?: string;
  current_title?: string;
  current_company?: string;
  profile_hydrated_at?: string;
  is_system_account?: boolean;
  inbound_parse_token?: string | null;
  inbox_sync_consent_at?: string | null;
  inbox_sync_enabled_at?: string | null;
  inbox_sync_status?: 'disabled' | 'pending' | 'active' | 'error' | string;
  inbox_sync_last_seen_at?: string | null;
  inbox_sync_last_error?: string | null;
  subscription_status?: string;
  visa_status?: string;
  notice_period?: string;
  start_date?: string;
  gender?: string;
  ethnicity?: string;
  veteran_status?: string;
  disability_status?: string;
  onboarding_completed?: boolean;
  job_search_role?: string;
  job_search_seniority?: string;
  job_search_active?: boolean;
  target_roles: string[];
  target_locations: string[];
  skills: string[];
  experience_years: number;
  salary_min?: number;
  salary_max?: number;
  salary_currency: string;
  base_cv_markdown?: string;
  base_cover_letter_markdown?: string;
  summary?: string;
  preferences: Record<string, unknown>;
  enabled_boards?: string[];
  digest_frequency?: 'daily' | 'weekly' | 'off';
  digest_min_score?: number;
  xp?: number;
  gamification_metadata?: GamificationMetadata;
  created_at: string;
  updated_at: string;
}

export interface Reminder {
  id: string;
  application_id: string;
  type: string;
  title: string;
  due_date: string;
  completed: boolean;
  created_at?: string;
  job_listing_id?: string;
  job_title?: string;
  company_name?: string;
}

export interface ScanLog {
  id: string;
  board?: string;
  source?: string;
  search_query?: Record<string, unknown>;
  jobs_found: number;
  jobs_new: number;
  duration_seconds?: number;
  status?: string;
  error_log?: string;
  scrape_status?: string;
  brightdata_requests?: number;
  source_breakdown?: Record<string, {
    raw?: number;
    new?: number;
    seen_before?: number;
    status?: string;
    query_count?: number;
    freshness_days?: number;
    strategy?: string;
  }>;
  enabled_boards?: string[];
  scanned_at: string;
}

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'down';
  db?: boolean;
  last_scan_at?: string;
  jobs_count: number;
  applications_count: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

export interface ApiError {
  message: string;
  status: number;
}

export interface JobFilters {
  search?: string;
  status?: string;
  source?: string;
  location?: string;
  min_score?: number;
  salary_min?: number;
  salary_max?: number;
  sort_by?: 'match_score' | 'discovered_at' | 'company_name';
  sort_order?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

export interface KeywordItem {
  keyword: string;
  tier: 'direct' | 'adjacent' | 'missing';
  evidence: string | null;
  suggestion: string | null;
}

export interface KeywordAnalysis {
  keywords: KeywordItem[];
  summary: {
    total: number;
    direct: number;
    adjacent: number;
    missing: number;
  };
}

export interface SectionEdit {
  section_name: string;
  original_text: string;
  rewritten_text: string;
  changes: {
    keyword: string;
    tier: 'direct' | 'adjacent';
    rationale: string;
  }[];
  confidence: number;
  error?: string;
}

export interface TailorCvResult {
  keyword_analysis: KeywordAnalysis;
  section_edits: SectionEdit[];
  total_tokens: number;
  material_id: string;
}

export interface MetricsPrompt {
  section_id: string;
  title: string;
  question: string;
  snippet: string;
}

export interface TailorAnalyzeResult {
  material_id: string;
  keyword_analysis: TailorCvResult['keyword_analysis'];
  metrics_prompts: MetricsPrompt[];
}

export interface TailorExecuteResult {
  material_id: string;
  keyword_analysis: TailorCvResult['keyword_analysis'];
  section_edits: SectionEdit[];
  total_tokens: number;
}

export interface CoverLetterResult {
  body: string;
  tone: string;
  key_points: string[];
  tokens_used: number;
  material_id: string;
}

export interface ResumeKeywordResult {
  keyword: string;
  weight: number;
  evidence?: string | null;
  suggestion?: string | null;
}

export interface ResumeVersionRecord {
  id: string;
  material_id?: string | null;
  title: string;
  ats_score?: number | null;
  keywords_found: ResumeKeywordResult[];
  keywords_missing: ResumeKeywordResult[];
  version_label?: string | null;
  created_at: string;
}

export interface ResumeAnalysisResult {
  job: {
    id: string;
    title?: string | null;
    company_name?: string | null;
    location?: string | null;
    ats_system?: string | null;
  };
  source: {
    source: string;
    material_id?: string | null;
    title?: string | null;
    version_label?: string | null;
  };
  score: number;
  coverage: number;
  candidate_count: number;
  keywords_found: ResumeKeywordResult[];
  keywords_missing: ResumeKeywordResult[];
  feedback: {
    summary: string;
    strengths: string[];
    gaps: string[];
    recommendations: string[];
  };
  versions: ResumeVersionRecord[];
}

export interface ResumeVersionResponse {
  material_id: string;
  version: ResumeVersionRecord;
  analysis: ResumeAnalysisResult;
}

export interface LinkedInAuditFinding {
  field: string;
  title: string;
  detail: string;
  action: string;
  status: 'good' | 'warning' | 'missing';
}

export interface LinkedInAuditRecord {
  id: string;
  profile_id?: string;
  audit_type: string;
  score: number;
  findings: LinkedInAuditFinding[];
  recommendations: string[];
  created_at: string;
}

export interface LinkedInAuditResult {
  profile: UserProfile;
  audit: {
    score: number;
    summary: string;
    findings: LinkedInAuditFinding[];
    recommendations: string[];
  };
  latest_saved_audit: LinkedInAuditRecord | null;
  history: LinkedInAuditRecord[];
}

export interface MockInterviewQuestion {
  id: string;
  kind: string;
  prompt: string;
  focus: string;
  suggested_points: string[];
}

export interface MockInterviewSession {
  id: string;
  profile_id: string;
  job_listing_id: string;
  title: string;
  score: number;
  question_set: MockInterviewQuestion[];
  responses: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface MockInterviewResult {
  session: MockInterviewSession;
  history: MockInterviewSession[];
  analysis: {
    score: number;
    summary: string[];
  };
}

// Communications generation
export type CommChannel = 'email' | 'linkedin_inmail' | 'connection_request';
export type CommDocType = 'outreach' | 'follow_up' | 'thank_you';

export interface CommGenerateRequest {
  job_listing_id: string;
  document_type: CommDocType;
  channel: CommChannel;
  inputs?: {
    recipient_name?: string;
    recipient_role?: string;
    tone?: 'formal' | 'casual';
    discussion_topic?: string;
    applied_date?: string;
  };
}

export interface CommVariation {
  tone: string;
  subject?: string | null;
  greeting?: string | null;
  body: string;
  sign_off?: string | null;
}

export interface CommGenerateResponse {
  variations: CommVariation[];
  tokens_used: number;
  model: string;
  job_title: string;
  company_name: string;
}

export interface CommSaveRequest {
  job_listing_id: string;
  document_type: CommDocType;
  channel: CommChannel;
  variation: CommVariation;
}

export interface CommSaveResponse {
  material_id: string;
  title: string;
}

export interface HermesRecommendationApplication {
  id: string;
  status: string;
  title: string | null;
  company_name: string | null;
}

export interface HermesRecommendationEmailEvent {
  id: string;
  sender: string | null;
  subject: string | null;
  received_at: string | null;
}

export interface HermesRecommendation {
  id: string;
  profile_id: string;
  application_id: string;
  type: string;
  current_status: string | null;
  suggested_status: string | null;
  reason: string | null;
  confidence: number | null;
  source: string;
  status: string;
  reviewed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  application: HermesRecommendationApplication;
  email_event: HermesRecommendationEmailEvent;
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export interface AdminUserRecord {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: 'user' | 'admin';
  is_active: boolean;
  is_system_account?: boolean;
  created_at: string;
}

export interface AdminUserDetail {
  profile: AdminUserRecord & { auth0_sub?: string };
  usage: { resource_type: string; total: number }[];
  recent_audit: AuditEvent[];
}

export interface AuditEvent {
  id?: string;
  event_type: string;
  is_success: boolean;
  ip_address: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  user_email?: string;
}

export interface DailyMetric {
  date: string;
  new_signups: number;
  active_users: number;
}

export interface TopConsumer {
  email: string;
  full_name: string;
  profile_id: string;
  total_quantity: number;
  resource_types: number;
}

export interface SystemCostDay {
  date: string;
  scans: number;
  brightdata_requests: number;
  jobs_new: number;
}

export interface SystemCosts {
  days: number;
  totals: {
    scan_runs: number;
    brightdata_requests: number;
    jobs_found: number;
    jobs_new: number;
  };
  daily: SystemCostDay[];
}

export interface BrightDataReconciliationDay {
  date: string;
  scan_runs: number;
  brightdata_requests: number;
  jobs_found: number;
  jobs_new: number;
  billing: Record<string, number>;
  billing_total: number;
}

export interface BrightDataReconciliation {
  days: number;
  totals: {
    scan_runs: number;
    brightdata_requests: number;
    jobs_found: number;
    jobs_new: number;
    billing_total: number;
    currency: string;
  };
  daily: BrightDataReconciliationDay[];
}

export interface BrightDataBalanceDay {
  balance_date: string;
  balance: number;
  pending_balance: number;
  currency: string;
}

export interface BrightDataBalanceSnapshot {
  days: number;
  latest: {
    balance_date: string;
    balance: number;
    pending_balance: number;
    currency: string;
    source_name: string;
    imported_at: string;
  } | null;
  daily: BrightDataBalanceDay[];
}

export interface AuditLogPage {
  data: AuditEvent[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApplyAssistantData {
  job: {
    id: string;
    title: string;
    company_name?: string;
    apply_url?: string;
    source_url?: string;
    ats_system?: string;
    source?: string;
    source_id?: string;
  };
  profile: {
    full_name: string;
    summary: string;
    skills: string[];
    linkedin_url: string;
    portfolio_url: string;
  };
  materials: {
    tailored_cv: { id: string; content: string; status: string } | null;
    cover_letter: { id: string; content: string; status: string } | null;
  };
  pitch: string | null;
}

export interface Connection {
  id: string;
  first_name: string | null;
  last_name: string | null;
  company: string;
  company_id?: string | null;
  job_listing_id?: string | null;
  title: string | null;
  connected_on: string | null;
  relationship?: string | null;
  notes?: string | null;
  priority?: number;
  source?: string | null;
  source_url?: string | null;
  next_followup_at?: string | null;
  last_contacted_at?: string | null;
  last_outreach_channel?: string | null;
  last_outreach_status?: string | null;
  last_outreach_at?: string | null;
  created_at?: string;
}

export interface ConnectionsResponse {
  connections: Connection[];
  total: number;
}

export interface ConnectionInsightCompany {
  company: string;
  total_connections: number;
  touched_connections: number;
  last_contacted_at: string | null;
}

export interface ConnectionTouchpoint {
  id: string;
  profile_id: string;
  connection_id: string;
  channel: string;
  direction: string;
  subject: string | null;
  body: string | null;
  status: string;
  created_at: string;
}

export interface ConnectionInsights {
  companies: ConnectionInsightCompany[];
  stale_contacts: Connection[];
  upcoming_followups: Connection[];
  total_companies: number;
  total_stale_contacts: number;
  total_upcoming_followups: number;
}

export interface ReferralSummary {
  total_referrals: number;
  total_rewarded: number;
  pending: number;
  unique_referrers: number;
  reward_rate: number;
  pct_from_referral: number;
}

export interface ReferralReferrer {
  email: string | null;
  referral_code: string | null;
  profile_id: string | null;
  total_referrals: number;
  rewarded: number;
  pending: number;
  reward_rate: number;
  last_referral_at: string | null;
}

export interface ReferralAdminStats {
  summary: ReferralSummary;
  referrers: ReferralReferrer[];
}

export interface ChatQuota {
  limit: number | null;
  used: number;
  remaining: number | null;
}

export interface ChatConversationListItem {
  id: string;
  profile_id: string;
  title: string;
  summary?: string | null;
  archived_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  profile_id: string;
  role: 'user' | 'assistant';
  content: string;
  tokens_used?: number | null;
  created_at?: string | null;
}

export interface ChatConversation {
  conversation: ChatConversationListItem;
  messages: ChatMessage[];
}

export interface ChatSendRequest {
  conversation_id?: string | null;
  message: string;
}

export interface ChatSendResponse extends ChatConversation {
  quota: ChatQuota;
  model?: string | null;
}
