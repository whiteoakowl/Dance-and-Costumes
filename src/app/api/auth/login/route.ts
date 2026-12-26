import { sql } from '@/server/db';
import { createSession, sessionCookie } from '@/server/auth';
import { loadAccount } from '@/server/records';
import { audit, clientIp, json, readJson, underLimit, verifyPassword } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

const MAX_FAILURES = 8; // then the account is locked for LOCK_MINUTES
const LOCK_MINUTES = 15;
const WRONG = 'That email and password don’t match.';

export async function POST(req: Request) {
  const g = await guard(req, { anonymous: true });
  if (isResponse(g)) return g;
  const ip = clientIp(req);
  try {
    const body = await readJson<{ email?: string; password?: string }>(req, 4096);
    const email = String(body?.email ?? '').trim().toLowerCase().slice(0, 254);
    const password = String(body?.password ?? '').slice(0, 200);
    if (!email || !password) return json({ error: 'Enter your email and password.' }, 400);

    // Slow down password guessing: per computer and per account.
    if (!(await underLimit(`login-ip:${ip}`, 30, 900)) || !(await underLimit(`login-email:${email}`, 10, 900))) {
      await audit(null, 'login.rate_limited', { email }, ip);
      return json({ error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' }, 429);
    }

    const [login] = await sql()<{ account_id: string; password_hash: string | null; failed_attempts: number; locked_until: Date | null }[]>`
      select account_id, password_hash, failed_attempts, locked_until from studio.logins where email = ${email}`;
    if (login?.locked_until && new Date(login.locked_until) > new Date()) {
      return json({ error: `This account is locked for a few minutes after too many wrong passwords. Try again after ${new Date(login.locked_until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}.` }, 423);
    }
    const ok = await verifyPassword(password, login?.password_hash);
    if (!login || !ok) {
      if (login) {
        const fails = login.failed_attempts + 1;
        await sql()`update studio.logins set failed_attempts = ${fails >= MAX_FAILURES ? 0 : fails},
                    locked_until = ${fails >= MAX_FAILURES ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null} where account_id = ${login.account_id}`;
      }
      await audit(login?.account_id ?? null, 'login.failed', { email }, ip);
      return json({ error: WRONG }, 401);
    }
    const account = await loadAccount(login.account_id);
    if (!account || !account.active) {
      await audit(login.account_id, 'login.inactive', null, ip);
      return json({ error: 'This account is turned off. Please contact the studio office.' }, 403);
    }
    await sql()`update studio.logins set failed_attempts = 0, locked_until = null, last_login_at = now() where account_id = ${login.account_id}`;
    const token = await createSession(req, login.account_id);
    await audit(login.account_id, 'login.ok', null, ip);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, token) });
  } catch (err) {
    return failure(err, 'login');
  }
}
