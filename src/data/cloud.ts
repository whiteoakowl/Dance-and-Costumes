'use client';
/**
 * Online mode: the studio's data lives in the database (Supabase) and this browser shows a copy of
 * what the signed-in person may see. Every change is sent to the server, which checks it before saving.
 * Changes made offline wait here and are sent when the connection returns.
 *
 * Browser-only mode (no database configured) keeps working exactly as before.
 */
import { useSyncExternalStore } from 'react';
import type { Database } from './types';
import { getDb, loadServerDb, setStorageKey, setSyncHook } from './store';
import { setViewer } from '../lib/session';

export type Change = { t: string; id: string; op: 'put' | 'del'; data?: unknown };
export interface SessionAccount {
  id: string;
  displayName: string;
  role: string;
}

interface CloudState {
  mode: 'loading' | 'local' | 'cloud';
  setUp: boolean;
  account: SessionAccount | null;
  pending: number;
  syncing: boolean;
  error: string | null;
  lastSync: string | null;
}

let state: CloudState = { mode: 'loading', setUp: true, account: null, pending: 0, syncing: false, error: null, lastSync: null };
const listeners = new Set<() => void>();
function set(patch: Partial<CloudState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function useCloud(): CloudState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
export const isCloud = () => state.mode === 'cloud';
export const cloudState = () => state;

const QUEUE_KEY = 'studio-cloud/queue';
let queue: Change[] = [];

/* --------------------------------------------------------------- diffing */

const TABLE_KEYS = (db: Database) => Object.keys(db).filter((k) => k !== 'meta' && k !== 'settings' && Array.isArray((db as unknown as Record<string, unknown>)[k]));

/** What changed between two versions of the data, as record-level changes. */
export function diffDatabases(prev: Database, next: Database): Change[] {
  const out: Change[] = [];
  for (const key of ['settings', 'meta'] as const) {
    if (JSON.stringify(prev[key]) !== JSON.stringify(next[key])) out.push({ t: key, id: key, op: 'put', data: next[key] });
  }
  const tables = new Set([...TABLE_KEYS(prev), ...TABLE_KEYS(next)]);
  for (const t of tables) {
    const a = ((prev as unknown as Record<string, { id: string }[]>)[t] ?? []) as { id: string }[];
    const b = ((next as unknown as Record<string, { id: string }[]>)[t] ?? []) as { id: string }[];
    if (a === b) continue;
    const before = new Map(a.map((r) => [r.id, r]));
    const seen = new Set<string>();
    for (const r of b) {
      seen.add(r.id);
      const old = before.get(r.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(r)) out.push({ t, id: r.id, op: 'put', data: r });
    }
    for (const r of a) if (!seen.has(r.id)) out.push({ t, id: r.id, op: 'del' });
  }
  return out;
}

/** Later changes to the same record replace earlier ones still waiting to be sent. */
function enqueue(changes: Change[]) {
  if (!changes.length) return;
  const keyOf = (c: Change) => `${c.t}/${c.id}`;
  const incoming = new Set(changes.map(keyOf));
  queue = [...queue.filter((c) => !incoming.has(keyOf(c))), ...changes];
  saveQueue();
  set({ pending: queue.length });
  void flush();
}
function saveQueue() {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* ignore */
  }
}

/* --------------------------------------------------------------- network */

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  let body: T;
  try {
    body = (await res.json()) as T;
  } catch {
    body = {} as T;
  }
  return { status: res.status, body };
}
export const post = <T = { ok?: boolean; error?: string }>(path: string, data: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(data) });

let flushing = false;
async function flush() {
  if (flushing || !queue.length || state.mode !== 'cloud') return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  flushing = true;
  set({ syncing: true });
  const batch = queue.slice(0, 2000);
  try {
    const { status, body } = await post<{ ok?: boolean; error?: string }>('/api/data', { changes: batch });
    if (status === 200) {
      const sent = new Set(batch);
      queue = queue.filter((c) => !sent.has(c));
      saveQueue();
      set({ pending: queue.length, error: null, lastSync: new Date().toISOString() });
    } else if (status === 401) {
      set({ error: 'You were signed out. Please sign in again.' });
      setTimeout(() => location.reload(), 1500);
    } else if (status === 403 || status === 400 || status === 409) {
      // The server refused: drop these changes and show the saved data again.
      queue = queue.filter((c) => !batch.includes(c));
      saveQueue();
      set({ pending: queue.length, error: body.error ?? 'That change was not allowed.' });
      await refresh(true);
    } else {
      set({ error: 'Could not save to the server. Retrying…' });
      setTimeout(() => void flush(), 10_000);
    }
  } catch {
    // Offline or the server is unreachable: keep the changes and retry.
    setTimeout(() => void flush(), 15_000);
  } finally {
    flushing = false;
    set({ syncing: false });
    if (queue.length && state.error === null) void flush();
  }
}

/** Fetches the latest data from the server (skipped while local changes are still waiting). */
export async function refresh(force = false) {
  if (state.mode !== 'cloud' || (!force && queue.length)) return;
  try {
    const { status, body } = await api<{ db?: Database }>('/api/data');
    if (status === 200 && body.db && (force || !queue.length)) loadServerDb(body.db);
    else if (status === 401) location.reload();
  } catch {
    /* offline: keep showing the saved copy */
  }
}

export function clearError() {
  set({ error: null });
}

/* ------------------------------------------------------------------ start */

/** Works out the mode and, when online and signed in, loads this person's data. */
export async function initCloud(): Promise<CloudState> {
  let session: { mode?: string; setUp?: boolean; account?: SessionAccount | null };
  try {
    session = (await api<typeof session>('/api/session')).body;
  } catch {
    // Offline: fall back to the cached copy if this device was signed in before.
    const cachedAccount = localStorage.getItem('studio-cloud/account');
    if (cachedAccount) {
      const account = JSON.parse(cachedAccount) as SessionAccount;
      startCloud(account, null);
      set({ mode: 'cloud', setUp: true, account });
      return state;
    }
    set({ mode: 'local' });
    return state;
  }
  if (session.mode !== 'cloud') {
    set({ mode: 'local' });
    return state;
  }
  if (!session.account) {
    set({ mode: 'cloud', setUp: !!session.setUp, account: null });
    return state;
  }
  const { status, body } = await api<{ db?: Database }>('/api/data');
  startCloud(session.account, status === 200 ? (body.db ?? null) : null);
  set({ mode: 'cloud', setUp: true, account: session.account });
  return state;
}

function startCloud(account: SessionAccount, db: Database | null) {
  setStorageKey(`studio-cloud/data/${account.id}`);
  localStorage.setItem('studio-cloud/account', JSON.stringify(account));
  if (db) loadServerDb(db);
  else {
    const cached = localStorage.getItem(`studio-cloud/data/${account.id}`);
    if (cached) loadServerDb(JSON.parse(cached) as Database);
  }
  try {
    queue = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as Change[];
  } catch {
    queue = [];
  }
  state = { ...state, pending: queue.length };
  setViewer(account.id);
  setSyncHook((prev, next) => enqueue(diffDatabases(prev, next)));
  window.addEventListener('online', () => void flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void (queue.length ? flush() : refresh());
  });
  setInterval(() => void (queue.length ? flush() : refresh()), 60_000);
  if (queue.length) setTimeout(() => void flush(), 500);
}

/** Signs out and removes this person's data from the device. */
export async function signOut() {
  try {
    await post('/api/auth/logout', {});
  } finally {
    const id = state.account?.id;
    if (id) localStorage.removeItem(`studio-cloud/data/${id}`);
    localStorage.removeItem('studio-cloud/account');
    localStorage.removeItem(QUEUE_KEY);
    location.assign('/');
  }
}

/** Current database, for components that need it outside React. */
export const currentDb = getDb;
