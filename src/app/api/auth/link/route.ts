import { permissionsOf } from '@/data/studio';
import { sql } from '@/server/db';
import { loadAccount } from '@/server/records';
import { audit, clientIp, json, newToken, readJson, tokenHash, underLimit } from '@/server/security';
import { failure, guard, isResponse } from '@/server/guard';

export const dynamic = 'force-dynamic';

/**
 * Creates a one-time sign-up (invite) or password-reset link for an account.
 * Memberships are invite-only: nobody can create their own account. Only people allowed to
 * manage accounts can make links, and only the owner can make them for owner accounts.
 * The link is shown to the office to send; the token is stored hashed and expires.
 */
export async function POST(req: Request) {
  const user = await guard(req);
  if (isResponse(user)) return user;
  if (!user) return json({ error: 'Please sign in.' }, 401);
  const ip = clientIp(req);
  try {
    if (!permissionsOf(user.account).has('accounts.manage')) return json({ error: "You don't have permission to invite people." }, 403);
    if (!(await underLimit(`links:${user.account.id}`, 60, 3600))) return json({ error: 'Too many links made in the last hour.' }, 429);
    const body = await readJson<{ accountId?: string; kind?: 'invite' | 'reset' }>(req, 2048);
    const kind = body?.kind === 'reset' ? 'reset' : 'invite';
    const target = body?.accountId ? await loadAccount(String(body.accountId)) : null;
    if (!target) return json({ error: 'That account was not found. Save the account first.' }, 404);
    if (!target.active) return json({ error: 'Turn this account on before inviting them.' }, 400);
    if (target.role === 'owner' && user.account.role !== 'owner') return json({ error: 'Only the owner can do this for an owner account.' }, 403);
    const email = (target.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: 'Add an email address to this account first.' }, 400);

    const token = newToken();
    const days = kind === 'invite' ? 7 : 1;
    const result = await sql().begin(async (tx) => {
      const [taken] = await tx`select account_id from studio.logins where email = ${email} and account_id <> ${target.id}`;
      if (taken) return 'taken' as const;
      await tx`insert into studio.logins (account_id, email) values (${target.id}, ${email}) on conflict (account_id) do update set email = excluded.email`;
      await tx`update studio.auth_tokens set used_at = now() where account_id = ${target.id} and used_at is null`;
      await tx`insert into studio.auth_tokens (token_hash, kind, account_id, email, created_by, expires_at)
               values (${tokenHash(token)}, ${kind}, ${target.id}, ${email}, ${user.account.id}, now() + make_interval(days => ${days}))`;
      return 'ok' as const;
    });
    if (result === 'taken') return json({ error: 'Another account already signs in with that email.' }, 409);
    await audit(user.account.id, `link.${kind}`, { accountId: target.id, email }, ip);
    return json({ ok: true, token, kind, email, expiresInDays: days });
  } catch (err) {
    return failure(err, 'link');
  }
}
