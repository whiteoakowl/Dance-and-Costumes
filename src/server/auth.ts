import 'server-only';
import type { UserAccount } from '../data/types';
import { sql } from './db';
import { clientIp, newToken, tokenHash } from './security';
import { loadAccount } from './records';

export const SESSION_COOKIE = 'studio_session';
const IDLE_DAYS = 14; // signed out after two weeks without use
const MAX_DAYS = 60; // and always after two months

function isHttps(req: Request) {
  return new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
}

/** Set-Cookie header for a session: not readable by scripts, HTTPS-only on the live site, not sent by other websites' forms. */
export function sessionCookie(req: Request, token: string, maxAgeSeconds = MAX_DAYS * 86400) {
  return [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`, isHttps(req) ? 'Secure' : ''].filter(Boolean).join('; ');
}
export const clearedCookie = (req: Request) => sessionCookie(req, '', 0);

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

export async function createSession(req: Request, accountId: string): Promise<string> {
  const token = newToken();
  await sql()`insert into studio.sessions (token_hash, account_id, expires_at, ip, user_agent)
              values (${tokenHash(token)}, ${accountId}, now() + make_interval(days => ${MAX_DAYS}), ${clientIp(req)}, ${(req.headers.get('user-agent') ?? '').slice(0, 300)})`;
  return token;
}

export interface CurrentUser {
  sessionId: string;
  account: UserAccount;
}

/** The signed-in account for this request, or null. Inactive accounts and expired sessions don't count. */
export async function currentUser(req: Request): Promise<CurrentUser | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const [s] = await sql()<{ id: string; account_id: string; last_seen_at: Date }[]>`
    select id, account_id, last_seen_at from studio.sessions
    where token_hash = ${tokenHash(token)} and revoked_at is null and expires_at > now()
      and last_seen_at > now() - make_interval(days => ${IDLE_DAYS})`;
  if (!s) return null;
  const account = await loadAccount(s.account_id);
  if (!account || !account.active) return null;
  if (Date.now() - new Date(s.last_seen_at).getTime() > 5 * 60_000) await sql()`update studio.sessions set last_seen_at = now() where id = ${s.id}`;
  return { sessionId: s.id, account };
}

export async function endSession(req: Request) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await sql()`update studio.sessions set revoked_at = now() where token_hash = ${tokenHash(token)} and revoked_at is null`;
}

/** Signs an account out everywhere (password changed, account deactivated). */
export async function endAllSessions(accountId: string, exceptSessionId: string | null = null) {
  await sql()`update studio.sessions set revoked_at = now() where account_id = ${accountId} and revoked_at is null and (${exceptSessionId}::uuid is null or id <> ${exceptSessionId}::uuid)`;
}
