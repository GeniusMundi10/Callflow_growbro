-- CallFlow ⇄ Zoho CRM integration
--
-- Purely additive. Every object is prefixed `callflow_zoho_` and nothing here
-- alters SmartDial, Zoho PhoneBridge, the existing telephony tables, or the
-- DocFlow read-only `zoho-sync` function. The triggers on the telephony tables
-- only enqueue work and swallow their own errors, so a problem in this
-- integration can never block a CDR/recording/analysis write.
--
-- Flow: Asterisk CDR/recording/analysis rows -> triggers enqueue a row in
-- callflow_zoho_calls -> Vercel cron /api/zoho/sync-pending builds the call
-- and creates/updates a Zoho CRM Calls record.

-- ---------------------------------------------------------------- settings
create table if not exists public.callflow_zoho_settings (
  id boolean primary key default true check (id),
  sync_enabled boolean not null default true,
  sync_missed_calls boolean not null default true,
  create_lead_on_no_match boolean not null default false,
  lookup_modules text[] not null default array['Contacts', 'Leads', 'Accounts'],
  debounce_seconds integer not null default 90 check (debounce_seconds between 15 and 3600),
  -- Calls that started before this moment are never pushed (no historic flood).
  sync_since timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.callflow_zoho_settings is 'Single-row switches for the CallFlow -> Zoho CRM call sync. Independent of SmartDial.';
insert into public.callflow_zoho_settings (id) values (true) on conflict (id) do nothing;

-- --------------------------------------------------------- Zoho users cache
create table if not exists public.callflow_zoho_users (
  zoho_user_id text primary key,
  full_name text not null,
  email text,
  status text,
  refreshed_at timestamptz not null default now()
);
comment on table public.callflow_zoho_users is 'Zoho CRM users, refreshed by /api/zoho/sync-pending. Used to pick call owners.';

-- ------------------------------------------------ CallFlow agent -> Zoho user
create table if not exists public.callflow_zoho_user_map (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid references public.sales_agents(id) on delete set null,
  agent_name text not null unique,
  zoho_user_id text,
  zoho_user_name text,
  match_source text not null default 'manual' check (match_source in ('manual', 'auto_name', 'auto_email')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.callflow_zoho_user_map is 'Maps a CallFlow sales agent to the Zoho CRM user who should own their call records.';

-- ------------------------------------------------------ call log / history
create table if not exists public.callflow_zoho_calls (
  id uuid primary key default gen_random_uuid(),
  call_key text not null unique,                 -- Asterisk linked_id (falls back to unique_id)
  direction text check (direction in ('inbound', 'outbound', 'unknown')),
  call_status text,                              -- answered | missed | no_answer | busy | failed | congestion
  disposition text,
  customer_number text,                          -- E.164, the external party
  caller_number text,                            -- who placed the call
  receiver_number text,                          -- who received it
  did_number text,                               -- CallFlow DID used
  source_name text,
  agent_name text,
  agent_number text,
  extension text,
  zoho_owner_id text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  billable_seconds integer,
  recording_id uuid references public.call_recordings(id) on delete set null,
  recording_storage_path text,
  recording_url text,                            -- signed CallFlow link written to Zoho
  call_notes text,                               -- agent notes typed in CallFlow
  ai_summary text,                               -- from telephony_call_analyses
  zoho_module text check (zoho_module in ('Leads', 'Contacts', 'Accounts', 'Deals')),
  zoho_record_id text,
  zoho_record_name text,
  match_source text check (match_source in ('dial_intent', 'phone_search', 'manual', 'created_lead', 'none')),
  zoho_call_id text unique,
  sync_status text not null default 'pending'
    check (sync_status in ('pending', 'synced', 'no_match', 'skipped', 'failed', 'disabled')),
  sync_attempts integer not null default 0,
  last_error text,
  needs_sync boolean not null default true,
  due_at timestamptz not null default now(),
  locked_at timestamptz,
  last_synced_at timestamptz,
  synced_fingerprint text,
  smartdial_matches jsonb,                       -- SmartDial calls in Zoho for the same number (comparison)
  smartdial_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.callflow_zoho_calls is 'One row per CallFlow call: normalised call log plus its Zoho CRM sync state and a SmartDial comparison snapshot.';
create index if not exists callflow_zoho_calls_due_idx on public.callflow_zoho_calls (due_at) where needs_sync;
create index if not exists callflow_zoho_calls_started_idx on public.callflow_zoho_calls (started_at desc nulls last);
create index if not exists callflow_zoho_calls_customer_idx on public.callflow_zoho_calls (customer_number);
create index if not exists callflow_zoho_calls_recording_idx on public.callflow_zoho_calls (recording_id);

-- -------------------------------------------------------------- audit log
create table if not exists public.callflow_zoho_sync_log (
  id bigint generated always as identity primary key,
  call_key text,
  action text not null,                          -- lookup | create_call | update_call | create_lead | compare | error
  ok boolean not null,
  http_status integer,
  zoho_call_id text,
  message text,
  created_at timestamptz not null default now()
);
create index if not exists callflow_zoho_sync_log_call_idx on public.callflow_zoho_sync_log (call_key, created_at desc);

-- --------------------------------------------- click-to-call from Zoho CRM
create table if not exists public.callflow_zoho_dial_intents (
  id uuid primary key default gen_random_uuid(),
  agent_name text not null,
  phone_e164 text not null,
  zoho_module text not null check (zoho_module in ('Leads', 'Contacts', 'Accounts', 'Deals')),
  zoho_record_id text not null check (zoho_record_id ~ '^[0-9]{5,25}$'),
  zoho_record_name text,
  created_at timestamptz not null default now(),
  consumed_call_key text,
  consumed_at timestamptz
);
create index if not exists callflow_zoho_dial_intents_lookup_idx on public.callflow_zoho_dial_intents (phone_e164, created_at desc);

-- ------------------------------------------------ OAuth token cache (private)
create table if not exists public.callflow_zoho_oauth_cache (
  id boolean primary key default true check (id),
  access_token text,
  api_domain text,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------ updated_at
create or replace function public.callflow_zoho_touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists callflow_zoho_calls_touch on public.callflow_zoho_calls;
create trigger callflow_zoho_calls_touch before update on public.callflow_zoho_calls
  for each row execute function public.callflow_zoho_touch_updated_at();
drop trigger if exists callflow_zoho_user_map_touch on public.callflow_zoho_user_map;
create trigger callflow_zoho_user_map_touch before update on public.callflow_zoho_user_map
  for each row execute function public.callflow_zoho_touch_updated_at();

-- ------------------------------------------------------------ enqueueing
create or replace function public.callflow_zoho_enqueue(p_call_key text, p_started_at timestamptz, p_delay_seconds integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.callflow_zoho_settings%rowtype;
  delay integer;
begin
  if p_call_key is null or length(p_call_key) = 0 then return; end if;
  select * into s from public.callflow_zoho_settings where id;
  if not found or not s.sync_enabled then return; end if;
  if p_started_at is not null and p_started_at < s.sync_since then return; end if;
  delay := coalesce(p_delay_seconds, s.debounce_seconds);
  insert into public.callflow_zoho_calls (call_key, started_at, needs_sync, due_at)
  values (p_call_key, p_started_at, true, now() + make_interval(secs => delay))
  on conflict (call_key) do update
    set needs_sync = true,
        due_at = greatest(public.callflow_zoho_calls.due_at, now() + make_interval(secs => delay)),
        sync_status = case when public.callflow_zoho_calls.sync_status in ('failed', 'disabled') then 'pending' else public.callflow_zoho_calls.sync_status end,
        sync_attempts = case when public.callflow_zoho_calls.sync_status = 'failed' then 0 else public.callflow_zoho_calls.sync_attempts end;
end $$;

create or replace function public.callflow_zoho_on_cdr()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.callflow_zoho_enqueue(coalesce(new.linked_id, new.unique_id), coalesce(new.started_at, new.created_at), null);
  exception when others then
    raise warning 'callflow_zoho_on_cdr skipped: %', sqlerrm;
  end;
  return new;
end $$;

create or replace function public.callflow_zoho_on_recording()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.upload_status = 'uploaded' and new.linked_id is not null then
      perform public.callflow_zoho_enqueue(new.linked_id, coalesce(new.started_at, new.created_at), 30);
    end if;
  exception when others then
    raise warning 'callflow_zoho_on_recording skipped: %', sqlerrm;
  end;
  return new;
end $$;

create or replace function public.callflow_zoho_on_analysis()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rec record;
begin
  begin
    if new.analysis_status = 'completed' then
      select linked_id into rec from public.call_recordings where id = new.recording_id;
      if found and rec.linked_id is not null then
        update public.callflow_zoho_calls set needs_sync = true, due_at = now() where call_key = rec.linked_id;
      end if;
    end if;
  exception when others then
    raise warning 'callflow_zoho_on_analysis skipped: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists callflow_zoho_cdr_enqueue on public.telephony_cdr_records;
create trigger callflow_zoho_cdr_enqueue after insert or update on public.telephony_cdr_records
  for each row execute function public.callflow_zoho_on_cdr();
drop trigger if exists callflow_zoho_recording_enqueue on public.call_recordings;
create trigger callflow_zoho_recording_enqueue after insert or update of upload_status on public.call_recordings
  for each row execute function public.callflow_zoho_on_recording();
drop trigger if exists callflow_zoho_analysis_enqueue on public.telephony_call_analyses;
create trigger callflow_zoho_analysis_enqueue after insert or update of analysis_status on public.telephony_call_analyses
  for each row execute function public.callflow_zoho_on_analysis();

-- ------------------------------------------------------ worker claim (server)
create or replace function public.callflow_zoho_claim_due(p_limit integer default 10)
returns setof public.callflow_zoho_calls language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.callflow_zoho_calls c
     set locked_at = now()
   where c.id in (
     select id from public.callflow_zoho_calls
      where needs_sync and due_at <= now()
        and (locked_at is null or locked_at < now() - interval '5 minutes')
      order by due_at
      limit greatest(1, least(p_limit, 50))
      for update skip locked)
  returning c.*;
end $$;
revoke all on function public.callflow_zoho_claim_due(integer) from public, anon, authenticated;

-- ----------------------------------------------------- browser-facing RPCs
create or replace function public.callflow_zoho_normalize_phone(p_value text)
returns text language plpgsql immutable set search_path = public as $$
declare d text;
begin
  d := regexp_replace(coalesce(p_value, ''), '\D', '', 'g');
  if d like '00%' then d := substr(d, 3); end if;
  d := ltrim(d, '0');
  if length(d) = 10 then return '+91' || d; end if;
  if length(d) = 12 and d like '91%' then return '+' || d; end if;
  if length(d) between 8 and 15 then return '+' || d; end if;
  return null;
end $$;

create or replace function public.callflow_zoho_register_dial_intent(p_agent_name text, p_phone text, p_module text, p_record_id text, p_record_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_phone text := public.callflow_zoho_normalize_phone(p_phone);
  v_id uuid;
begin
  if p_agent_name is null or length(trim(p_agent_name)) = 0 or length(p_agent_name) > 120 then raise exception 'agent name is required'; end if;
  if v_phone is null then raise exception 'invalid phone number'; end if;
  if p_module not in ('Leads', 'Contacts', 'Accounts', 'Deals') then raise exception 'invalid Zoho module'; end if;
  if p_record_id !~ '^[0-9]{5,25}$' then raise exception 'invalid Zoho record id'; end if;
  insert into public.callflow_zoho_dial_intents (agent_name, phone_e164, zoho_module, zoho_record_id, zoho_record_name)
  values (trim(p_agent_name), v_phone, p_module, p_record_id, left(p_record_name, 255))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.callflow_zoho_request_resync(p_call_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.callflow_zoho_calls
     set needs_sync = true, due_at = now(), sync_attempts = 0,
         sync_status = case when sync_status in ('failed', 'disabled', 'skipped') then 'pending' else sync_status end
   where call_key = p_call_key;
end $$;

create or replace function public.callflow_zoho_set_notes(p_call_key text, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(coalesce(p_notes, '')) > 4000 then raise exception 'notes are limited to 4000 characters'; end if;
  update public.callflow_zoho_calls
     set call_notes = nullif(trim(p_notes), ''), needs_sync = true, due_at = now()
   where call_key = p_call_key;
end $$;

create or replace function public.callflow_zoho_link_record(p_call_key text, p_module text, p_record_id text, p_record_name text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_module not in ('Leads', 'Contacts', 'Accounts', 'Deals') then raise exception 'invalid Zoho module'; end if;
  if p_record_id !~ '^[0-9]{5,25}$' then raise exception 'invalid Zoho record id'; end if;
  update public.callflow_zoho_calls
     set zoho_module = p_module, zoho_record_id = p_record_id, zoho_record_name = left(p_record_name, 255),
         match_source = 'manual', sync_status = 'pending', sync_attempts = 0, needs_sync = true, due_at = now()
   where call_key = p_call_key;
end $$;

create or replace function public.callflow_zoho_upsert_user_map(p_agent_name text, p_zoho_user_id text, p_zoho_user_name text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_zoho_user_id is not null and p_zoho_user_id !~ '^[0-9]{5,25}$' then raise exception 'invalid Zoho user id'; end if;
  insert into public.callflow_zoho_user_map (agent_id, agent_name, zoho_user_id, zoho_user_name, match_source)
  values ((select id from public.sales_agents where full_name = p_agent_name limit 1), p_agent_name, p_zoho_user_id, p_zoho_user_name, 'manual')
  on conflict (agent_name) do update
    set zoho_user_id = excluded.zoho_user_id, zoho_user_name = excluded.zoho_user_name, match_source = 'manual';
end $$;

create or replace function public.callflow_zoho_update_settings(p_sync_enabled boolean, p_sync_missed_calls boolean, p_create_lead_on_no_match boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.callflow_zoho_settings
     set sync_enabled = coalesce(p_sync_enabled, sync_enabled),
         sync_missed_calls = coalesce(p_sync_missed_calls, sync_missed_calls),
         create_lead_on_no_match = coalesce(p_create_lead_on_no_match, create_lead_on_no_match),
         updated_at = now()
   where id;
end $$;

-- Queue calls that happened after p_since (e.g. to push today's test calls).
create or replace function public.callflow_zoho_backfill(p_since timestamptz)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if p_since < now() - interval '30 days' then raise exception 'backfill is limited to the last 30 days'; end if;
  update public.callflow_zoho_settings set sync_since = least(sync_since, p_since), updated_at = now() where id;
  insert into public.callflow_zoho_calls (call_key, started_at, needs_sync, due_at)
  select distinct on (k) k, s, true, now()
    from (select coalesce(linked_id, unique_id) as k, coalesce(started_at, created_at) as s
            from public.telephony_cdr_records where coalesce(started_at, created_at) >= p_since) x
   where k is not null
  on conflict (call_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function
  public.callflow_zoho_register_dial_intent(text, text, text, text, text),
  public.callflow_zoho_request_resync(text),
  public.callflow_zoho_set_notes(text, text),
  public.callflow_zoho_link_record(text, text, text, text),
  public.callflow_zoho_upsert_user_map(text, text, text),
  public.callflow_zoho_update_settings(boolean, boolean, boolean),
  public.callflow_zoho_backfill(timestamptz)
to anon, authenticated;
revoke all on function public.callflow_zoho_enqueue(text, timestamptz, integer) from public, anon, authenticated;

-- -------------------------------------------------------------------- RLS
alter table public.callflow_zoho_settings enable row level security;
alter table public.callflow_zoho_users enable row level security;
alter table public.callflow_zoho_user_map enable row level security;
alter table public.callflow_zoho_calls enable row level security;
alter table public.callflow_zoho_sync_log enable row level security;
alter table public.callflow_zoho_dial_intents enable row level security;
alter table public.callflow_zoho_oauth_cache enable row level security;  -- no policies: service role only

-- The CallFlow web app reads with the publishable key (same model as the
-- existing telephony tables). All writes go through the RPCs above or the
-- server worker (service role).
create policy callflow_zoho_settings_read on public.callflow_zoho_settings for select to anon, authenticated using (true);
create policy callflow_zoho_users_read on public.callflow_zoho_users for select to anon, authenticated using (true);
create policy callflow_zoho_user_map_read on public.callflow_zoho_user_map for select to anon, authenticated using (true);
create policy callflow_zoho_calls_read on public.callflow_zoho_calls for select to anon, authenticated using (true);
create policy callflow_zoho_sync_log_read on public.callflow_zoho_sync_log for select to anon, authenticated using (true);

-- Trigger functions are not meant to be called over the REST API.
revoke all on function public.callflow_zoho_on_cdr() from public, anon, authenticated;
revoke all on function public.callflow_zoho_on_recording() from public, anon, authenticated;
revoke all on function public.callflow_zoho_on_analysis() from public, anon, authenticated;
