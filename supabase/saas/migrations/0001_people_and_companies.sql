-- People and companies. Starts a NEW, empty project; nothing here patches an older database.
--
-- Two rules hold in every file:
--   1. Every company table has company_id, and every link between company tables includes it, so a row can never point
--      at another company's row, whoever writes it.
--   2. Nothing is open until 0005 opens it. The public key ("anon") never gets anything.
begin;
-- The my_*() functions are the default of company_id, so they must exist before the tables they read.
set local check_function_bodies = off;

-- Tables, sequences and functions made from now on are closed until someone opens them. PostgreSQL lets everyone run a new
-- function by default, and that can only be taken back without "in schema".
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant all on functions to service_role;

-- 1. Who is asking. SECURITY DEFINER, because they read tables the caller may not; they only ever answer about the
--    caller, and only from auth.uid(). Looked up on every request, so a changed role or a switched-off login works at once.
--    membership_of() holds the rule. It is closed to the app; the server asks it about a login it has checked (member.ts).
create function public.membership_of(p_user uuid)
returns table (company_id uuid, role text, agent_id uuid, team text, full_name text, can_write boolean, status text)
language sql stable security definer set search_path = '' as $$
  -- Whoever takes calls has their team on their agent row, where the People page changes it.
  select m.company_id, m.role, m.agent_id, coalesce(a.team, m.team),
    m.full_name, c.status not in ('suspended', 'cancelled'), c.status
  from public.company_members m
  join auth.users u on u.id = m.user_id
  join public.companies c on c.id = m.company_id
  left join public.sales_agents a on a.company_id = m.company_id and a.id = m.agent_id
  where m.user_id = p_user
    and m.active and u.email_confirmed_at is not null
    and (m.role <> 'agent' or a.active)
    -- After cancelling, the owner and admins can still take their data out.
    and (c.status <> 'cancelled' or m.role in ('owner', 'admin'))
    -- Our own staff work through the server, never on the tables.
    and not exists (select 1 from public.platform_admins p where p.user_id = m.user_id and p.active)
$$;

create function public.my_membership()
returns table (company_id uuid, role text, agent_id uuid, team text, full_name text, can_write boolean, status text)
language sql stable security definer set search_path = '' as $$ select * from public.membership_of(auth.uid()) $$;

create function public.my_company() returns uuid
language sql stable security definer set search_path = '' as $$ select company_id from public.my_membership() $$;

-- The same, but empty while the company is suspended or cancelled. Every write rule uses this one.
create function public.my_open_company() returns uuid
language sql stable security definer set search_path = '' as $$ select company_id from public.my_membership() where can_write $$;

create function public.my_role() returns text
language sql stable security definer set search_path = '' as $$ select role from public.my_membership() $$;

create function public.my_agent() returns uuid
language sql stable security definer set search_path = '' as $$ select agent_id from public.my_membership() $$;

create function public.my_team() returns text
language sql stable security definer set search_path = '' as $$ select team from public.my_membership() $$;

-- Whose work the caller follows: an agent their own, a manager their team's. Owners and admins don't need the list.
create function public.my_agents() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.my_membership() m join public.sales_agents a on a.company_id = m.company_id
  where a.id = m.agent_id or (m.role = 'manager' and a.team = m.team)
$$;

-- A customer is the last 10 digits of a number: the same key as leadKey() in src/lib/leads.ts.
create function public.phone_key(p text) returns text
language sql immutable as $$ select right(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), 10) $$;

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- 2. Tables.
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  status text not null default 'trial' check (status in ('trial', 'active', 'past_due', 'suspended', 'cancelled')),
  industry text,
  timezone text not null default 'Asia/Kolkata',
  gstin text,
  billing_address jsonb,
  access_until timestamptz,
  upload_all_calls boolean not null default false,
  request_key text not null unique default gen_random_uuid()::text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.teams (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]+$'),
  name text not null,
  minutes_mode boolean not null default false,  -- true: calls become meeting minutes instead of a sales score
  primary key (company_id, key)
);

create table public.sales_agents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  full_name text not null check (full_name = trim(full_name) and full_name <> ''),
  mobile text not null,
  mobile_key text generated always as (public.phone_key(mobile)) stored,
  email text,
  active boolean not null default true,
  team text not null default 'sales',
  sync_all_calls boolean not null default false,
  lead_source text,
  account_code text,
  device_token_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, full_name),
  unique (company_id, mobile),
  foreign key (company_id, team) references public.teams (company_id, key)
);
create unique index sales_agents_email_key on public.sales_agents (company_id, lower(email));

create table public.company_members (
  user_id uuid primary key references auth.users on delete cascade,  -- one login, one company
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  role text not null check (role in ('owner', 'admin', 'manager', 'agent')),
  agent_id uuid,
  team text,
  full_name text not null,
  email text not null,
  mobile text,  -- an agent's is on sales_agents
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (role <> 'agent' or agent_id is not null),
  unique (company_id, agent_id),
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id),
  foreign key (company_id, team) references public.teams (company_id, key)
);

-- The company's own numbers: every line, and every mobile a person of theirs has ever had. Talking to one of them is never
-- talking to a customer, so it must not open the call to colleagues or make a lead. Kept when a number changes or a person
-- leaves, or old calls would open that day.
-- ponytail: a customer's number typed here by mistake stays hidden from agents until the server deletes the row; add a button if it happens.
create table public.own_numbers (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  phone_key text not null check (length(phone_key) = 10),
  primary key (company_id, phone_key)
);
create function public.note_own_number() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_row jsonb := to_jsonb(new);
begin
  insert into public.own_numbers (company_id, phone_key)
    select distinct new.company_id, public.phone_key(n) from unnest(array[v_row->>'mobile', v_row->>'did_e164', v_row->>'website_number']) n
    where length(public.phone_key(n)) = 10
  on conflict do nothing;
  return null;
end $$;
create trigger note_own_number after insert or update of mobile on public.sales_agents for each row execute function public.note_own_number();
create trigger note_own_number after insert or update of mobile on public.company_members for each row execute function public.note_own_number();

create table public.platform_admins (
  user_id uuid primary key references auth.users on delete cascade,
  full_name text not null,
  active boolean not null default true
);

create table public.company_modules (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  module text not null check (module in ('ai_insights', 'minutes', 'crm', 'browser_calling')),
  enabled boolean not null default false,
  source text not null default 'plan' check (source in ('plan', 'override')),
  primary key (company_id, module)
);

create table public.provisioning_steps (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  key text not null check (key in ('company', 'owner', 'defaults', 'team', 'phone')),
  state text not null default 'pending' check (state in ('pending', 'running', 'done', 'failed', 'waiting', 'skipped')),
  detail text,
  error text,
  updated_at timestamptz not null default now(),
  primary key (company_id, key)
);

create table public.support_grants (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  requested_by uuid not null,
  reason text not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'denied', 'revoked')),
  approved_by uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index support_grants_company on public.support_grants (company_id, created_at desc);

create table public.audit_log (
  id bigint generated always as identity primary key,
  company_id uuid references public.companies on delete set null,  -- the log outlives the company
  actor_user_id uuid,
  actor_kind text not null check (actor_kind in ('staff', 'member', 'system')),
  action text not null,
  target text,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_log_company on public.audit_log (company_id, at desc);

create function public.audit_log_is_append_only() returns trigger language plpgsql set search_path = '' as $$
begin
  -- The one change allowed is the database's own: a deleted company leaves its log entries without a company.
  if tg_op = 'UPDATE' and new.company_id is null and to_jsonb(new) - 'company_id' = to_jsonb(old) - 'company_id' then return new; end if;
  raise exception 'The audit log can only be added to.' using errcode = '42501';
end $$;
create trigger audit_log_append_only before update or delete on public.audit_log for each row execute function public.audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on public.audit_log for each statement execute function public.audit_log_is_append_only();
revoke update, delete, truncate on public.audit_log from service_role;

create table public.company_secrets (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  name text not null,
  ciphertext text not null,
  updated_at timestamptz not null default now(),
  primary key (company_id, name)
);

do $$
declare t text;
begin
  foreach t in array array['companies', 'sales_agents', 'provisioning_steps', 'company_secrets'] loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

commit;
