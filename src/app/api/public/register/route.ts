import { ValidationError } from '@/data/store';
import { buildRegistration, type RegistrationInput } from '@/data/engagementActions';
import { newId, nowIso } from '@/data/ids';
import { sql } from '@/server/db';
import { applyChanges, loadDatabase } from '@/server/records';
import { audit, clientIp, json, readJson, sameOrigin, underLimit } from '@/server/security';
import { failure } from '@/server/guard';
import { cloudEnabled } from '@/server/db';

export const dynamic = 'force-dynamic';

const MIN_SECONDS = 5; // nobody fills in this form faster
const URL_RE = /(https?:\/\/|www\.)/gi;

/** Trims every text answer and caps its length, so the form can't be used to store junk. */
function clean(v: unknown, max = 200): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B-\u001F]/g, '').trim().slice(0, max) : '';
}

/**
 * The public online registration form. Spam protection:
 * - a hidden "website" field that people never see but bots fill in,
 * - a minimum time on the page (bots submit instantly),
 * - limits per visitor (5 an hour) and for the whole site (100 a day),
 * - size limits on every answer and no links in the notes,
 * - duplicates of a pending registration are refused.
 * It only ever creates a *pending* request; nothing happens until the office approves it.
 */
export async function POST(req: Request) {
  if (!cloudEnabled()) return json({ error: 'Not available.' }, 404);
  if (!sameOrigin(req)) return json({ error: 'Request blocked.' }, 403);
  const ip = clientIp(req);
  try {
    const body = await readJson<{ input?: RegistrationInput; website?: string; startedAt?: number }>(req, 32 * 1024);
    if (!body?.input) return json({ error: 'Invalid request.' }, 400);
    // Bots: pretend it worked so they don't adapt, but save nothing.
    const elapsed = (Date.now() - Number(body.startedAt ?? 0)) / 1000;
    if (clean(body.website) || !(elapsed >= MIN_SECONDS && elapsed < 86400)) {
      await audit(null, 'register.spam_blocked', { reason: clean(body.website) ? 'honeypot' : 'too_fast', elapsed: Math.round(elapsed) }, ip);
      return json({ ok: true });
    }
    if (!(await underLimit(`register:${ip}`, 5, 3600))) return json({ error: 'Too many registrations from this connection. Please try again later or contact the studio.' }, 429);
    if (!(await underLimit('register:all', 100, 86400))) return json({ error: 'Online registration is busy right now. Please contact the studio.' }, 429);

    const i = body.input;
    const input: RegistrationInput = {
      schoolYearId: clean(i.schoolYearId, 100) || null,
      kind: 'new',
      familyId: null,
      existingDancerId: null,
      parent: { firstName: clean(i.parent?.firstName, 60), lastName: clean(i.parent?.lastName, 60), email: clean(i.parent?.email, 254).toLowerCase(), phone: clean(i.parent?.phone, 40), relationship: clean(i.parent?.relationship, 40) },
      address: clean(i.address, 300),
      dancer: {
        firstName: clean(i.dancer?.firstName, 60), lastName: clean(i.dancer?.lastName, 60), birthday: clean(i.dancer?.birthday, 10), clothingSize: clean(i.dancer?.clothingSize, 30),
        shoeSize: clean(i.dancer?.shoeSize, 30), level: clean(i.dancer?.level, 60), allergies: clean(i.dancer?.allergies, 500), medicalNotes: clean(i.dancer?.medicalNotes, 1000),
      },
      classIds: Array.isArray(i.classIds) ? i.classIds.slice(0, 20).map((x) => clean(x, 100)).filter(Boolean) : [],
      dropClassIds: [],
      emergency: { name: clean(i.emergency?.name, 100), relationship: clean(i.emergency?.relationship, 40), phone: clean(i.emergency?.phone, 40) },
      agreedPolicyIds: Array.isArray(i.agreedPolicyIds) ? i.agreedPolicyIds.slice(0, 30).map((x) => clean(x, 100)) : [],
      notes: clean(i.notes, 2000),
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input.parent.email)) return json({ error: 'Enter a valid parent email address.' }, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dancer.birthday)) return json({ error: 'Enter the dancer’s birthday.' }, 400);
    if ((input.notes.match(URL_RE)?.length ?? 0) > 0 || (input.address.match(URL_RE)?.length ?? 0) > 0) return json({ error: 'Please remove web links from your answers.' }, 400);

    const db = await loadDatabase();
    const dup = db.registrations.some(
      (r) => r.status === 'pending' && r.parent.email.toLowerCase() === input.parent.email && r.dancer.firstName.toLowerCase() === input.dancer.firstName.toLowerCase() && r.dancer.lastName.toLowerCase() === input.dancer.lastName.toLowerCase(),
    );
    if (dup) return json({ error: 'We already have a registration for this dancer waiting for review. The office will be in touch.' }, 409);

    const rec = buildRegistration(db, input, `Online form (${input.parent.firstName} ${input.parent.lastName})`);
    const t = nowIso();
    const activity = { id: newId(), createdAt: t, updatedAt: t, actor: 'Online form', action: 'Registration submitted', detail: `${input.dancer.firstName} ${input.dancer.lastName} — ${input.classIds.length} class(es)`, link: '/registration' };
    await sql().begin((tx) =>
      applyChanges(tx as never, [
        { t: 'registrations', id: rec.id, op: 'put', data: rec as unknown as Record<string, unknown> },
        { t: 'activity', id: activity.id, op: 'put', data: activity },
      ], 'Online form'),
    );
    await audit(null, 'register.received', { registrationId: rec.id }, ip);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof ValidationError) return json({ error: err.message }, 400);
    return failure(err, 'public.register');
  }
}
