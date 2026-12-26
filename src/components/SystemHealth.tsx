'use client';
import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, ShieldCheck } from 'lucide-react';
import { Card, EmptyState } from './ui';
import { formatDateTime } from '../data/selectors';

interface Log {
  errors: { at: string; source: string; message: string; url: string | null }[];
  events: { at: string; action: string; detail: Record<string, unknown> | null; ip: string | null }[];
  counts: { errors7d: number; failedlogins7d: number; spamblocked7d: number; activesessions: number };
}

const EVENT_LABELS: Record<string, string> = {
  'login.failed': 'Wrong password',
  'login.rate_limited': 'Sign-in attempts blocked (too many)',
  'login.inactive': 'Sign-in to a turned-off account',
  'write.refused': 'Change refused (no permission)',
  'register.spam_blocked': 'Spam registration blocked',
  'setup.bad_code': 'Wrong setup code',
  'link.invite': 'Invite link created',
  'link.reset': 'Password reset link created',
  'accept.invite': 'Invite accepted',
  'accept.reset': 'Password reset',
  'password.changed': 'Password changed',
  'accounts.changed': 'Accounts changed',
};

/** Settings → System health (online mode): recent errors, blocked spam and security events. */
export function SystemHealth() {
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/admin/log', { cache: 'no-store' })
      .then(async (r) => (r.ok ? setLog((await r.json()) as Log) : setError(((await r.json()) as { error?: string }).error ?? 'Could not load.')))
      .catch(() => setError('No connection.'));
  }, []);
  if (error) return <EmptyState title="System health unavailable" message={error} />;
  if (!log) return <p className="small faint">Loading…</p>;
  const c = log.counts;
  return (
    <div className="stack">
      <div className="stats stats-4">
        <div className="stat-mini"><strong>{c.errors7d}</strong><span>Errors (7 days)</span></div>
        <div className="stat-mini"><strong>{c.failedlogins7d}</strong><span>Wrong passwords (7 days)</span></div>
        <div className="stat-mini"><strong>{c.spamblocked7d}</strong><span>Spam blocked (7 days)</span></div>
        <div className="stat-mini"><strong>{c.activesessions}</strong><span>Signed-in devices</span></div>
      </div>
      <Card title="Recent errors" icon={<AlertTriangle size={18} />}>
        {log.errors.length ? (
          <ul className="log-list">
            {log.errors.map((e, i) => (
              <li key={i}>
                <span className="faint small">{formatDateTime(e.at)} · {e.source}{e.url ? ` · ${e.url}` : ''}</span>
                <span>{e.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small faint"><Activity size={14} /> No errors reported.</p>
        )}
      </Card>
      <Card title="Security events" icon={<ShieldCheck size={18} />}>
        {log.events.length ? (
          <ul className="log-list">
            {log.events.map((e, i) => (
              <li key={i}>
                <span className="faint small">{formatDateTime(e.at)}{e.ip ? ` · ${e.ip}` : ''}</span>
                <span>{EVENT_LABELS[e.action] ?? e.action}{e.detail && typeof e.detail.email === 'string' ? ` · ${e.detail.email}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small faint">No security events yet.</p>
        )}
      </Card>
    </div>
  );
}
