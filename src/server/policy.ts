/**
 * Who may see and change what — enforced on the server for every request.
 *
 * Reading: scopeDatabase() returns only the records (and fields) a signed-in person may see.
 *   - Owner / office: the whole studio, minus billing, payroll or medical details their permissions exclude.
 *   - Teachers: studio schedule and productions, plus only the dancers, enrollments and attendance of
 *     their own classes. No family contacts, billing or other staff's pay.
 *   - Parents / dancers: public studio information plus ONLY their own family's records.
 *   - Performance staff: costumes, props, shows and productions, with dancers' names and sizes only.
 *
 * Writing: checkChanges() refuses any change the person isn't allowed to make. Every row is checked
 * against the stored version, so a modified browser cannot reach other families' data, record
 * payments, approve its own hours or change permissions.
 *
 * This file has no database code so it can be unit-tested directly (tests/policy.test.ts).
 */
import type { Database, ID, UserAccount } from '../data/types';
import { accountFamilyId, permissionsOf, portalOf, staffClassIds, type Permission, type Portal } from '../data/studio';
import { inboxFor, notificationsFor } from '../data/commsActions';

export type TableName = Exclude<keyof Database, 'meta' | 'settings'>;
export type Row = { id: ID } & Record<string, unknown>;

export const TABLES: TableName[] = [
  'dancers', 'categories', 'costumes', 'accessories', 'costumeNotes', 'storageLocations', 'shows', 'performances', 'casts', 'castMembers',
  'assignments', 'volunteers', 'workOrders', 'photos', 'accounts', 'families', 'guardians', 'emergencyContacts', 'staff', 'schoolYears',
  'classrooms', 'classes', 'enrollments', 'studioEvents', 'sessionChanges', 'attendance', 'timeEntries', 'notices', 'announcements', 'activity',
  'invoices', 'payments', 'refunds', 'credits', 'recitals', 'recitalNumbers', 'lineup', 'performanceExtras', 'checkIns', 'quickChanges',
  'backstageRoles', 'checkouts', 'conflictOverrides', 'teams', 'signupEvents', 'eventRegistrations', 'registrations', 'policies', 'policySignatures',
  'fundraisers', 'fundraiserTransactions', 'ticketEvents', 'ticketOrders', 'messages', 'messageTemplates', 'notifications', 'media', 'classVideos',
  'classNotes', 'scheduleRequests', 'sitePages',
];
const TABLE_SET = new Set<string>(TABLES);
export const isTable = (t: string): t is TableName => TABLE_SET.has(t);

/** One change sent by a browser: create/replace a record ("put") or delete it ("del"). */
export interface Change {
  t: TableName | 'settings' | 'meta';
  id: ID;
  op: 'put' | 'del';
  data?: Record<string, unknown>;
}

export interface ServerViewer {
  account: UserAccount;
  portal: Portal;
  perms: Set<Permission>;
  can: (p: Permission) => boolean;
  admin: boolean; // owner or office
  familyId: ID | null;
  staffId: ID | null;
  classIds: Set<ID>; // teacher's classes
  dancerIds: Set<ID>; // the family's dancers (parents) or the class rosters (teachers)
  name: string;
}

export function serverViewer(db: Database, account: UserAccount): ServerViewer {
  const perms = permissionsOf(account);
  const portal = portalOf[account.role];
  const familyId = accountFamilyId(db, account);
  const staffId = account.staffId ?? null;
  const classIds = new Set(portal === 'teacher' ? staffClassIds(db, staffId) : []);
  let dancerIds = new Set<ID>();
  if (portal === 'parent') {
    dancerIds = new Set(db.dancers.filter((d) => familyId && d.familyId === familyId).map((d) => d.id));
    if (account.dancerId) dancerIds.add(account.dancerId);
  } else if (portal === 'teacher') {
    dancerIds = new Set(db.enrollments.filter((e) => classIds.has(e.classId)).map((e) => e.dancerId));
    for (const t of db.teams) if (staffId && (t.teacherIds ?? []).includes(staffId)) for (const d of t.dancerIds ?? []) dancerIds.add(d);
  }
  return {
    account,
    portal,
    perms,
    can: (p) => perms.has(p),
    admin: portal === 'management' || portal === 'office',
    familyId,
    staffId,
    classIds,
    dancerIds,
    name: account.displayName,
  };
}

/* =============================================================== reading */

const FINANCE: TableName[] = ['invoices', 'payments', 'refunds', 'credits'];
/** Studio information any signed-in person may see (schedule, productions, public pages). */
const STUDIO_INFO: TableName[] = [
  'categories', 'storageLocations', 'shows', 'performances', 'schoolYears', 'classrooms', 'classes', 'studioEvents', 'sessionChanges',
  'recitals', 'recitalNumbers', 'lineup', 'teams', 'signupEvents', 'fundraisers', 'ticketEvents', 'sitePages', 'costumes', 'accessories',
];
const PRODUCTION: TableName[] = [
  'costumes', 'accessories', 'costumeNotes', 'storageLocations', 'categories', 'workOrders', 'photos', 'shows', 'performances', 'casts',
  'castMembers', 'assignments', 'recitals', 'recitalNumbers', 'lineup', 'performanceExtras', 'checkIns', 'quickChanges', 'backstageRoles',
  'checkouts', 'conflictOverrides', 'ticketEvents',
];

const STAFF_PRIVATE = ['payRate', 'payType', 'address', 'emergencyContact', 'notes', 'phone', 'email', 'hireDate'] as const;
const DANCER_MEDICAL = ['medicalNotes', 'allergies'] as const;

function omit<T extends object>(row: T, keys: readonly string[]): T {
  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const k of keys) if (k in copy) copy[k] = typeof copy[k] === 'number' ? 0 : '';
  return copy as T;
}

/** A copy of the database containing only what this person may see. */
export function scopeDatabase(db: Database, v: ServerViewer): Database {
  const out = { meta: db.meta, settings: db.settings } as Database;
  const set = <K extends TableName>(t: K, rows: Database[K]) => ((out as unknown as Record<string, unknown>)[t] = rows);
  for (const t of TABLES) set(t, [] as never);

  if (v.admin) {
    for (const t of TABLES) set(t, db[t] as never);
    if (!v.can('billing.view')) for (const t of FINANCE) set(t, [] as never);
    if (!v.can('payroll.view') && !v.can('hours.approve')) set('timeEntries', db.timeEntries.filter((e) => e.staffId === v.staffId));
    if (!v.can('payroll.view')) set('staff', db.staff.map((s) => (s.id === v.staffId ? s : omit(s, ['payRate', 'payType']))));
    if (!v.can('medical.view')) set('dancers', db.dancers.map((d) => omit(d, DANCER_MEDICAL)));
    return out;
  }

  // Everyone else: studio information first.
  for (const t of STUDIO_INFO) set(t, db[t] as never);
  set('staff', db.staff.filter((s) => s.status === 'active' || s.id === v.staffId).map((s) => (s.id === v.staffId ? s : omit(s, STAFF_PRIVATE))));
  set('accounts', db.accounts.filter((a) => a.id === v.account.id));
  set('announcements', db.announcements.filter((a) => a.audience === 'everyone' || (v.portal === 'parent' ? a.audience === 'families' : a.audience === 'staff') || (a.audience === 'class' && a.classId && audienceClass(db, v, a.classId))));
  set('policies', db.policies.filter((p) => p.active !== false && (p.audience !== 'families' || (!!v.familyId && p.familyIds.includes(v.familyId)))));
  const who = { familyId: v.familyId, staffId: v.staffId, admin: false };
  set('messages', inboxFor(db, who).map((m) => ({ ...m, recipients: [], deliveries: m.deliveries.filter((d) => (v.familyId && d.familyId === v.familyId) || (v.staffId && d.staffId === v.staffId)) })));
  set('notifications', notificationsFor(db, who));
  set('notices', db.notices.filter((n) => (v.familyId && n.familyIds.includes(v.familyId)) || (v.staffId && n.staffIds.includes(v.staffId)) || (n.classId && audienceClass(db, v, n.classId))));
  set('media', db.media.filter((m) => m.visibility === 'public' || m.visibility === (v.portal === 'parent' ? 'parents' : 'staff') || (v.portal !== 'parent' && m.visibility === 'parents')));

  if (v.portal === 'parent') {
    const F = v.familyId;
    const mine = <T extends { familyId?: ID | null }>(rows: T[]) => rows.filter((r) => !!F && r.familyId === F);
    const myDancer = <T extends { dancerId?: ID | null }>(rows: T[]) => rows.filter((r) => !!r.dancerId && v.dancerIds.has(r.dancerId));
    set('families', db.families.filter((f) => f.id === F));
    set('guardians', mine(db.guardians));
    set('emergencyContacts', mine(db.emergencyContacts));
    set('dancers', db.dancers.filter((d) => v.dancerIds.has(d.id)));
    set('enrollments', myDancer(db.enrollments));
    set('attendance', myDancer(db.attendance));
    for (const t of FINANCE) set(t, mine(db[t] as { familyId?: ID | null }[]) as never);
    set('registrations', mine(db.registrations));
    set('eventRegistrations', mine(db.eventRegistrations));
    set('policySignatures', mine(db.policySignatures));
    set('fundraiserTransactions', mine(db.fundraiserTransactions));
    set('ticketOrders', mine(db.ticketOrders));
    set('checkouts', mine(db.checkouts));
    set('castMembers', myDancer(db.castMembers));
    set('assignments', myDancer(db.assignments));
    set('checkIns', myDancer(db.checkIns));
    set('quickChanges', myDancer(db.quickChanges));
    const myClasses = new Set(db.enrollments.filter((e) => v.dancerIds.has(e.dancerId)).map((e) => e.classId));
    set('classVideos', db.classVideos.filter((c) => myClasses.has(c.classId)));
    set('classNotes', db.classNotes.filter((c) => myClasses.has(c.classId)));
    set('photos', db.photos.filter((p) => p.ownerType === 'item' || v.dancerIds.has(p.ownerId)));
    return out;
  }

  if (v.portal === 'teacher') {
    const inClass = <T extends { classId?: ID | null }>(rows: T[]) => rows.filter((r) => !!r.classId && v.classIds.has(r.classId));
    set('dancers', db.dancers.filter((d) => v.dancerIds.has(d.id)).map((d) => (v.can('medical.view') ? d : omit(d, DANCER_MEDICAL))));
    set('enrollments', inClass(db.enrollments));
    set('attendance', inClass(db.attendance));
    set('timeEntries', db.timeEntries.filter((e) => e.staffId === v.staffId));
    set('classVideos', inClass(db.classVideos));
    set('classNotes', inClass(db.classNotes));
    set('scheduleRequests', db.scheduleRequests.filter((r) => r.staffId === v.staffId));
    if (v.can('families.view')) {
      const fams = new Set(db.dancers.filter((d) => v.dancerIds.has(d.id)).map((d) => d.familyId));
      set('families', db.families.filter((f) => fams.has(f.id)));
      set('guardians', db.guardians.filter((g) => fams.has(g.familyId)));
      set('emergencyContacts', db.emergencyContacts.filter((g) => fams.has(g.familyId)));
    }
    if (v.can('shows.view') || v.can('costumes.view')) {
      set('casts', db.casts);
      set('castMembers', db.castMembers.filter((c) => v.dancerIds.has(c.dancerId)));
      set('assignments', db.assignments.filter((a) => !a.dancerId || v.dancerIds.has(a.dancerId)));
    }
    set('photos', db.photos.filter((p) => p.ownerType === 'item' || v.dancerIds.has(p.ownerId)));
    return out;
  }

  // Performance staff.
  for (const t of PRODUCTION) set(t, db[t] as never);
  set('dancers', db.dancers.map((d) => omit(d, [...DANCER_MEDICAL, 'notes'])));
  set('families', db.families.map((f) => ({ ...omit(f, ['address', 'city', 'state', 'zip', 'notes']) })));
  set('classes', db.classes);
  set('enrollments', db.enrollments);
  if (v.can('volunteers.view')) set('volunteers', db.volunteers);
  set('checkouts', db.checkouts);
  return out;
}

function audienceClass(db: Database, v: ServerViewer, classId: ID) {
  if (v.portal === 'teacher') return v.classIds.has(classId);
  if (v.portal === 'parent') return db.enrollments.some((e) => e.classId === classId && v.dancerIds.has(e.dancerId));
  return false;
}

/* =============================================================== writing */

export class Refused extends Error {
  constructor(message: string, readonly detail: string) {
    super(message);
  }
}

const READ_RECEIPT_TABLES = new Set<TableName>(['messages', 'notices', 'notifications']);
const ACCOUNT_SELF_FIELDS = new Set(['lastActiveAt', 'notifyEmail', 'notifySms', 'notifyInApp', 'updatedAt']);
const IGNORED = new Set(['updatedAt']);

function changedKeys(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): string[] {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]));
}
const onlyChanged = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined, allowed: Set<string>) => changedKeys(a, b).every((k) => allowed.has(k) || IGNORED.has(k));

/** Write permission each table needs for owner / office staff. Tables not listed: any office account. */
const ADMIN_WRITE_PERMISSION: Partial<Record<TableName, Permission>> = {
  accounts: 'accounts.manage',
  payments: 'billing.edit',
  refunds: 'billing.edit',
  credits: 'billing.edit',
  sitePages: 'website.edit',
};

/**
 * Checks a batch of changes against the stored database. Throws Refused for the first change that
 * isn't allowed; nothing in the batch is saved in that case.
 */
export function checkChanges(db: Database, v: ServerViewer, changes: Change[]): void {
  for (const c of changes) {
    if (c.t !== 'settings' && c.t !== 'meta' && !isTable(c.t)) throw new Refused('Unknown kind of record.', `table ${String(c.t)}`);
    if (typeof c.id !== 'string' || !c.id || c.id.length > 100) throw new Refused('Invalid record.', 'bad id');
    if (c.op === 'put') {
      if (!c.data || typeof c.data !== 'object' || Array.isArray(c.data)) throw new Refused('Invalid record.', 'missing data');
      if (c.t !== 'settings' && c.t !== 'meta' && c.data.id !== c.id) throw new Refused('Invalid record.', 'id mismatch');
    } else if (c.op !== 'del') throw new Refused('Invalid change.', `op ${String(c.op)}`);
    checkOne(db, v, c);
  }
}

function checkOne(db: Database, v: ServerViewer, c: Change) {
  const deny = (why: string): never => {
    throw new Refused("You don't have permission to make that change.", `${v.account.role} ${c.op} ${c.t}/${c.id}: ${why}`);
  };

  if (c.t === 'settings' || c.t === 'meta') {
    if (c.op === 'del') deny('cannot delete');
    if (v.can('settings.edit')) return;
    const before = (c.t === 'settings' ? db.settings : db.meta) as unknown as Record<string, unknown>;
    const keys = changedKeys(before, c.data);
    // Counters that go up as records are created, and clearing a deleted logo, are allowed for anyone who can make those records.
    const counters = c.t === 'settings' ? ['nextInvoiceNumber'] : ['nextCostumeNumber', 'nextPropNumber'];
    const ok = keys.every((k) => (counters.includes(k) && Number(c.data![k]) > Number(before[k] ?? 0)) || (k === 'logoFileId' && c.data![k] === null && v.can('media.manage')));
    if (!ok) deny(`settings fields ${keys.join(',')}`);
    return;
  }

  const t = c.t;
  const before = (db[t] as unknown as Row[]).find((r) => r.id === c.id);
  const after = c.op === 'put' ? (c.data as Row) : undefined;

  // The activity log: entries can be added but never edited. Office staff's browsers trim the oldest entries.
  if (t === 'activity') {
    if (c.op === 'del' ? !v.admin : !!before) deny('activity log entries cannot be changed');
    return;
  }

  // Your own account: activity time and notification choices.
  if (t === 'accounts' && c.id === v.account.id && before && after && onlyChanged(before, after, ACCOUNT_SELF_FIELDS)) return;
  if (t === 'accounts' && after && before && c.id === v.account.id && (after.role !== before.role || JSON.stringify(after.permissions) !== JSON.stringify(before.permissions))) deny('cannot change own role');

  // Marking something as read: only adding yourself to readBy.
  if (READ_RECEIPT_TABLES.has(t) && before && after && onlyChanged(before, after, new Set(['readBy']))) {
    const was = new Set((before.readBy as ID[]) ?? []);
    const now = (after.readBy as ID[]) ?? [];
    const added = now.filter((x) => !was.has(x));
    if (added.every((x) => x === v.account.id) && [...was].every((x) => now.includes(x))) return;
    deny('readBy may only add yourself');
  }

  if (v.admin) return checkAdmin(db, v, t, before, after, deny);
  if (v.portal === 'parent') return checkParent(db, v, t, before, after, deny);
  if (v.portal === 'teacher') return checkTeacher(db, v, t, before, after, deny);
  return checkPerformance(db, v, t, before, after, deny);
}

type Deny = (why: string) => never;

function checkAdmin(_db: Database, v: ServerViewer, t: TableName, before: Row | undefined, after: Row | undefined, deny: Deny) {
  const need = ADMIN_WRITE_PERMISSION[t];
  if (need && !v.can(need)) deny(`needs ${need}`);
  if (t === 'accounts') {
    const target = (after ?? before) as unknown as UserAccount;
    // Only the owner can create, change or remove owner accounts.
    if ((target.role === 'owner' || before?.role === 'owner') && v.account.role !== 'owner') deny('owner accounts');
  }
  if (FINANCE.includes(t) && !v.can('billing.view') && !v.can('billing.edit') && !v.can('events.manage')) deny('billing');
  if (t === 'timeEntries') {
    const own = (after ?? before)?.staffId === v.staffId;
    if (!own && !v.can('hours.approve')) deny('other staff hours');
    if (own && !v.can('hours.approve') && after && approvalChanged(before, after)) deny('approving own hours');
  }
  if (!v.can('payroll.view') && t === 'staff' && before && after && changedKeys(before, after).some((k) => k === 'payRate' || k === 'payType')) deny('pay rates');
}

/** True when a change approves/rejects hours (or edits the review), instead of submitting them. */
function approvalChanged(before: Row | undefined, after: Row) {
  if (!before) return String(after.status ?? 'pending') !== 'pending' || !!after.reviewedBy;
  return ['status', 'reviewedBy', 'reviewedAt', 'reviewNote'].some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])) && !(String(after.status) === 'pending' && !after.reviewedBy);
}

function checkParent(db: Database, v: ServerViewer, t: TableName, before: Row | undefined, after: Row | undefined, deny: Deny) {
  const F = v.familyId;
  if (!F) deny('account is not linked to a family');
  const famOk = (r: Row | undefined) => !r || r.familyId === F;
  const both = (pred: (r: Row | undefined) => boolean) => pred(before) && pred(after);
  switch (t) {
    case 'families':
      if (!before || !after || before.id !== F || !onlyChanged(before, after, new Set(['name', 'address', 'city', 'state', 'zip']))) deny('own family contact details only');
      return;
    case 'guardians':
    case 'emergencyContacts':
      if (!both(famOk)) deny('other family');
      if (t === 'guardians' && before && after && onlyChanged(before, after, new Set(['firstName', 'lastName', 'relationship', 'email', 'phone', 'emailConsent', 'smsConsent'])) === false) deny('guardian fields');
      return;
    case 'dancers':
      if (!before || !after || !v.dancerIds.has(before.id) || !onlyChanged(before, after, new Set(['clothingSize', 'costumeSize', 'shoeSize', 'medicalNotes', 'allergies', 'birthday']))) deny('own dancers: sizes and health notes only');
      return;
    case 'registrations':
      if (!both(famOk)) deny('other family');
      if (after && (after.status ?? 'pending') !== 'pending') deny('registration status');
      if (before && before.status !== 'pending') deny('already reviewed');
      return;
    case 'eventRegistrations': {
      if (!both(famOk) || (after && !v.dancerIds.has(String(after.dancerId)))) deny('other family');
      return;
    }
    case 'policySignatures':
      if (before || !after || after.familyId !== F) deny('signatures can only be added');
      return;
    case 'invoices': {
      // Signing up for an event that has a fee creates its invoice; the price must match the event.
      if (before || !after || after.familyId !== F || after.source !== 'event') deny('invoices');
      const ev = db.signupEvents.find((e) => e.id === after.sourceId);
      const lines = (after.lines as { unitPrice: number; quantity: number }[]) ?? [];
      if (!ev || !lines.length || lines.some((l) => Number(l.unitPrice) !== Number(ev.cost) || Number(l.quantity) !== 1) || Number(after.discount ?? 0) !== 0) deny('invoice does not match the event fee');
      if (Array.isArray(after.payments) && after.payments.length) deny('invoice payments');
      return;
    }
    case 'notifications':
    case 'messages':
    case 'notices':
      deny('only marking as read');
      return;
    default:
      deny('not allowed for families');
  }
}

function checkTeacher(_db: Database, v: ServerViewer, t: TableName, before: Row | undefined, after: Row | undefined, deny: Deny) {
  const inClass = (r: Row | undefined) => !r || (!!r.classId && v.classIds.has(String(r.classId)));
  const both = (pred: (r: Row | undefined) => boolean) => pred(before) && pred(after);
  switch (t) {
    case 'attendance':
      if (!v.can('attendance.take') || !both(inClass)) deny('attendance for own classes only');
      return;
    case 'timeEntries':
      if (!both((r) => !r || r.staffId === v.staffId)) deny('own hours only');
      if (after && approvalChanged(before, after)) deny('approving hours');
      if (before && before.status !== 'pending') deny('changing reviewed hours');
      return;
    case 'classNotes':
    case 'classVideos':
      if (!both(inClass)) deny('own classes only');
      return;
    case 'scheduleRequests':
      if (!both((r) => !r || r.staffId === v.staffId)) deny('own requests only');
      if (after && before && (before.status !== after.status || before.respondedBy !== after.respondedBy)) deny('responding to requests');
      return;
    case 'announcements':
      if (!v.can('announcements.post')) deny('needs announcements.post');
      if (!both((r) => !r || r.author === v.name)) deny("other people's announcements");
      if (after && after.audience === 'class' && !inClass(after)) deny('class not taught');
      return;
    case 'media':
      if (before && before.uploadedBy !== v.name) deny("other people's files");
      return;
    default:
      if (PRODUCTION.includes(t) && v.can('costumes.edit')) return;
      deny('not allowed for teachers');
  }
}

const PERF_PERMISSION: Partial<Record<TableName, Permission>> = {
  costumes: 'costumes.edit', accessories: 'costumes.edit', costumeNotes: 'costumes.edit', storageLocations: 'costumes.edit', categories: 'costumes.edit', workOrders: 'costumes.edit', photos: 'costumes.edit',
  shows: 'shows.edit', performances: 'shows.edit', casts: 'shows.edit', castMembers: 'shows.edit', assignments: 'shows.edit',
  recitals: 'productions.manage', recitalNumbers: 'productions.manage', lineup: 'productions.manage', performanceExtras: 'productions.manage', checkIns: 'productions.manage',
  quickChanges: 'productions.manage', backstageRoles: 'productions.manage', checkouts: 'productions.manage', conflictOverrides: 'productions.manage',
  media: 'media.manage',
};

function checkPerformance(_db: Database, v: ServerViewer, t: TableName, before: Row | undefined, after: Row | undefined, deny: Deny) {
  const need = PERF_PERMISSION[t];
  if (!need || !v.can(need)) deny('not allowed for performance staff');
  if (t === 'photos' && ((after && after.ownerType !== 'item') || (before && before.ownerType !== 'item'))) deny('dancer photos');
}

/* ============================================================ public site */

/**
 * What anyone on the internet may see, for the public website and registration form:
 * published pages, the class schedule, teacher names and bios, events and recitals.
 * No families, dancers, contacts, billing or internal notes.
 */
export function scopePublic(db: Database): Database {
  const out = { meta: db.meta } as Database;
  const s = db.settings;
  out.settings = { ...s, reminders: [], refundPolicy: s.refundPolicy } as Database['settings'];
  for (const t of TABLES) (out as unknown as Record<string, unknown>)[t] = [];
  out.sitePages = db.sitePages.filter((p) => p.published).map((p) => ({ ...p, draft: p.live }));
  out.schoolYears = db.schoolYears;
  out.classrooms = db.classrooms;
  out.classes = db.classes;
  out.studioEvents = db.studioEvents;
  out.sessionChanges = db.sessionChanges;
  out.recitals = db.recitals;
  out.teams = db.teams.map((t) => ({ ...t, dancerIds: [] }));
  out.signupEvents = db.signupEvents.map((e) => ({ ...e, dancerIds: [] }));
  out.ticketEvents = db.ticketEvents;
  out.policies = db.policies.filter((p) => p.active && p.audience === 'all');
  out.media = db.media.filter((m) => m.visibility === 'public');
  out.staff = db.staff.filter((x) => x.status === 'active').map((x) => omit(x, STAFF_PRIVATE));
  return out;
}
