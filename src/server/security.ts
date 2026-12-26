import 'server-only';
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { sql } from './db';

const N = 1 << 15;
const R = 8;
const P = 1;
const KEYLEN = 32;

function scrypt(password: string, salt: Buffer, len: number, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: 256 * n * r }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** Password hash: scrypt with a random salt, stored as "scrypt$N$r$p$salt$hash". */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) {
    // Take as long as a real check, so whether an account exists can't be told from timing.
    await hashPassword(password);
    return false;
  }
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const COMMON = new Set(['password', 'password1', 'password12', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'iloveyou12', 'dancestudio', 'letmein123', 'welcome123', 'abcdefghij']);

/** What's wrong with a new password, or null if it's acceptable. */
export function passwordProblem(password: unknown, email = ''): string | null {
  if (typeof password !== 'string' || password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 200) return 'That password is too long.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'That password is too easy to guess.';
  const name = email.split('@')[0]?.toLowerCase() ?? '';
  if (name.length >= 4 && lower.includes(name)) return "Don't use your email name in your password.";
  return null;
}

/** A random, unguessable token for sessions and one-time links. */
export const newToken = () => randomBytes(32).toString('base64url');

/** Tokens are stored as an HMAC keyed with SESSION_SECRET, so a copy of the database can't be used to sign in. */
export function tokenHash(token: string): string {
  return createHmac('sha256', process.env.SESSION_SECRET ?? '').update(token).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The visitor's IP address as Netlify reports it. */
export function clientIp(req: Request): string {
  const h = req.headers;
  return (h.get('x-nf-client-connection-ip') || h.get('x-forwarded-for')?.split(',')[0] || h.get('x-real-ip') || 'unknown').trim().slice(0, 64);
}

/**
 * Blocks requests sent from other websites (cross-site request forgery):
 * anything that changes data must come from this site's own pages.
 */
export function sameOrigin(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.get('origin');
  if (!origin) return !!site;
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Counts an action and reports whether it is still within its limit, e.g. 5 sign-in attempts per 15 minutes.
 * Counters live in the database so they hold across all of Netlify's servers.
 */
export async function underLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const [row] = await sql()`
    insert into studio.rate_limits (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when studio.rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then 1 else studio.rate_limits.count + 1 end,
      window_start = case when studio.rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then now() else studio.rate_limits.window_start end
    returning count`;
  return Number(row.count) <= limit;
}

/** Records a security-relevant event (sign-ins, invites, refused changes). Never throws. */
export async function audit(accountId: string | null, action: string, detail: Record<string, unknown> | null, ip: string | null) {
  try {
    await sql()`insert into studio.audit_log (account_id, action, detail, ip) values (${accountId}, ${action}, ${detail ? sql().json(detail as never) : null}, ${ip})`;
  } catch (err) {
    console.error('audit failed', err);
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

/** Reads a JSON request body with a size cap; returns null if it's missing, too big or malformed. */
export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 64 * 1024): Promise<T | null> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > maxBytes) return null;
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
