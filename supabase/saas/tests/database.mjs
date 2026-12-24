// The multi-company database, built from this repo alone on an in-memory Postgres. Shared by the tests in this folder.
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const root = new URL("../", import.meta.url);
export const FILES = [...readdirSync(new URL("migrations/", root)).filter((f) => f.endsWith(".sql")).sort().map((f) => `migrations/${f}`), "seed.sql"];
export const SOURCES = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(f, root), "utf8").replaceAll("\r\n", "\n")]));

// What a new Supabase project already has.
const PLATFORM = `
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create publication supabase_realtime;
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz);
  create schema storage; grant usage on schema storage to anon, authenticated, service_role;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text);
  alter table storage.objects enable row level security; grant all on storage.objects to anon, authenticated, service_role;`;

/** An empty database with every migration and the starting data. */
export async function database(sources = SOURCES) {
  const db = new PGlite();
  await db.exec(PLATFORM);
  for (const f of FILES) await db.exec(sources[f]).catch((e) => { throw new Error(`${f}: ${e.message} ${e.where ?? ""}`); });
  return db;
}
