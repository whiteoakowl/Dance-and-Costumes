// Applies supabase/migrations/*.sql to the database in DATABASE_URL, once each, in order.
// Runs before every build. Without DATABASE_URL it does nothing (the app stays in browser-only mode).
// A failing migration stops the build, so Netlify keeps the previous working version live.
import { readdirSync, readFileSync } from 'node:fs';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.log('migrate: DATABASE_URL not set, skipping (browser-only mode)');
  process.exit(0);
}
// On Netlify, only the production deploy changes the database. Previews of other branches must not
// change the live database's tables. (Previews still *read* it if they get DATABASE_URL: see OPERATIONS.md.)
if (process.env.NETLIFY && process.env.CONTEXT && process.env.CONTEXT !== 'production' && process.env.MIGRATE_PREVIEWS !== '1') {
  console.log(`migrate: skipping on a Netlify ${process.env.CONTEXT} build (only production migrates)`);
  process.exit(0);
}

const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {}, connect_timeout: 20 });
try {
  await sql`create schema if not exists studio`;
  await sql`create table if not exists studio.schema_migrations (version text primary key, applied_at timestamptz not null default now())`;
  await sql`alter table studio.schema_migrations enable row level security`;
  // Only one build migrates at a time.
  await sql`select pg_advisory_lock(727211)`;
  const done = new Set((await sql`select version from studio.schema_migrations`).map((r) => r.version));
  const files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const text = readFileSync(`supabase/migrations/${file}`, 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into studio.schema_migrations (version) values (${file})`;
    });
    console.log(`migrate: applied ${file}`);
  }
  console.log(`migrate: database is up to date (${files.length} migration${files.length === 1 ? '' : 's'})`);
} catch (err) {
  console.error('migrate: FAILED —', err.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
