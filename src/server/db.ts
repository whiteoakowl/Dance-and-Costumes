import 'server-only';
import postgres from 'postgres';

/** Cloud mode is on when the database and session secret are configured (Netlify environment variables). */
export function cloudEnabled(): boolean {
  return !!process.env.DATABASE_URL && !!process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32;
}

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __studioSql?: Sql };

/** Shared connection pool. prepare:false works with Supabase's transaction pooler (port 6543). */
export function sql(): Sql {
  if (!g.__studioSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    g.__studioSql = postgres(url, {
      prepare: false,
      max: Number(process.env.DATABASE_POOL_SIZE ?? 5),
      idle_timeout: 20,
      connect_timeout: 15,
      ssl: local ? false : 'require',
      onnotice: () => {},
    });
  }
  return g.__studioSql;
}
