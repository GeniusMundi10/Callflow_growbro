-- Calls, recordings, analyses, tags, phone lines. Column names are the ones the screens and the server code already use.
begin;

-- The customer's side of a call. Same rules as customerNumber() / fetchLeadCalls() in src/lib/leads.ts.
create function public.cdr_customer(p_direction text, p_caller text, p_destination text) returns text
language sql immutable as $$
  select public.phone_key(case when p_direction = 'outbound' then coalesce(p_destination, p_caller) else p_caller end)
$$;
-- Phone-synced outgoing calls store the agent's own mobile as the caller and the customer as the called number.
create function public.recording_customer(p_caller text, p_called text, p_agent_number text) returns text
language sql immutable as $$
  select case when public.phone_key(p_agent_number) <> '' and public.phone_key(p_caller) = public.phone_key(p_agent_number)
    then public.phone_key(p_called) else public.phone_key(p_caller) end
$$;

create table public.telephony_cdr_records (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  record_key text not null,
  call_identity_id uuid,
  identity_source text,
  call_state text,
  failure_code text,
  failure_message text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  billable_seconds integer,
  disposition text,
  caller_name text,
  caller_number text,
  called_number text,
  context text,
  channel text,
  destination_channel text,
  last_app text,
  last_data text,
  unique_id text,
  linked_id text,
  sequence_number text,
  account_code text,
  direction text,
  did_e164 text,
  outbound_did text,
  source_name text,
  agent_id uuid,
  agent_name text,
  agent_number text,
  extension text,
  destination text,
  recording_file text,
  raw_fields jsonb,
  customer_key text generated always as (public.cdr_customer(direction, caller_number, destination)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, record_key),
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete set null (agent_id)
);
create index telephony_cdr_started on public.telephony_cdr_records (company_id, started_at desc);
create index telephony_cdr_agent on public.telephony_cdr_records (company_id, agent_id, customer_key);
create index telephony_cdr_customer on public.telephony_cdr_records (company_id, customer_key);
create index telephony_cdr_linked on public.telephony_cdr_records (company_id, linked_id);
create index telephony_cdr_unique on public.telephony_cdr_records (company_id, unique_id);

create table public.call_recordings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  call_identity_id uuid,
  linked_id text,
  unique_id text,
  direction text,
  filename text not null,
  caller_number text,
  caller_name text,
  client_id uuid,  -- linked to telephony_clients in 0003
  client_name text,
  call_status text,
  disposition text,
  called_did text,
  source_name text,
  agent_id uuid,
  agent_name text,
  agent_number text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  billable_seconds integer,
  storage_bucket text not null default 'call-recordings',
  storage_path text,
  size_bytes bigint,
  content_type text,
  upload_status text not null default 'pending' check (upload_status in ('pending', 'uploading', 'uploaded', 'failed')),
  upload_error text,
  failure_code text,
  failure_message text,
  uploaded_at timestamptz,
  customer_key text generated always as (public.recording_customer(caller_number, called_did, agent_number)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, filename),
  -- A file always lies in its own company's folder; the storage rule in 0005 relies on the same folder.
  constraint call_recordings_own_folder check (storage_path like company_id::text || '/%'),
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete set null (agent_id)
);
create index call_recordings_started on public.call_recordings (company_id, started_at desc);
create index call_recordings_created on public.call_recordings (company_id, created_at desc);
create index call_recordings_agent on public.call_recordings (company_id, agent_id, customer_key);
create index call_recordings_customer on public.call_recordings (company_id, customer_key);
create index call_recordings_linked on public.call_recordings (company_id, linked_id);
create index call_recordings_unique on public.call_recordings (company_id, unique_id);
create index call_recordings_path on public.call_recordings (company_id, storage_path);

create table public.telephony_call_analyses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  recording_id uuid not null,
  call_identity_id uuid,
  transcript text,
  transcript_language text,
  transcript_status text not null default 'pending' check (transcript_status in ('pending', 'processing', 'completed', 'failed')),
  analysis_status text not null default 'pending' check (analysis_status in ('pending', 'processing', 'completed', 'failed')),
  analysis_error text,
  customer_name text,
  company_name text,
  phone_number text,
  product_requirement text,
  budget_range text,
  timeline_for_purchase text,
  decision_maker_status text,
  key_objections text,
  next_follow_up_date text,
  next_action_required text,
  summary text,
  sentiment text check (sentiment in ('positive', 'neutral', 'negative')),
  lead_score integer check (lead_score between 0 and 100),
  estimated_revenue numeric,
  revenue_category text check (revenue_category in ('high_potential', 'needs_followup', 'low_potential', 'no_conversation')),
  buying_signals jsonb,
  pain_points jsonb,
  competitor_mentions jsonb,
  compliance_or_risk_flags jsonb,
  call_quality_score integer check (call_quality_score between 0 and 100),
  buying_urgency text,
  potential_revenue_band text,
  lead_temperature text,
  lead_score_reason text,
  metric_evaluations jsonb,
  efficacy_composite_score numeric,
  mandatory_subscore numeric,
  optional_subscore numeric,
  penalty_applied numeric,
  passed_gate boolean,
  mandatory_all_hit boolean,
  optional_hit_rate numeric,
  negative_flag_count integer,
  gate_reasoning text,
  efficacy_status text,
  coaching_summary text,
  improvement_areas jsonb,
  recommended_actionables jsonb,
  spoken_agent_name text,
  analyzed_by text,
  analyzed_at timestamptz,
  processing_attempts integer not null default 0,
  consecutive_failures integer not null default 0,
  next_attempt_at timestamptz,
  locked_at timestamptz,
  transcription_checkpoint jsonb,
  transcription_round integer not null default 1,  -- goes up when somebody asks for a new transcription: each round is counted
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, recording_id),
  foreign key (company_id, recording_id) references public.call_recordings (company_id, id) on delete cascade
);
create index telephony_call_analyses_created on public.telephony_call_analyses (company_id, created_at desc);
create index telephony_call_analyses_waiting on public.telephony_call_analyses (company_id, analysis_status, created_at)
  where analysis_status <> 'completed';
create index telephony_call_analyses_unscored on public.telephony_call_analyses (company_id, updated_at)
  where analysis_status = 'completed' and metric_evaluations is null;

create table public.telephony_call_minutes (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  recording_id uuid not null,
  summary text,
  meeting_title text,
  attendees jsonb not null default '[]',
  topics jsonb not null default '[]',
  decisions jsonb not null default '[]',
  action_items jsonb not null default '[]',
  next_follow_up_date date,
  next_steps text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, recording_id),
  foreign key (company_id, recording_id) references public.call_recordings (company_id, id) on delete cascade
);

create table public.call_tag_defs (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  dimension text not null check (dimension in ('call_type', 'service_line', 'objection', 'next_step', 'lead_action')),
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  description text not null default '',
  sort integer not null default 0,
  active boolean not null default true,
  primary key (company_id, dimension, key)
);

create table public.call_tags (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  recording_id uuid not null,
  dimension text not null,
  tag_key text not null,
  source text not null check (source in ('ai', 'manual')),
  confidence real check (confidence between 0 and 1),
  note text,
  set_by text,
  set_at timestamptz not null default now(),
  primary key (company_id, recording_id, dimension, tag_key, source),
  foreign key (company_id, recording_id) references public.call_recordings (company_id, id) on delete cascade,
  foreign key (company_id, dimension, tag_key) references public.call_tag_defs (company_id, dimension, key)
);
create index call_tags_by_tag on public.call_tags (company_id, dimension, tag_key);

-- A person's edit of a dimension replaces the AI's tags for it. security_invoker: the reader's own rules apply.
create view public.call_tags_effective with (security_invoker = true) as
select t.* from public.call_tags t
where t.source = 'manual' or not exists (
  select 1 from public.call_tags m
  where m.company_id = t.company_id and m.recording_id = t.recording_id and m.dimension = t.dimension and m.source = 'manual');

-- What a person decided about a client; the rest of the client's state is derived from the call tags (src/lib/clientState.ts).
create table public.client_tag_overrides (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  lead_key text not null check (lead_key ~ '^[0-9]{10}$'),
  dimension text not null,
  tag_key text not null check (tag_key ~ '^[a-z0-9_]+$'),
  action text not null,
  set_by text,
  set_at timestamptz not null default now(),
  primary key (company_id, lead_key, dimension, tag_key),
  check ((dimension, action) in (('stage', 'set'), ('objection', 'resolve'), ('service_line', 'remove')))
);

-- One small row per call, written only when something visible changed. Screens listen to this, not to the call table.
create table public.call_change_feed (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  record_key text not null,
  call_identity_id text,
  unique_id text,
  linked_id text,
  changed_at timestamptz not null default now(),
  primary key (company_id, record_key),
  foreign key (company_id, record_key) references public.telephony_cdr_records (company_id, record_key) on delete cascade
);

create function public.note_cdr_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.call_change_feed (company_id, record_key, call_identity_id, unique_id, linked_id)
  values (new.company_id, new.record_key, new.call_identity_id::text, new.unique_id, new.linked_id)
  on conflict (company_id, record_key) do update
    set call_identity_id = excluded.call_identity_id, unique_id = excluded.unique_id, linked_id = excluded.linked_id, changed_at = now();
  return null;
exception when others then
  return null;  -- best effort: it must never block saving a call
end $$;
create trigger zz_note_cdr_insert after insert on public.telephony_cdr_records for each row execute function public.note_cdr_change();
create trigger zz_note_cdr_update after update on public.telephony_cdr_records for each row
  when ((old.call_identity_id, old.disposition, old.started_at, old.answered_at, old.ended_at, old.duration_seconds, old.billable_seconds,
         old.caller_name, old.caller_number, old.called_number, old.destination, old.destination_channel, old.direction, old.did_e164,
         old.source_name, old.agent_id, old.agent_name, old.agent_number, old.recording_file)
        is distinct from
        (new.call_identity_id, new.disposition, new.started_at, new.answered_at, new.ended_at, new.duration_seconds, new.billable_seconds,
         new.caller_name, new.caller_number, new.called_number, new.destination, new.destination_channel, new.direction, new.did_e164,
         new.source_name, new.agent_id, new.agent_name, new.agent_number, new.recording_file))
  execute function public.note_cdr_change();

create table public.telephony_routes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  did_e164 text not null,
  source_name text not null default '',
  website_number text check (website_number ~ '^\+91[1-9][0-9]{9}$'),
  agent_id uuid,
  agent_name text not null default '',  -- empty: a number nobody answers yet
  agent_mobile text not null default '',
  route_type text not null default 'inbound',
  delivery_mode text not null default 'mobile' check (delivery_mode in ('mobile', 'web')),
  web_username text,
  record_call boolean not null default true,
  enabled boolean not null default true,
  server_sync_status text not null default 'synced',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, did_e164),
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete set null (agent_id)
);

create table public.telephony_route_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  route_id uuid not null,
  did_e164 text not null,
  source_name text not null default '',
  agent_id uuid,
  agent_name text not null default '',
  agent_mobile text not null default '',
  delivery_mode text not null default 'mobile',
  web_username text,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  foreign key (company_id, route_id) references public.telephony_routes (company_id, id) on delete cascade,
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete set null (agent_id)
);
create index telephony_route_history_route on public.telephony_route_history (company_id, route_id, effective_from);

-- Who held a line when: written here, whoever changes the line.
create function public.note_route_history() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (old.agent_id, old.agent_mobile, old.delivery_mode, old.web_username)
    is not distinct from (new.agent_id, new.agent_mobile, new.delivery_mode, new.web_username) then return null; end if;
  update public.telephony_route_history set effective_to = now()
    where company_id = new.company_id and route_id = new.id and effective_to is null;
  if new.agent_id is not null then
    insert into public.telephony_route_history (company_id, route_id, did_e164, source_name, agent_id, agent_name, agent_mobile, delivery_mode, web_username)
    values (new.company_id, new.id, new.did_e164, new.source_name, new.agent_id, new.agent_name, new.agent_mobile, new.delivery_mode, new.web_username);
  end if;
  return null;
end $$;
create trigger note_route_history after insert or update on public.telephony_routes for each row execute function public.note_route_history();

create table public.telephony_route_priority_targets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  route_id uuid not null,
  priority smallint not null check (priority between 1 and 10),
  agent_id uuid not null,
  agent_name text not null,
  agent_mobile text not null,
  ring_seconds integer not null default 15 check (ring_seconds between 5 and 120),
  delivery_mode text not null default 'mobile' check (delivery_mode in ('mobile', 'web')),
  web_username text,
  enabled boolean not null default true,
  unique (company_id, route_id, priority),
  unique (company_id, route_id, agent_id),
  foreign key (company_id, route_id) references public.telephony_routes (company_id, id) on delete cascade,
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete cascade
);

create table public.routing_change_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  route_id uuid not null,
  did_e164 text not null,
  previous_agent_id uuid,
  previous_agent_name text,
  previous_agent_mobile text,
  previous_delivery_mode text,
  previous_web_username text,
  requested_agent_id uuid,
  requested_agent_name text,
  requested_agent_mobile text,
  requested_delivery_mode text not null default 'mobile' check (requested_delivery_mode in ('mobile', 'web')),
  requested_web_username text,
  requested_source_name text,
  requested_priority_targets jsonb,
  status text not null default 'applied' check (status in ('pending', 'applying', 'applied', 'failed', 'rolled_back')),
  requested_by text,
  error_message text,
  transaction_id text,
  requested_at timestamptz not null default now(),
  applied_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (company_id, route_id) references public.telephony_routes (company_id, id) on delete cascade,
  foreign key (company_id, previous_agent_id) references public.sales_agents (company_id, id) on delete set null (previous_agent_id),
  foreign key (company_id, requested_agent_id) references public.sales_agents (company_id, id) on delete set null (requested_agent_id)
);
create index routing_change_requests_newest on public.routing_change_requests (company_id, requested_at desc);

create table public.agent_call_preferences (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  agent_name text not null,  -- the screens save by name; agent_id decides who may
  agent_id uuid not null,
  web_only boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (company_id, agent_name),
  foreign key (company_id, agent_name) references public.sales_agents (company_id, full_name) on update cascade on delete cascade,
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete cascade
);

create table public.lead_assignment_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  phone_number text not null,
  phone_key text generated always as (public.phone_key(phone_number)) stored,
  from_agent_id uuid,
  to_agent_id uuid,
  assigned_by text not null default 'admin_app',
  created_at timestamptz not null default now(),
  foreign key (company_id, from_agent_id) references public.sales_agents (company_id, id) on delete set null (from_agent_id),
  foreign key (company_id, to_agent_id) references public.sales_agents (company_id, id) on delete set null (to_agent_id)
);
create index lead_assignment_history_phone on public.lead_assignment_history (company_id, phone_key, created_at desc);

-- Access is decided by agent_id. Writers that only know the name get the id filled in; when only one of the two changes,
-- the other follows. A name nobody has gives no id, so only owners and admins see that call.
create function public.fill_agent_id() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.agent_id is not distinct from old.agent_id and new.agent_name is distinct from old.agent_name then
    new.agent_id := null;
  end if;
  if new.agent_id is null then
    new.agent_id := (select a.id from public.sales_agents a where a.company_id = new.company_id and a.full_name = trim(new.agent_name));
  elsif new.agent_name is null
    or (tg_op = 'UPDATE' and new.agent_id is distinct from old.agent_id and new.agent_name is not distinct from old.agent_name) then
    new.agent_name := (select a.full_name from public.sales_agents a where a.company_id = new.company_id and a.id = new.agent_id);
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['telephony_cdr_records', 'call_recordings', 'agent_call_preferences'] loop
    execute format('create trigger a_fill_agent_id before insert or update of agent_id, agent_name on public.%I for each row execute function public.fill_agent_id()', t);
  end loop;
end $$;

create trigger note_own_number after insert or update of did_e164, website_number on public.telephony_routes for each row execute function public.note_own_number();
create trigger touch_updated_at before update on public.telephony_routes for each row execute function public.touch_updated_at();
create trigger touch_updated_at before update on public.agent_call_preferences for each row execute function public.touch_updated_at();

-- What follows from a change to a person: their login goes off and on with them (never the owner's, or an admin could lock
-- the owner out), and a new mobile reaches the lines they answer. Switching a person back on takes a seat, like adding one.
create function public.agent_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_seats integer;
begin
  if new.active is distinct from old.active then
    if new.active and exists (select 1 from public.company_members m where m.company_id = new.company_id and m.agent_id = new.id and m.role <> 'owner' and not m.active) then
      perform 1 from public.companies where id = new.company_id for update;  -- takes turns with add_person()
      select coalesce(max(s.seats), 0) into v_seats from public.subscriptions s where s.company_id = new.company_id and s.status in ('trialing', 'active', 'past_due');
      if (select count(*) from public.company_members m where m.company_id = new.company_id and m.active) >= v_seats then raise exception 'All % seats are taken. Add seats first.', v_seats using hint = 'seats'; end if;
    end if;
    update public.company_members set active = new.active where company_id = new.company_id and agent_id = new.id and role <> 'owner';
  end if;
  if new.mobile is distinct from old.mobile then
    update public.telephony_routes set agent_mobile = new.mobile where company_id = new.company_id and agent_id = new.id;
    update public.telephony_route_priority_targets set agent_mobile = new.mobile where company_id = new.company_id and agent_id = new.id;
  end if;
  return null;
end $$;
create trigger agent_changed after update of active, mobile on public.sales_agents for each row execute function public.agent_changed();

commit;
