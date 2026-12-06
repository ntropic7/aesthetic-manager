// Local Postgres for SQL tests: PGlite (Postgres compiled to WASM, no server, no root).
// A small shim stands in for the parts of Supabase the migrations rely on:
// the anon/authenticated/service_role roles, auth.users, auth.uid(), and storage tables.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
export const readSql = path => readFileSync(new URL(path, root), 'utf8');

// Prod has 001–005 and 007. 006 is deliberately never applied (see its header).
export const APPLIED_MIGRATIONS = [
  'supabase/migrations/001_ongeol_initial.sql',
  'supabase/migrations/002_accounts_staff_phone_ready.sql',
  'supabase/migrations/003_positions_email_only.sql',
  'supabase/migrations/004_shop_join_approval_and_staff_integrity.sql',
  'supabase/migrations/005_privacy_foundation.sql',
  'supabase/migrations/007_keepalive_ping.sql',
];

const SUPABASE_SHIM = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.role() returns text language sql stable as $$
  select auth.jwt() ->> 'role'
$$;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], owner uuid,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now()
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
`;

export async function createDb({ migrations = APPLIED_MIGRATIONS } = {}) {
  const db = await PGlite.create();
  await db.exec(SUPABASE_SHIM);
  for (const path of migrations) {
    try { await db.exec(readSql(path)); }
    catch (e) { throw new Error(`${path}: ${e.message}`); }
  }
  return db;
}

export async function createUser(db, email) {
  const { rows } = await db.query('insert into auth.users(email) values ($1) returning id', [email]);
  return rows[0].id;
}

// Run fn inside a transaction as a signed-in user (or anon when userId is null),
// the way PostgREST does: SET LOCAL ROLE plus request.jwt.claims.
export async function asUser(db, userId, fn) {
  return db.transaction(async tx => {
    const role = userId ? 'authenticated' : 'anon';
    const claims = JSON.stringify(userId ? { sub: userId, role } : { role });
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}
