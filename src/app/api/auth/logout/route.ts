import { clearedCookie, endSession } from '@/server/auth';
import { json, sameOrigin } from '@/server/security';
import { cloudEnabled } from '@/server/db';
import { failure } from '@/server/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!cloudEnabled()) return json({ ok: true });
  if (!sameOrigin(req)) return json({ error: 'Request blocked.' }, 403);
  try {
    await endSession(req);
    return json({ ok: true }, 200, { 'Set-Cookie': clearedCookie(req) });
  } catch (err) {
    return failure(err, 'logout');
  }
}
