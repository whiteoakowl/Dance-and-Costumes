import { cloudEnabled } from '@/server/db';
import { loadDatabase } from '@/server/records';
import { scopePublic } from '@/server/policy';
import { clientIp, json, underLimit } from '@/server/security';
import { failure } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** Public website data: published pages, schedule, teachers, events. Nothing private. */
export async function GET(req: Request) {
  if (!cloudEnabled()) return json({ error: 'Not available.' }, 404);
  try {
    if (!(await underLimit(`public-site:${clientIp(req)}`, 300, 600))) return json({ error: 'Too many requests.' }, 429);
    const db = await loadDatabase();
    return json({ db: scopePublic(db) });
  } catch (err) {
    return failure(err, 'public.site');
  }
}
