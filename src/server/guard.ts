import 'server-only';
import { cloudEnabled } from './db';
import { currentUser, type CurrentUser } from './auth';
import { json, sameOrigin } from './security';

/**
 * Common checks for API routes. Returns the signed-in user, or a Response to send back instead.
 * - Cloud mode must be configured.
 * - Requests that change things must come from this site (no cross-site requests).
 * - The person must be signed in (unless `anonymous`).
 */
export async function guard(req: Request, opts: { anonymous?: boolean } = {}): Promise<CurrentUser | null | Response> {
  if (!cloudEnabled()) return json({ error: 'The online database is not set up yet.' }, 503);
  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return json({ error: 'Request blocked.' }, 403);
  const user = await currentUser(req);
  if (!user && !opts.anonymous) return json({ error: 'Please sign in.' }, 401);
  return user;
}

export const isResponse = (x: unknown): x is Response => x instanceof Response;

/** Turns unexpected errors into a plain message (details go to the server log, not the browser). */
export function failure(err: unknown, where: string) {
  console.error(`[${where}]`, err);
  return json({ error: 'Something went wrong. Please try again.' }, 500);
}
