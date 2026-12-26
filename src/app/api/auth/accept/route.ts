import { sql } from '@/server/db';
import { createSession, endAllSessions, sessionCookie } from '@/server/auth';
import { loadAccount } from '@/server/records';
import { audit, clientIp, hashPassword, json, passwordProblem, readJson, tokenHash, underLimit } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** Uses an invite or reset link: checks it, sets the password, signs the person in. Each link works once. */
export async function POST(req: Request) {
  const g = await guard(req, { anonymous: true });
  if (isResponse(g)) return g;
  const ip = clientIp(req);
  try {
    if (!(await underLimit(`accept:${ip}`, 20, 900))) return json({ error: 'Too many attempts. Please wait 15 minutes.' }, 429);
    const body = await readJson<{ token?: string; password?: string; check?: boolean }>(req, 4096);
    const token = String(body?.token ?? '');
    if (!token || token.length > 100) return json({ error: 'This link is not valid.' }, 400);
    const [row] = await sql()<{ account_id: string; email: string; kind: string }[]>`
      select account_id, email, kind from studio.auth_tokens where token_hash = ${tokenHash(token)} and used_at is null and expires_at > now()`;
    if (!row) return json({ error: 'This link has expired or was already used. Ask the studio office for a new one.' }, 410);
    const account = await loadAccount(row.account_id);
    if (!account || !account.active) return json({ error: 'This account is turned off. Please contact the studio office.' }, 403);
    if (body?.check) return json({ ok: true, email: row.email, name: account.displayName, kind: row.kind });

    const problem = passwordProblem(body?.password, row.email);
    if (problem) return json({ error: problem }, 400);
    const hash = await hashPassword(String(body!.password));
    const used = await sql().begin(async (tx) => {
      const [t] = await tx`update studio.auth_tokens set used_at = now() where token_hash = ${tokenHash(token)} and used_at is null and expires_at > now() returning account_id`;
      if (!t) return false;
      await tx`update studio.logins set password_hash = ${hash}, password_changed_at = now(), failed_attempts = 0, locked_until = null where account_id = ${row.account_id}`;
      return true;
    });
    if (!used) return json({ error: 'This link has expired or was already used.' }, 410);
    await endAllSessions(row.account_id);
    await audit(row.account_id, `accept.${row.kind}`, null, ip);
    const session = await createSession(req, row.account_id);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, session) });
  } catch (err) {
    return failure(err, 'accept');
  }
}
