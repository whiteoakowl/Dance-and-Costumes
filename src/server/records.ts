import 'server-only';
import type { Database, UserAccount } from '../data/types';
import { emptyDatabase, normalizeDatabase } from '../data/store';
import { TABLES, type Change } from './policy';
import type { TransactionSql } from 'postgres';
import { sql } from './db';

/** A connection or a transaction (both run queries the same way). */
type Tx = TransactionSql;

/** Loads the whole studio database from Postgres (one row per record). */
export async function loadDatabase(tx: Tx = sql() as unknown as Tx): Promise<Database> {
  const [rows, singles] = await Promise.all([
    tx<{ tbl: string; data: unknown }[]>`select tbl, data from studio.records`,
    tx<{ key: string; data: unknown }[]>`select key, data from studio.singletons`,
  ]);
  const base = emptyDatabase();
  const raw: Record<string, unknown> = { meta: base.meta, settings: base.settings };
  for (const t of TABLES) raw[t] = [];
  for (const s of singles) raw[s.key] = s.data;
  for (const r of rows) (raw[r.tbl] as unknown[] | undefined)?.push(r.data);
  return normalizeDatabase(raw);
}

/** True once the studio has been set up (there is at least one sign-in). */
export async function isSetUp(tx: Tx = sql() as unknown as Tx): Promise<boolean> {
  const [row] = await tx`select exists (select 1 from studio.logins) as ok`;
  return !!row.ok;
}

export async function loadAccount(id: string, tx: Tx = sql() as unknown as Tx): Promise<UserAccount | null> {
  const [row] = await tx<{ data: UserAccount }[]>`select data from studio.records where tbl = 'accounts' and id = ${id}`;
  return row?.data ?? null;
}

/** Saves already-authorised changes. Must run inside a transaction. */
export async function applyChanges(tx: Tx, changes: Change[], by: string) {
  for (const c of changes) {
    if (c.t === 'settings' || c.t === 'meta') {
      await tx`insert into studio.singletons (key, data, updated_at, updated_by) values (${c.t}, ${tx.json(c.data as never)}, now(), ${by})
               on conflict (key) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by`;
    } else if (c.op === 'del') {
      await tx`delete from studio.records where tbl = ${c.t} and id = ${c.id}`;
    } else {
      await tx`insert into studio.records (tbl, id, data, updated_at, updated_by) values (${c.t}, ${c.id}, ${tx.json(c.data as never)}, now(), ${by})
               on conflict (tbl, id) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by`;
    }
  }
}

/** Every record in a database as "put" changes (used when a studio is first set up from a device's data). */
export function databaseAsChanges(db: Database): Change[] {
  const out: Change[] = [
    { t: 'settings', id: 'settings', op: 'put', data: db.settings as unknown as Record<string, unknown> },
    { t: 'meta', id: 'meta', op: 'put', data: db.meta as unknown as Record<string, unknown> },
  ];
  for (const t of TABLES) for (const r of (db[t] ?? []) as { id: string }[]) if (r && typeof r.id === 'string') out.push({ t, id: r.id, op: 'put', data: r as unknown as Record<string, unknown> });
  return out;
}
