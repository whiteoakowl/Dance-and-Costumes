import { sql } from '@/server/db';
import { endAllSessions } from '@/server/auth';
import { audit, clientIp, hashPassword, json, passwordProblem, readJson, underLimit, verifyPassword } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** Change your own password (needs the current one). Signs out your other devices. */
export async function POST(req: Request) {
  const user = await guard(req);
  if (isResponse(user)) return user;
  if (!user) return json({ error: 'Please sign in.' }, 401);
  try {
    if (!(await underLimit(`password:${user.account.id}`, 10, 900))) return json({ error: 'Too many attempts. Please wait 15 minutes.' }, 429);
    const body = await readJson<{ current?: string; next?: string }>(req, 4096);
    const [login] = await sql()<{ email: string; password_hash: string | null }[]>`select email, password_hash from studio.logins where account_id = ${user.account.id}`;
    if (!login || !(await verifyPassword(String(body?.current ?? ''), login.password_hash))) return json({ error: 'Your current password is not right.' }, 400);
    const problem = passwordProblem(body?.next, login.email);
    if (problem) return json({ error: problem }, 400);
    await sql()`update studio.logins set password_hash = ${await hashPassword(String(body!.next))}, password_changed_at = now() where account_id = ${user.account.id}`;
    await endAllSessions(user.account.id, user.sessionId);
    await audit(user.account.id, 'password.changed', null, clientIp(req));
    return json({ ok: true });
  } catch (err) {
    return failure(err, 'password');
  }
}
