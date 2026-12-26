import type { UserAccount } from '@/data/types';
import { sql } from '@/server/db';
import { endAllSessions } from '@/server/auth';
import { applyChanges, loadDatabase } from '@/server/records';
import { checkChanges, Refused, scopeDatabase, serverViewer, type Change } from '@/server/policy';
import { audit, clientIp, json, readJson, underLimit } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** The studio data this person is allowed to see — nothing more. */
export async function GET(req: Request) {
  const user = await guard(req);
  if (isResponse(user)) return user;
  if (!user) return json({ error: 'Please sign in.' }, 401);
  try {
    const db = await loadDatabase();
    const account = db.accounts.find((a) => a.id === user.account.id) ?? user.account;
    return json({ db: scopeDatabase(db, serverViewer(db, account)), accountId: account.id, at: new Date().toISOString() });
  } catch (err) {
    return failure(err, 'data.get');
  }
}

/**
 * Saves a batch of changes. Every change is checked against the stored data and this person's
 * permissions; if any one is refused, nothing in the batch is saved.
 */
export async function POST(req: Request) {
  const user = await guard(req);
  if (isResponse(user)) return user;
  if (!user) return json({ error: 'Please sign in.' }, 401);
  const ip = clientIp(req);
  try {
    if (!(await underLimit(`write:${user.account.id}`, 600, 600))) return json({ error: 'Too many changes too quickly. Please wait a few minutes.' }, 429);
    const body = await readJson<{ changes?: Change[] }>(req, 8 * 1024 * 1024);
    const changes = body?.changes;
    if (!Array.isArray(changes) || changes.length > 5000) return json({ error: 'Invalid request.' }, 400);
    if (!changes.length) return json({ ok: true });

    const accountEffects: { id: string; before?: UserAccount; after?: UserAccount }[] = [];
    await sql().begin(async (tx) => {
      // One batch at a time, so each check sees the latest saved data.
      await tx`select pg_advisory_xact_lock(727213)`;
      const db = await loadDatabase(tx);
      const account = db.accounts.find((a) => a.id === user.account.id);
      if (!account || !account.active) throw new Refused('This account is turned off.', 'inactive account');
      checkChanges(db, serverViewer(db, account), changes);
      for (const c of changes) if (c.t === 'accounts') accountEffects.push({ id: c.id, before: db.accounts.find((a) => a.id === c.id), after: c.op === 'put' ? (c.data as unknown as UserAccount) : undefined });
      await applyChanges(tx, changes, user.account.displayName);
      // Keep sign-ins in step with accounts.
      for (const e of accountEffects) {
        if (!e.after) {
          await tx`delete from studio.logins where account_id = ${e.id}`;
          await tx`update studio.auth_tokens set used_at = now() where account_id = ${e.id} and used_at is null`;
        } else if (e.before && e.after.email && e.after.email.trim().toLowerCase() !== (e.before.email ?? '').trim().toLowerCase()) {
          const email = e.after.email.trim().toLowerCase();
          const [taken] = await tx`select 1 from studio.logins where email = ${email} and account_id <> ${e.id}`;
          if (taken) throw new Refused('Another account already signs in with that email.', 'email taken');
          await tx`update studio.logins set email = ${email} where account_id = ${e.id}`;
        }
      }
    });
    // Turned-off, deleted or re-roled accounts are signed out everywhere.
    for (const e of accountEffects) {
      if (!e.after || !e.after.active || (e.before && (e.before.role !== e.after.role || JSON.stringify(e.before.permissions) !== JSON.stringify(e.after.permissions)))) {
        if (e.id !== user.account.id) await endAllSessions(e.id);
      }
    }
    if (accountEffects.length) await audit(user.account.id, 'accounts.changed', { ids: accountEffects.map((e) => e.id) }, ip);
    return json({ ok: true, at: new Date().toISOString() });
  } catch (err) {
    if (err instanceof Refused) {
      await audit(user.account.id, 'write.refused', { detail: err.detail }, ip);
      return json({ error: err.message, refused: true }, 403);
    }
    return failure(err, 'data.post');
  }
}
