'use client';

import { Card } from '@/components/ui/Card';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

// The pipeline stages, in the order a scan actually flows through them. Each maps
// to a Hermes agent name so we can light up the genuinely-active stage during a
// live scan. We never fabricate telemetry — latency/connectivity render only when
// the /agents/status endpoint actually returns them.
const AGENTS = [
  { id: 'gatekeeper', name: 'Gatekeeper', role: 'Auth & quota check', icon: '🔑' },
  { id: 'finder', name: 'Finder', role: 'Job sourcing & scraping', icon: '📡' },
  { id: 'matcher', name: 'Matcher', role: 'Weighted job scoring', icon: '🧠' },
  { id: 'researcher', name: 'Researcher', role: 'Company enrichment', icon: '🔍' },
  { id: 'apply', name: 'Apply', role: 'Browser application fill', icon: '📝' },
  { id: 'pipelineGovernor', name: 'Pipeline Governor', role: 'Hygiene & follow-ups', icon: '🧭' },
  { id: 'applicationReadiness', name: 'Readiness', role: 'Pre-apply quality gates', icon: '✅' },
  { id: 'materialsQa', name: 'Materials QA', role: 'CV & cover letter review', icon: '🧾' },
  { id: 'interviewBrief', name: 'Interview Brief', role: 'Interview prep packets', icon: '🎙️' },
  { id: 'referralMapper', name: 'Referral Mapper', role: 'Warm intro pathfinding', icon: '🕸️' },
  { id: 'inboxIntelligence', name: 'Inbox Intelligence', role: 'Recruiter email signals', icon: '📨' },
];

const HERMES_AGENT_BY_LOCAL_ID: Record<string, string> = {
  gatekeeper: 'jobsmgr',
  finder: 'headhunter',
  matcher: 'job_reviewer',
  researcher: 'cv_tailor',
  apply: 'application_filler',
  pipelineGovernor: 'pipeline_governor',
  applicationReadiness: 'application_readiness',
  materialsQa: 'materials_qa',
  interviewBrief: 'interview_brief',
  referralMapper: 'referral_mapper',
  inboxIntelligence: 'inbox_intelligence',
};

const LOCAL_AGENT_BY_HERMES_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(HERMES_AGENT_BY_LOCAL_ID).map(([localId, hermesName]) => [hermesName, localId]),
);

type LiveAgent = {
  name?: string;
  status?: string;
  health?: string;
  latency_ms?: number;
  connectivity?: string;
  last_task?: string;
};

type LiveData = { agents?: Record<string, LiveAgent> } | null;

function stageToActiveAgents(scanStage: string): string[] {
  const stage = String(scanStage).toLowerCase();
  if (stage === 'processing') return ['gatekeeper'];
  if (stage.includes('discover')) return ['gatekeeper', 'finder'];
  if (stage.includes('score') || stage.includes('match')) return ['gatekeeper', 'finder', 'matcher'];
  if (stage.includes('enrich') || stage.includes('complete')) {
    return ['gatekeeper', 'finder', 'matcher', 'researcher'];
  }
  return [];
}

export function AgentFleetStatus({ scanStage }: { scanStage: string }) {
  const [activeAgents, setActiveAgents] = useState<string[]>([]);
  const [liveData, setLiveData] = useState<LiveData>(null);

  const isLocalScanActive = scanStage !== 'idle' && scanStage !== 'done';
  const isLiveScanActive = liveData?.agents
    ? Object.values(liveData.agents).some((agent) => agent.status === 'working')
    : false;
  const isScanning = isLocalScanActive || isLiveScanActive;

  useEffect(() => {
    let mounted = true;
    const fetchStatus = async () => {
      try {
        const data = await apiFetch<LiveData>('/agents/status');
        if (mounted && data) setLiveData(data);
      } catch {
        // Silently ignore polling errors so UI doesn't flicker.
      }
    };
    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (isLocalScanActive) {
      setActiveAgents(stageToActiveAgents(scanStage));
      return;
    }
    if (liveData?.agents) {
      const active: string[] = [];
      Object.values(liveData.agents).forEach((agent) => {
        if (agent.status === 'working' && agent.name) {
          const localId = LOCAL_AGENT_BY_HERMES_NAME[agent.name];
          if (localId) active.push(localId);
        }
      });
      setActiveAgents(active);
      return;
    }
    setActiveAgents([]);
  }, [scanStage, liveData, isLocalScanActive]);

  const activeCount = activeAgents.length;

  return (
    <Card padding="lg" className="relative overflow-hidden">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2 w-2">
            {isScanning && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
            )}
            <span
              className={`relative inline-flex h-2 w-2 rounded-full ${
                isScanning ? 'bg-success' : 'bg-text-tertiary'
              }`}
            />
          </span>
          <h3 className="text-sm font-semibold text-text-primary">Agent Pipeline</h3>
        </div>
        <span className="text-xs font-medium text-text-tertiary">
          {isScanning ? `${activeCount} active · working` : 'Standing by'}
        </span>
      </div>

      <p className="mt-1.5 text-xs text-text-secondary">
        {isScanning
          ? 'Agents are actively working through your scan.'
          : 'The pipeline runs on schedule and when you start a scan. Idle between runs.'}
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {AGENTS.map((agent) => {
          const isActive = activeAgents.includes(agent.id);
          const liveAgent = liveData?.agents?.[HERMES_AGENT_BY_LOCAL_ID[agent.id]];
          const isDegraded = liveAgent?.health === 'degraded';
          return (
            <div
              key={agent.id}
              className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors duration-300 ${
                isActive
                  ? 'border-primary/40 bg-primary/[0.06]'
                  : 'border-border/60 bg-surface-raised/30'
              }`}
              title={liveAgent?.last_task || agent.role}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base transition-all duration-300 ${
                  isActive
                    ? 'bg-primary/15'
                    : 'bg-surface/40 opacity-60 grayscale'
                }`}
                aria-hidden="true"
              >
                {agent.icon}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`truncate text-xs font-semibold ${
                    isActive ? 'text-text-primary' : 'text-text-secondary'
                  }`}
                >
                  {agent.name}
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-text-tertiary">
                  {isActive ? (
                    <>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                      Working
                    </>
                  ) : isDegraded ? (
                    <>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                      Degraded
                    </>
                  ) : (
                    <span className="truncate">{agent.role}</span>
                  )}
                  {typeof liveAgent?.latency_ms === 'number' && (
                    <span className="ml-auto shrink-0 font-mono text-xs text-text-tertiary/70">
                      {liveAgent.latency_ms}ms
                    </span>
                  )}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
