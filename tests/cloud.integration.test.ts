/**
 * End-to-end checks against a running server in online mode, with a fresh, empty database:
 *   TEST_BASE_URL=http://localhost:3100 SESSION_SECRET=… npx vitest run tests/cloud.integration.test.ts
 * Skipped unless TEST_BASE_URL is set. CI runs it against a throwaway Postgres.
 */
import { describe, expect, it } from 'vitest';
import { emptyDatabase } from '../src/data/store';
import { buildSampleData } from '../src/data/sample';
import { accountFamilyId } from '../src/data/studio';
import type { Database } from '../src/data/types';

const BASE = process.env.TEST_BASE_URL ?? '';
const SECRET = process.env.SESSION_SECRET ?? '';
const origin = BASE ? new URL(BASE).origin : '';

/** A tiny browser: keeps its own sign-in cookie. */
function browser() {
  let cookie = '';
  return async (path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const res = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin', ...(cookie ? { Cookie: cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* not json */
    }
    return { status: res.status, json, headers: res.headers };
  };
}

const sample: Database = buildSampleData(emptyDatabase());
const OWNER = { email: 'owner@example.com', password: 'Correct-Horse-Battery-9' };

describe.skipIf(!BASE)('online mode, end to end', () => {
  const owner = browser();
  const parent = browser();
  const stranger = browser();
  const mei = sample.accounts.find((a) => a.displayName === 'Mei Chen')!;
  const meiFamily = accountFamilyId(sample, mei)!;

  it('reports health and needs setup', async () => {
    expect((await stranger('/api/health')).json.ok).toBe(true);
    const s = await stranger('/api/session');
    expect(s.json).toMatchObject({ mode: 'cloud', setUp: false, account: null });
  });

  it('refuses private data before signing in', async () => {
    expect((await stranger('/api/data')).status).toBe(401);
  });

  it('refuses setup with a wrong setup code', async () => {
    const r = await stranger('/api/setup', { setupCode: 'guess', email: 'x@example.com', password: OWNER.password, name: 'X', mode: 'empty' });
    expect(r.status).toBe(403);
  });

  it('sets up with the setup code, copying the starting data', async () => {
    const r = await owner('/api/setup', { setupCode: SECRET, email: OWNER.email, password: OWNER.password, name: 'Owner', mode: 'device', data: sample });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
  });

  it('cannot be set up a second time', async () => {
    const r = await stranger('/api/setup', { setupCode: SECRET, email: 'evil@example.com', password: OWNER.password, name: 'Evil', mode: 'empty' });
    expect(r.status).toBe(409);
  });

  it('blocks requests from other websites (CSRF)', async () => {
    const r = await owner('/api/data', { changes: [] }, { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' });
    expect(r.status).toBe(403);
  });

  it('gives a generic answer for wrong passwords', async () => {
    const a = await stranger('/api/auth/login', { email: OWNER.email, password: 'wrong-password-1' });
    const b = await stranger('/api/auth/login', { email: 'nobody@example.com', password: 'wrong-password-1' });
    expect(a.status).toBe(401);
    expect(b.json.error).toBe(a.json.error);
  });

  it('only the office can make invite links; the invite works once', async () => {
    expect((await stranger('/api/auth/link', { accountId: mei.id, kind: 'invite' })).status).toBe(401);
    const link = await owner('/api/auth/link', { accountId: mei.id, kind: 'invite' });
    expect(link.status).toBe(200);
    const token = String(link.json.token);
    expect((await parent('/api/auth/accept', { token, check: true })).json).toMatchObject({ email: mei.email });
    expect((await parent('/api/auth/accept', { token, password: 'short' })).status).toBe(400);
    expect((await parent('/api/auth/accept', { token, password: 'Parent-Password-42' })).status).toBe(200);
    expect([400, 410]).toContain((await stranger('/api/auth/accept', { token, password: 'Another-Password-42' })).status);
  });

  it('a signed-in parent receives only their own family', async () => {
    const r = await parent('/api/data');
    expect(r.status).toBe(200);
    const db = r.json.db as Database;
    expect(db.families.map((f) => f.id)).toEqual([meiFamily]);
    expect(db.invoices.every((i) => i.familyId === meiFamily)).toBe(true);
    expect(db.accounts).toHaveLength(1);
  });

  it('a parent cannot record a payment, even by calling the server directly', async () => {
    const r = await parent('/api/data', { changes: [{ t: 'payments', id: 'fake-pay', op: 'put', data: { id: 'fake-pay', familyId: meiFamily, amount: 9999, method: 'card', date: '2026-01-01' } }] });
    expect(r.status).toBe(403);
    const owners = (await owner('/api/data')).json.db as Database;
    expect(owners.payments.some((p) => p.id === 'fake-pay')).toBe(false);
  });

  it('a parent cannot create accounts or promote themselves', async () => {
    const me = ((await parent('/api/data')).json.db as Database).accounts[0];
    expect((await parent('/api/data', { changes: [{ t: 'accounts', id: me.id, op: 'put', data: { ...me, role: 'owner' } }] })).status).toBe(403);
    expect((await parent('/api/data', { changes: [{ t: 'accounts', id: 'x1', op: 'put', data: { id: 'x1', role: 'parent', displayName: 'Spam', email: 'spam@example.com', active: true } }] })).status).toBe(403);
  });

  it('the owner can save a change, and it is stored on the server', async () => {
    const fam = sample.families[0];
    const r = await owner('/api/data', { changes: [{ t: 'families', id: fam.id, op: 'put', data: { ...fam, notes: 'Saved online' } }] });
    expect(r.status).toBe(200);
    const db = (await owner('/api/data')).json.db as Database;
    expect(db.families.find((f) => f.id === fam.id)?.notes).toBe('Saved online');
  });

  it('deactivating an account signs that person out everywhere', async () => {
    const r = await owner('/api/data', { changes: [{ t: 'accounts', id: mei.id, op: 'put', data: { ...mei, active: false } }] });
    expect(r.status).toBe(200);
    expect((await parent('/api/data')).status).toBe(401);
  });

  it('public website data has nothing private', async () => {
    const db = (await stranger('/api/public/site')).json.db as Database;
    expect(db.families).toHaveLength(0);
    expect(db.dancers).toHaveLength(0);
    expect(db.accounts).toHaveLength(0);
    expect(db.invoices).toHaveLength(0);
  });

  const form = () => {
    const year = sample.schoolYears.find((y) => y.status === 'planning') ?? sample.schoolYears[0];
    const cls = sample.classes.find((c) => c.schoolYearId === year.id)!;
    return {
      schoolYearId: year.id, kind: 'new', familyId: null, existingDancerId: null,
      parent: { firstName: 'Pat', lastName: 'Lee', email: 'pat.lee@example.com', phone: '555 0100', relationship: 'Parent' },
      address: '1 Main St',
      dancer: { firstName: 'Kim', lastName: 'Lee', birthday: '2018-05-01', clothingSize: '', shoeSize: '', level: '', allergies: '', medicalNotes: '' },
      classIds: [cls.id], dropClassIds: [], emergency: { name: 'Sam', relationship: 'Aunt', phone: '555 0101' },
      agreedPolicyIds: sample.policies.filter((p) => p.active && p.requiresSignature && p.audience === 'all').map((p) => p.id), notes: '',
    };
  };
  const pendingCount = async () => ((await owner('/api/data')).json.db as Database).registrations.filter((r) => r.status === 'pending').length;

  it('spam: bots filling the hidden field are silently dropped', async () => {
    const before = await pendingCount();
    const r = await stranger('/api/public/register', { input: form(), website: 'http://spam.example', startedAt: Date.now() - 60_000 });
    expect(r.status).toBe(200);
    expect(await pendingCount()).toBe(before);
  });

  it('spam: instant submissions are silently dropped', async () => {
    const before = await pendingCount();
    await stranger('/api/public/register', { input: form(), website: '', startedAt: Date.now() });
    expect(await pendingCount()).toBe(before);
  });

  it('spam: links in answers are refused', async () => {
    const r = await stranger('/api/public/register', { input: { ...form(), notes: 'visit https://cheap.example' }, website: '', startedAt: Date.now() - 60_000 });
    expect(r.status).toBe(400);
  });

  it('a real registration is saved as pending, and a duplicate is refused', async () => {
    const before = await pendingCount();
    const ok = await stranger('/api/public/register', { input: form(), website: '', startedAt: Date.now() - 60_000 });
    expect(ok.status).toBe(200);
    expect(await pendingCount()).toBe(before + 1);
    const dup = await stranger('/api/public/register', { input: form(), website: '', startedAt: Date.now() - 60_000 });
    expect(dup.status).toBe(409);
  });

  it('spam: one connection is limited to a few registrations an hour', async () => {
    let limited = false;
    for (let i = 0; i < 8 && !limited; i++) {
      const f = form();
      f.dancer.firstName = `Kid${i}`;
      const r = await stranger('/api/public/register', { input: f, website: '', startedAt: Date.now() - 60_000 });
      limited = r.status === 429;
    }
    expect(limited).toBe(true);
  });

  it('locks sign-in after repeated wrong passwords', async () => {
    let locked = false;
    for (let i = 0; i < 12 && !locked; i++) {
      const r = await stranger('/api/auth/login', { email: OWNER.email, password: `wrong-${i}-password` });
      locked = r.status === 429 || r.status === 423;
    }
    expect(locked).toBe(true);
  });
});
