'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { useRequireAuth } from '@/lib/useRequireAuth';
import {
  getConnections,
  getConnectionInsights,
  uploadConnections,
  deleteConnections,
  logConnectionTouchpoint,
} from '@/lib/api';
import type {
  Connection,
  ConnectionInsights,
} from '@/lib/types';

function formatDate(value?: string | null) {
  if (!value) return 'Not set';
  return new Date(value).toLocaleDateString();
}

function NetworkSkeleton() {
  return (
    <div className="space-y-6">
      <Card padding="lg">
        <Skeleton className="h-7 w-40 mb-2" />
        <Skeleton className="h-4 w-72" />
      </Card>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} padding="lg">
            <Skeleton className="h-4 w-24 mb-2" />
            <Skeleton className="h-8 w-16" />
          </Card>
        ))}
      </div>
      <Card padding="lg">
        <Skeleton className="h-5 w-48 mb-3" />
        <Skeleton className="h-10 w-full" />
      </Card>
    </div>
  );
}

function ConnectionCard({
  connection,
  onSaved,
}: {
  connection: Connection;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [channel, setChannel] = useState('email');
  const [direction, setDirection] = useState('outbound');
  const [status, setStatus] = useState('sent');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [nextFollowupAt, setNextFollowupAt] = useState('');

  const fullName = [connection.first_name, connection.last_name].filter(Boolean).join(' ').trim() || 'Unnamed contact';

  async function handleLogTouchpoint() {
    setSaving(true);
    try {
      await logConnectionTouchpoint(connection.id, {
        channel,
        direction,
        status,
        subject: subject || undefined,
        body: body || undefined,
        next_followup_at: nextFollowupAt || undefined,
      });
      toast('Touchpoint logged', 'success');
      setSubject('');
      setBody('');
      setNextFollowupAt('');
      onSaved();
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to log touchpoint.';
      toast(message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-card-border bg-card p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-text-primary">{fullName}</p>
          <p className="text-xs text-text-secondary mt-0.5">
            {connection.title || 'No title'} {connection.company ? `• ${connection.company}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {connection.relationship && (
            <Badge colorClass="text-text-secondary" bgClass="bg-card-hover" borderClass="border-border-subtle">
              {connection.relationship}
            </Badge>
          )}
          {connection.priority ? (
            <Badge colorClass="text-warning" bgClass="bg-warning/10" borderClass="border-warning/20">
              Priority {connection.priority}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <p className="text-text-tertiary">Connected</p>
          <p className="text-text-secondary mt-0.5">{formatDate(connection.connected_on)}</p>
        </div>
        <div>
          <p className="text-text-tertiary">Last touch</p>
          <p className="text-text-secondary mt-0.5">{formatDate(connection.last_contacted_at)}</p>
        </div>
        <div>
          <p className="text-text-tertiary">Next follow-up</p>
          <p className="text-text-secondary mt-0.5">{formatDate(connection.next_followup_at)}</p>
        </div>
        <div>
          <p className="text-text-tertiary">Source</p>
          <p className="text-text-secondary mt-0.5">{connection.source || 'linkedin_csv'}</p>
        </div>
      </div>

      {connection.notes && (
        <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-line">
          {connection.notes}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="text-xs text-text-tertiary">Channel</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} className="w-full rounded-md border border-card-border bg-background px-3 h-9 text-sm">
            <option value="email">Email</option>
            <option value="linkedin">LinkedIn</option>
            <option value="in_person">In person</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs text-text-tertiary">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full rounded-md border border-card-border bg-background px-3 h-9 text-sm">
            <option value="sent">Sent</option>
            <option value="replied">Replied</option>
            <option value="scheduled">Scheduled</option>
            <option value="draft">Draft</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs text-text-tertiary">Direction</span>
          <select value={direction} onChange={(e) => setDirection(e.target.value)} className="w-full rounded-md border border-card-border bg-background px-3 h-9 text-sm">
            <option value="outbound">Outbound</option>
            <option value="inbound">Inbound</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs text-text-tertiary">Follow-up</span>
          <input value={nextFollowupAt} onChange={(e) => setNextFollowupAt(e.target.value)} type="date" className="w-full rounded-md border border-card-border bg-background px-3 h-9 text-sm" />
        </label>
      </div>

      <label className="space-y-1 block">
        <span className="text-xs text-text-tertiary">Subject</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full rounded-md border border-card-border bg-background px-3 h-9 text-sm" placeholder="Intro request" />
      </label>

      <label className="space-y-1 block">
        <span className="text-xs text-text-tertiary">Note</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm"
          placeholder="What was discussed?"
        />
      </label>

      <div className="flex items-center justify-between gap-3">
        <Link href="/jobs" className="text-xs font-medium text-primary hover:underline">
          Back to jobs
        </Link>
        <Button size="sm" onClick={handleLogTouchpoint} loading={saving}>
          Log touchpoint
        </Button>
      </div>
    </div>
  );
}

export default function NetworkPage() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast } = useToast();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [insights, setInsights] = useState<ConnectionInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    const [connectionData, insightData] = await Promise.all([
      getConnections(),
      getConnectionInsights(),
    ]);
    setConnections(connectionData.connections ?? []);
    setInsights(insightData);
  }, []);

  async function refresh() {
    await loadData();
  }

  async function handleUpload(file: File) {
    setImporting(true);
    try {
      const result = await uploadConnections(file);
      toast(`${result.imported} connections imported`, 'success');
      await refresh();
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Upload failed.';
      toast(message, 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleDeleteAll() {
    setImporting(true);
    try {
      await deleteConnections();
      toast('Connections removed', 'success');
      await refresh();
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to remove connections.';
      toast(message, 'error');
    } finally {
      setImporting(false);
    }
  }

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;

    async function load() {
      try {
        await loadData();
      } catch (err) {
        if (cancelled) return;
        const message = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load network CRM.';
        toast(message, 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [authLoading, loadData, toast]);

  const grouped = useMemo(() => {
    const map = new Map<string, Connection[]>();
    for (const connection of connections) {
      const company = (connection.company || 'Unknown company').trim() || 'Unknown company';
      const list = map.get(company) ?? [];
      list.push(connection);
      map.set(company, list);
    }
    return Array.from(map.entries()).map(([company, items]) => ({
      company,
      items: items.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)),
    })).sort((a, b) => b.items.length - a.items.length || a.company.localeCompare(b.company));
  }, [connections]);

  if (authLoading || loading) {
    return <div className="p-6 max-w-dashboard mx-auto"><NetworkSkeleton /></div>;
  }

  const staleContacts = insights?.stale_contacts ?? [];
  const upcomingFollowups = insights?.upcoming_followups ?? [];

  return (
    <div className="p-6 max-w-dashboard mx-auto space-y-6">
      <Card padding="lg" className="border-primary/20 bg-primary/5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold text-text-primary">Network CRM</h1>
            <p className="text-sm text-text-secondary mt-1">
              Track people, follow-ups, and outreach history alongside the jobs they can warm up.
            </p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="cursor-pointer">
              <input
                type="file"
                accept=".csv,.zip"
                className="sr-only"
                disabled={importing}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUpload(file);
                  e.currentTarget.value = '';
                }}
              />
              <span className="text-sm font-medium text-primary hover:underline">
                {importing ? 'Importing...' : 'Upload CSV / ZIP'}
              </span>
            </label>
            {connections.length > 0 && (
              <button
                type="button"
                onClick={() => void handleDeleteAll()}
                disabled={importing}
                className="text-sm font-medium text-text-secondary hover:text-danger transition-colors"
              >
                Clear all
              </button>
            )}
            <Link href="/profile" className="text-sm font-medium text-primary hover:underline">
              Manage imports
            </Link>
          </div>
        </div>
      </Card>

      <Card padding="lg" className="border-border-subtle bg-card/80 space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">How to import</h2>
          <p className="text-sm text-text-secondary mt-1">
            Download your LinkedIn data export from Settings & Privacy, then upload the CSV or ZIP file here.
          </p>
        </div>
        <ol className="list-decimal pl-5 space-y-1 text-sm text-text-secondary">
          <li>Open LinkedIn Settings &amp; Privacy and go to Data privacy.</li>
          <li>Request a copy of your data, choose Connections, and wait for the export.</li>
          <li>Upload the CSV or ZIP from this screen.</li>
        </ol>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card padding="md"><p className="text-xs text-text-tertiary uppercase tracking-wide">Connections</p><p className="text-2xl font-semibold text-text-primary mt-2">{connections.length}</p></Card>
        <Card padding="md"><p className="text-xs text-text-tertiary uppercase tracking-wide">Companies</p><p className="text-2xl font-semibold text-text-primary mt-2">{insights?.total_companies ?? grouped.length}</p></Card>
        <Card padding="md"><p className="text-xs text-text-tertiary uppercase tracking-wide">Stale contacts</p><p className="text-2xl font-semibold text-text-primary mt-2">{insights?.total_stale_contacts ?? staleContacts.length}</p></Card>
        <Card padding="md"><p className="text-xs text-text-tertiary uppercase tracking-wide">Next follow-ups</p><p className="text-2xl font-semibold text-text-primary mt-2">{insights?.total_upcoming_followups ?? upcomingFollowups.length}</p></Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card padding="lg" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">Log touchpoint</h2>
            <p className="text-sm text-text-secondary mt-1">Record a call, email, intro, or follow-up against a contact.</p>
          </div>
          {connections.length > 0 ? (
            <div className="space-y-4">
              {connections.slice(0, 4).map((connection) => (
                <ConnectionCard key={connection.id} connection={connection} onSaved={loadData} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-text-secondary">Upload your LinkedIn CSV first to start tracking outreach.</p>
          )}
        </Card>

        <Card padding="lg" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">Upcoming follow-ups</h2>
            <p className="text-sm text-text-secondary mt-1">Contacts that already need another touch.</p>
          </div>
          {upcomingFollowups.length > 0 ? (
            <div className="space-y-3">
              {upcomingFollowups.map((contact) => (
                <div key={contact.id} className="rounded-lg border border-card-border bg-card-hover p-4">
                  <p className="text-sm font-medium text-text-primary">{[contact.first_name, contact.last_name].filter(Boolean).join(' ') || 'Unnamed contact'}</p>
                  <p className="text-xs text-text-secondary mt-0.5">{contact.company}</p>
                  <p className="text-xs text-text-tertiary mt-2">Follow-up: {formatDate(contact.next_followup_at)}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-text-secondary">No follow-ups scheduled yet.</p>
          )}
        </Card>
      </div>

      <Card padding="lg" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">Company groups</h2>
          <p className="text-sm text-text-secondary mt-1">People grouped by employer so you can focus warm intros where they matter.</p>
        </div>
        <div className="space-y-4">
          {grouped.map((group) => (
            <div key={group.company} className="rounded-xl border border-card-border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-text-primary">{group.company}</p>
                  <p className="text-xs text-text-tertiary mt-0.5">{group.items.length} contacts</p>
                </div>
                <Badge colorClass="text-text-secondary" bgClass="bg-card-hover" borderClass="border-border-subtle">
                  {group.items.filter((item) => item.last_contacted_at).length} touched
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                {group.items.map((item) => (
                  <Badge key={item.id} colorClass="text-text-secondary" bgClass="bg-background" borderClass="border-card-border">
                    {[item.first_name, item.last_name].filter(Boolean).join(' ') || 'Unnamed'}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {staleContacts.length > 0 && (
        <Card padding="lg" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">Stale contacts</h2>
            <p className="text-sm text-text-secondary mt-1">These people have not been contacted recently.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {staleContacts.map((contact) => (
              <div key={contact.id} className="rounded-xl border border-card-border bg-card-hover p-4">
                <p className="text-sm font-medium text-text-primary">{[contact.first_name, contact.last_name].filter(Boolean).join(' ') || 'Unnamed contact'}</p>
                <p className="text-xs text-text-secondary mt-0.5">{contact.company}</p>
                <p className="text-xs text-text-tertiary mt-2">Last touch: {formatDate(contact.last_contacted_at)}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
