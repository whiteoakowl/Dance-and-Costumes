import { recordError } from '@/server/errorLog';
import { cloudEnabled } from '@/server/db';
import { currentUser } from '@/server/auth';
import { clientIp, readJson, sameOrigin, underLimit } from '@/server/security';

export const dynamic = 'force-dynamic';

/** Error reports from browsers (see src/lib/errors.ts). Rate-limited, size-capped, same-site only. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return new Response(null, { status: 403 });
  try {
    if (cloudEnabled() && !(await underLimit(`errors:${clientIp(req)}`, 30, 600))) return new Response(null, { status: 429 });
    const body = await readJson<{ message?: string; stack?: string; url?: string; digest?: string }>(req, 16 * 1024);
    if (!body?.message) return new Response(null, { status: 400 });
    const user = cloudEnabled() ? await currentUser(req).catch(() => null) : null;
    await recordError({ source: 'browser', message: String(body.message), stack: body.stack ? String(body.stack) : null, url: body.url ? String(body.url) : null, digest: body.digest ? String(body.digest) : null, accountId: user?.account.id ?? null, userAgent: req.headers.get('user-agent') });
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 204 });
  }
}
