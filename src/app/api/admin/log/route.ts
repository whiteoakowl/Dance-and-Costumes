import { permissionsOf } from '@/data/studio';
import { sql } from '@/server/db';
import { json } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** Recent errors and security events, for people who can edit settings (Settings → System health). */
export async function GET(req: Request) {
  const user = await guard(req);
  if (isResponse(user)) return user;
  if (!user) return json({ error: 'Please sign in.' }, 401);
  if (!permissionsOf(user.account).has('settings.edit')) return json({ error: 'Not allowed.' }, 403);
  try {
    const [errors, events, counts] = await Promise.all([
      sql()`select at, source, message, url from studio.error_log order by at desc limit 50`,
      sql()`select at, action, detail, ip from studio.audit_log
            where action in ('login.failed','login.rate_limited','login.inactive','write.refused','register.spam_blocked','setup.bad_code','link.invite','link.reset','accept.invite','accept.reset','password.changed','accounts.changed')
            order by at desc limit 50`,
      sql()`select
              (select count(*)::int from studio.error_log where at > now() - interval '7 days') as errors7d,
              (select count(*)::int from studio.audit_log where action = 'login.failed' and at > now() - interval '7 days') as failedLogins7d,
              (select count(*)::int from studio.audit_log where action = 'register.spam_blocked' and at > now() - interval '7 days') as spamBlocked7d,
              (select count(*)::int from studio.sessions where revoked_at is null and expires_at > now()) as activeSessions`,
    ]);
    return json({ errors, events, counts: counts[0] });
  } catch (err) {
    return failure(err, 'admin.log');
  }
}
