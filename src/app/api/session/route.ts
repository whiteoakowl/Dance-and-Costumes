import { cloudEnabled } from '@/server/db';
import { currentUser } from '@/server/auth';
import { isSetUp } from '@/server/records';
import { json } from '@/server/security';
import { failure } from '@/server/guard';

export const dynamic = 'force-dynamic';

/** Tells the app whether it runs in browser-only or online mode, and who is signed in. */
export async function GET(req: Request) {
  if (!cloudEnabled()) return json({ mode: 'local' });
  try {
    const user = await currentUser(req);
    return json({
      mode: 'cloud',
      setUp: user ? true : await isSetUp(),
      account: user ? { id: user.account.id, displayName: user.account.displayName, role: user.account.role } : null,
    });
  } catch (err) {
    return failure(err, 'session');
  }
}
