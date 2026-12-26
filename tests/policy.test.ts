/**
 * Server permission rules: who can see which records, and which changes are refused.
 * These rules run on the server for every request in online mode.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyDatabase } from '../src/data/store';
import { buildSampleData } from '../src/data/sample';
import { accountFamilyId } from '../src/data/studio';
import { checkChanges, Refused, scopeDatabase, scopePublic, serverViewer, type Change } from '../src/server/policy';
import type { Database, UserAccount } from '../src/data/types';

let db: Database;
const acct = (name: string) => db.accounts.find((a) => a.displayName === name)!;
const viewer = (name: string) => serverViewer(db, acct(name));
const refuses = (name: string, changes: Change[]) => expect(() => checkChanges(db, viewer(name), changes)).toThrow(Refused);
const allows = (name: string, changes: Change[]) => expect(() => checkChanges(db, viewer(name), changes)).not.toThrow();
const put = (t: Change['t'], data: Record<string, unknown>): Change => ({ t, id: String(data.id), op: 'put', data });

beforeAll(() => {
  db = buildSampleData(emptyDatabase());
});

describe('customer data isolation (reading)', () => {
  it('a parent sees only their own family, dancers, invoices and payments', () => {
    const mei = acct('Mei Chen');
    const fam = accountFamilyId(db, mei)!;
    expect(fam).toBeTruthy();
    const s = scopeDatabase(db, viewer('Mei Chen'));
    expect(s.families.map((f) => f.id)).toEqual([fam]);
    expect(s.dancers.length).toBeGreaterThan(0);
    expect(s.dancers.every((d) => d.familyId === fam)).toBe(true);
    expect(s.guardians.every((g) => g.familyId === fam)).toBe(true);
    expect(s.invoices.every((i) => i.familyId === fam)).toBe(true);
    expect(s.payments.every((p) => p.familyId === fam)).toBe(true);
    // Other families exist, but none of them leak.
    expect(db.families.length).toBeGreaterThan(1);
    expect(s.invoices.length).toBeLessThan(db.invoices.length);
  });

  it('a parent sees no other accounts, no staff pay and no other families’ messages', () => {
    const s = scopeDatabase(db, viewer('Tasha Robinson'));
    expect(s.accounts.map((a) => a.id)).toEqual([acct('Tasha Robinson').id]);
    expect(s.staff.every((x) => !x.payRate)).toBe(true);
    expect(s.timeEntries).toHaveLength(0);
    expect(s.messages.every((m) => (m.recipients ?? []).length === 0)).toBe(true);
    expect(s.activity).toHaveLength(0);
  });

  it('two parents in different families never see each other’s dancers', () => {
    const a = scopeDatabase(db, viewer('Mei Chen')).dancers.map((d) => d.id);
    const b = scopeDatabase(db, viewer('Tasha Robinson')).dancers.map((d) => d.id);
    expect(a.filter((id) => b.includes(id))).toEqual([]);
  });

  it('a teacher sees only dancers in their own classes, and no billing', () => {
    const v = viewer('Elena Morales');
    const s = scopeDatabase(db, v);
    expect(s.invoices).toHaveLength(0);
    expect(s.payments).toHaveLength(0);
    expect(s.dancers.every((d) => v.dancerIds.has(d.id))).toBe(true);
    expect(s.dancers.length).toBeLessThanOrEqual(db.dancers.length);
  });

  it('office staff without billing permission do not receive finance records', () => {
    const karen = acct('Karen Lewis');
    const noBilling: UserAccount = { ...karen, permissions: (karen.permissions ?? []).filter((p) => !p.startsWith('billing')), useRoleDefaults: false } as UserAccount;
    const s = scopeDatabase(db, serverViewer(db, noBilling));
    expect(s.invoices).toHaveLength(0);
    expect(s.payments).toHaveLength(0);
  });

  it('the public website gets no private data', () => {
    const s = scopePublic(db);
    for (const t of ['families', 'guardians', 'dancers', 'accounts', 'invoices', 'payments', 'messages', 'notifications', 'enrollments', 'attendance', 'registrations', 'timeEntries', 'activity', 'emergencyContacts'] as const) expect(s[t]).toHaveLength(0);
    expect(s.staff.every((x) => !x.payRate && !x.phone && !x.address)).toBe(true);
    expect(s.signupEvents.every((e) => !e.dancerIds?.length)).toBe(true);
  });
});

describe('permissions (writing)', () => {
  it('parents cannot record payments, credits or refunds (payment security)', () => {
    const fam = accountFamilyId(db, acct('Mei Chen'))!;
    refuses('Mei Chen', [put('payments', { id: 'p-x', familyId: fam, amount: 500, method: 'card', date: '2026-01-01' })]);
    refuses('Mei Chen', [put('credits', { id: 'c-x', familyId: fam, amount: 500 })]);
    refuses('Mei Chen', [put('refunds', { id: 'r-x', familyId: fam, amount: 500 })]);
  });

  it('parents cannot change invoices or lower an amount owed', () => {
    const inv = db.invoices.find((i) => i.familyId === accountFamilyId(db, acct('Mei Chen')))!;
    expect(inv).toBeTruthy();
    refuses('Mei Chen', [put('invoices', { ...inv, lines: [] })]);
    refuses('Mei Chen', [{ t: 'invoices', id: inv.id, op: 'del' }]);
  });

  it('a parent cannot edit another family', () => {
    const other = db.families.find((f) => f.id !== accountFamilyId(db, acct('Mei Chen')))!;
    refuses('Mei Chen', [put('families', { ...other, name: 'Hacked' })]);
  });

  it('a parent can update their own family address', () => {
    const own = db.families.find((f) => f.id === accountFamilyId(db, acct('Mei Chen')))!;
    allows('Mei Chen', [put('families', { ...own, address: '12 New Street' })]);
  });

  it('a parent cannot make themselves staff or give themselves permissions', () => {
    const me = acct('Mei Chen');
    refuses('Mei Chen', [put('accounts', { ...me, role: 'owner' })]);
    refuses('Mei Chen', [put('accounts', { ...me, permissions: ['billing.edit'], useRoleDefaults: false })]);
  });

  it('parents cannot change studio settings or post announcements', () => {
    refuses('Mei Chen', [{ t: 'settings', id: 'settings', op: 'put', data: { ...db.settings, studioName: 'Spam' } }]);
    refuses('Mei Chen', [put('announcements', { id: 'a-x', title: 'Buy cheap stuff', body: 'http://spam' })]);
  });

  it('parents cannot create accounts (no self-made memberships)', () => {
    refuses('Mei Chen', [put('accounts', { id: 'new-acct', role: 'parent', displayName: 'Fake', email: 'fake@example.com', active: true })]);
  });

  it('a teacher cannot approve their own hours', () => {
    const v = viewer('Elena Morales');
    refuses('Elena Morales', [put('timeEntries', { id: 't-x', staffId: v.staffId, date: '2026-01-05', hours: 40, status: 'approved', reviewedBy: v.account.id })]);
  });

  it('a teacher cannot change billing records', () => {
    const inv = db.invoices[0];
    refuses('Elena Morales', [put('invoices', { ...inv, state: 'void' })]);
  });

  it('office staff can record a payment; nobody can rewrite the activity log', () => {
    const fam = db.families[0];
    allows('Karen Lewis', [put('payments', { id: 'p-ok', familyId: fam.id, amount: 20, method: 'cash', date: '2026-01-01' })]);
    const entry = db.activity[0];
    if (entry) refuses('Karen Lewis', [put('activity', { ...entry, detail: 'changed' })]);
  });

  it('only the owner can change the owner account', () => {
    const owner = db.accounts.find((a) => a.role === 'owner')!;
    refuses('Karen Lewis', [put('accounts', { ...owner, active: false })]);
  });

  it('one refused change rejects the whole batch', () => {
    const own = db.families.find((f) => f.id === accountFamilyId(db, acct('Mei Chen')))!;
    refuses('Mei Chen', [put('families', { ...own, address: 'ok' }), put('payments', { id: 'p-y', familyId: own.id, amount: 1 })]);
  });

  it('unknown tables are refused', () => {
    refuses('Karen Lewis', [{ t: 'nonsense' as never, id: 'x', op: 'put', data: {} }]);
  });
});
