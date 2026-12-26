import 'server-only';
import { cloudEnabled, sql } from './db';

/** Saves an error report. Never throws: monitoring must not break the site. */
export async function recordError(e: { source: 'server' | 'browser'; message: string; stack?: string | null; url?: string | null; digest?: string | null; accountId?: string | null; userAgent?: string | null }) {
  console.error(`[${e.source} error] ${e.message}${e.url ? ` (${e.url})` : ''}`);
  if (!cloudEnabled()) return;
  try {
    await sql()`insert into studio.error_log (source, message, stack, url, digest, account_id, user_agent)
                values (${e.source}, ${e.message.slice(0, 1000)}, ${e.stack?.slice(0, 8000) ?? null}, ${e.url?.slice(0, 500) ?? null}, ${e.digest ?? null}, ${e.accountId ?? null}, ${e.userAgent?.slice(0, 300) ?? null})`;
    // Keep the log small: 90 days.
    if (Math.random() < 0.02) await sql()`delete from studio.error_log where at < now() - interval '90 days'`;
  } catch (err) {
    console.error('could not record error', err);
  }
}
