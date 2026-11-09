import { CheckCircle2, Search, Send, Sparkles } from 'lucide-react';
import { Badge } from './Badge';
import { Stat } from './Stat';

const JOBS = [
  { title: 'Senior Product Designer', company: 'Linear', score: 94, status: 'Ready to apply' },
  { title: 'Design Systems Lead', company: 'Remote OK', score: 88, status: 'Tailored draft ready' },
  { title: 'Creative Strategist', company: 'Indeed', score: 81, status: 'Needs one tweak' },
];

export function ProductPreview() {
  return (
    <div className="marketing-glass-strong rounded-[2rem] p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-text-tertiary">Live dashboard preview</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-text-primary">Your shortlist, already ranked.</h2>
        </div>
        <Badge>
          <Sparkles className="h-3.5 w-3.5" />
          Active
        </Badge>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Stat label="Match score" value={94} detail="Strong fit for your target profile" prefix="" suffix="%" icon={<Search className="h-4 w-4" />} />
        <Stat label="Jobs tracked" value={148} detail="Across active applications" icon={<CheckCircle2 className="h-4 w-4" />} />
      </div>

      <div className="mt-5 rounded-[1.5rem] border border-border bg-surface/80 p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-text-primary">Next actions</p>
          <Badge className="text-[10px] tracking-[0.14em]">Today</Badge>
        </div>
        <div className="mt-4 space-y-3">
          {JOBS.map((job) => (
            <div
              key={job.title}
              className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface-raised px-4 py-3"
            >
              <div>
                <p className="font-medium text-text-primary">{job.title}</p>
                <p className="text-sm text-text-secondary">{job.company}</p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-text-primary">{job.score}%</p>
                <p className="text-xs text-text-tertiary">{job.status}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Resume</p>
          <p className="mt-2 text-sm font-medium text-text-primary">Tailored for this role</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Cover letter</p>
          <p className="mt-2 text-sm font-medium text-text-primary">Draft ready to send</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Outreach</p>
          <p className="mt-2 text-sm font-medium text-text-primary">Follow-up queued</p>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3 rounded-2xl border border-border bg-surface/80 px-4 py-3">
        <Send className="h-4 w-4 text-primary" />
        <p className="text-sm text-text-secondary">Everything stays legible in both themes, with depth coming from tokens only.</p>
      </div>
    </div>
  );
}
