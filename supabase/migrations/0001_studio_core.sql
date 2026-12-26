-- Dance Studio & Costumes: core tables.
--
-- Security model
-- * Everything lives in the private "studio" schema, which Supabase's public Data API does not expose.
-- * Row Level Security is ON for every table with NO policies, and the anon / authenticated roles
--   have no privileges at all. Even if a public Supabase key leaked, it could not read or change anything.
-- * Only this website's server connects (with DATABASE_URL) and it decides, per signed-in person,
--   which rows they may see or change (src/server/policy.ts).

create schema if not exists studio;
revoke all on schema studio from public;

-- The studio's records (dancers, families, classes, invoices, …). One row per record;
-- "tbl" is the record type and "data" the record itself.
create table if not exists studio.records (
  tbl        text        not null,
  id         text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (tbl, id),
  constraint records_tbl_format check (tbl ~ '^[a-zA-Z]{2,40}$'),
  constraint records_id_format check (length(id) between 1 and 100)
);

-- One-off documents: studio settings and data-format info.
create table if not exists studio.singletons (
  key        text        primary key check (key in ('settings', 'meta')),
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Sign-in details, one per app account. Passwords are stored only as scrypt hashes.
create table if not exists studio.logins (
  account_id          text        primary key,
  email               text        not null unique check (email = lower(email)),
  password_hash       text,
  failed_attempts     integer     not null default 0,
  locked_until        timestamptz,
  last_login_at       timestamptz,
  password_changed_at timestamptz,
  created_at          timestamptz not null default now()
);

-- Signed-in browsers. Only a hash of each session token is stored.
create table if not exists studio.sessions (
  id           uuid        primary key default gen_random_uuid(),
  token_hash   text        not null unique,
  account_id   text        not null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  ip           text,
  user_agent   text
);
create index if not exists sessions_account_idx on studio.sessions (account_id);

-- One-time invite and password-reset links (hashed, expiring, single use).
create table if not exists studio.auth_tokens (
  token_hash text        primary key,
  kind       text        not null check (kind in ('invite', 'reset')),
  account_id text        not null,
  email      text        not null,
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

-- Who did what: sign-ins, invites, permission refusals, data changes.
create table if not exists studio.audit_log (
  id         bigserial   primary key,
  at         timestamptz not null default now(),
  account_id text,
  action     text        not null,
  detail     jsonb,
  ip         text
);
create index if not exists audit_log_at_idx on studio.audit_log (at desc);

-- Counters for rate limiting (sign-in attempts, public forms, error reports).
create table if not exists studio.rate_limits (
  key          text        primary key,
  window_start timestamptz not null,
  count        integer     not null
);

-- Errors reported by the website and browsers, for the owner to review.
create table if not exists studio.error_log (
  id         bigserial   primary key,
  at         timestamptz not null default now(),
  source     text        not null check (source in ('server', 'browser')),
  message    text        not null,
  stack      text,
  url        text,
  digest     text,
  account_id text,
  user_agent text
);
create index if not exists error_log_at_idx on studio.error_log (at desc);

-- Lock every table down: RLS on, no policies, no privileges for Supabase's API roles.
do $$
declare t text;
begin
  foreach t in array array['records','singletons','logins','sessions','auth_tokens','audit_log','rate_limits','error_log'] loop
    execute format('alter table studio.%I enable row level security', t);
    execute format('revoke all on studio.%I from public', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema studio from anon';
    execute 'revoke all on all tables in schema studio from anon';
    execute 'revoke all on all sequences in schema studio from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema studio from authenticated';
    execute 'revoke all on all tables in schema studio from authenticated';
    execute 'revoke all on all sequences in schema studio from authenticated';
  end if;
end $$;

-- New tables created later in this schema start locked too.
alter default privileges in schema studio revoke all on tables from public;
alter default privileges in schema studio revoke all on sequences from public;
