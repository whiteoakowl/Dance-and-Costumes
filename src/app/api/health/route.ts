import { cloudEnabled, sql } from '@/server/db';

export const dynamic = 'force-dynamic';

/**
 * Health check for uptime monitors (e.g. UptimeRobot): 200 when the site and database are working,
 * 503 when the database can't be reached. Reveals nothing private.
 */
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  if (!cloudEnabled()) return Response.json({ ok: true, mode: 'browser-only' }, { headers });
  const started = Date.now();
  try {
    const [row] = await sql()`select count(*)::int as n from studio.schema_migrations`;
    return Response.json({ ok: true, mode: 'online', database: 'ok', migrations: row.n, ms: Date.now() - started }, { headers });
  } catch {
    return Response.json({ ok: false, mode: 'online', database: 'unreachable' }, { status: 503, headers });
  }
}
