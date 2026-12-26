import type { Database, UserAccount } from '@/data/types';
import { emptyDatabase, normalizeDatabase } from '@/data/store';
import { sql } from '@/server/db';
import { createSession, sessionCookie } from '@/server/auth';
import { applyChanges, databaseAsChanges } from '@/server/records';
import { audit, clientIp, hashPassword, json, passwordProblem, readJson, safeEqual, underLimit } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/**
 * First-time setup: creates the owner's sign-in and saves the studio's starting data.
 * Only works while nobody has signed up yet, and only with the site's SESSION_SECRET as the
 * setup code, so a stranger who finds the site first can't claim it.
 */
export async function POST(req: Request) {
  const g = await guard(req, { anonymous: true });
  if (isResponse(g)) return g;
  const ip = clientIp(req);
  try {
    if (!(await underLimit(`setup:${ip}`, 5, 3600))) return json({ error: 'Too many attempts. Try again in an hour.' }, 429);
    const body = await readJson<{ setupCode?: string; email?: string; password?: string; name?: string; data?: unknown; mode?: 'device' | 'empty' }>(req, 20 * 1024 * 1024);
    if (!body) return json({ error: 'Invalid request.' }, 400);
    if (!safeEqual(String(body.setupCode ?? ''), process.env.SESSION_SECRET ?? '')) {
      await audit(null, 'setup.bad_code', null, ip);
      return json({ error: 'That setup code is not right. It is the SESSION_SECRET value from Netlify.' }, 403);
    }
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email)) return json({ error: 'Enter a valid email address.' }, 400);
    const problem = passwordProblem(body.password, email);
    if (problem) return json({ error: problem }, 400);
    const name = String(body.name ?? '').trim().slice(0, 80) || 'Studio Owner';

    let db: Database;
    try {
      db = body.mode === 'device' && body.data && typeof body.data === 'object' ? normalizeDatabase(body.data) : emptyDatabase();
    } catch {
      return json({ error: 'The data from this device could not be read.' }, 400);
    }
    const t = new Date().toISOString();
    let owner = db.accounts.find((a) => a.role === 'owner' && a.active);
    if (!owner) {
      owner = { id: crypto.randomUUID(), createdAt: t, updatedAt: t, displayName: name, email, role: 'owner', active: true, staffId: null, guardianId: null, dancerId: null, permissions: null, lastActiveAt: t, notes: '' } as UserAccount;
      db.accounts.push(owner);
    }
    owner.email = email;
    owner.displayName = name;
    owner.updatedAt = t;
    const hash = await hashPassword(String(body.password));

    const done = await sql().begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(727212)`;
      const [exists] = await tx`select exists (select 1 from studio.logins) as ok`;
      if (exists.ok) return false;
      await tx`delete from studio.records`;
      await tx`delete from studio.singletons`;
      await applyChanges(tx, databaseAsChanges(db), name);
      await tx`insert into studio.logins (account_id, email, password_hash, password_changed_at) values (${owner!.id}, ${email}, ${hash}, now())`;
      return true;
    });
    if (!done) return json({ error: 'This studio is already set up. Please sign in.' }, 409);
    await audit(owner.id, 'setup.complete', { mode: body.mode ?? 'empty', records: databaseAsChanges(db).length }, ip);
    const token = await createSession(req, owner.id);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, token) });
  } catch (err) {
    return failure(err, 'setup');
  }
}
