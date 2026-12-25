-- Leads (telephony_clients), pipeline, notes, tasks. Shapes: src/contracts/crm.ts.
begin;

create table public.pipeline_stages (
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  sort integer not null default 0,
  kind text not null default 'open' check (kind in ('open', 'paused', 'won', 'lost')),
  primary key (company_id, key)
);

create table public.telephony_clients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  phone_number text not null,
  phone_key text generated always as (public.phone_key(phone_number)) stored,
  display_name text,
  name_source text not null default 'imported' check (name_source in ('manual', 'provider', 'imported')),
  lookup_status text not null default 'not_requested' check (lookup_status in ('not_requested', 'pending', 'found', 'not_found', 'failed')),
  company_name text,
  email text,
  source text,
  stage_key text not null,  -- the first stage when left out
  suggested_stage text,
  stage_changed_at timestamptz not null default now(),
  value_paise bigint check (value_paise >= 0),
  assigned_agent_id uuid,
  next_follow_up_at timestamptz,
  last_call_at timestamptz,
  lost_reason text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telephony_clients_full_number check (length(public.phone_key(phone_number)) = 10),
  unique (company_id, id),
  unique (company_id, phone_key),
  foreign key (company_id, stage_key) references public.pipeline_stages (company_id, key),
  foreign key (company_id, suggested_stage) references public.pipeline_stages (company_id, key) on delete set null (suggested_stage),
  foreign key (company_id, assigned_agent_id) references public.sales_agents (company_id, id) on delete set null (assigned_agent_id)
);
create index telephony_clients_updated on public.telephony_clients (company_id, updated_at desc);
create index telephony_clients_owner on public.telephony_clients (company_id, assigned_agent_id, phone_key);
create index telephony_clients_stage on public.telephony_clients (company_id, stage_key);

alter table public.call_recordings add foreign key (company_id, client_id)
  references public.telephony_clients (company_id, id) on delete set null (client_id);

create table public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  client_id uuid not null,
  kind text not null check (kind in ('note', 'stage', 'owner', 'task')),
  body text not null check (length(trim(body)) between 1 and 5000),
  created_by uuid,
  author text,
  created_at timestamptz not null default now(),
  foreign key (company_id, client_id) references public.telephony_clients (company_id, id) on delete cascade
);
create index lead_activities_client on public.lead_activities (company_id, client_id, created_at desc);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  client_id uuid,
  agent_id uuid not null,
  title text not null check (length(trim(title)) between 1 and 500),
  due_at timestamptz not null,
  done_at timestamptz,
  source text not null default 'manual' check (source in ('manual', 'ai')),
  created_at timestamptz not null default now(),
  foreign key (company_id, client_id) references public.telephony_clients (company_id, id) on delete cascade,
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete cascade
);
create index tasks_agent on public.tasks (company_id, agent_id, due_at);
create index tasks_client on public.tasks (company_id, client_id);

-- Who wrote it is taken from the login, never from the request.
create function public.sign_activity() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.author := (select m.full_name from public.company_members m where m.company_id = new.company_id and m.user_id = auth.uid());
  end if;
  return new;
end $$;
create trigger sign_activity before insert on public.lead_activities for each row execute function public.sign_activity();

create function public.client_before_save() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.stage_key is null then
    new.stage_key := (select s.key from public.pipeline_stages s where s.company_id = new.company_id order by s.sort, s.key limit 1);
  end if;
  if tg_op = 'INSERT' then
    -- A lead an agent types in is theirs. (0005 refuses it if they name somebody else.)
    if public.my_role() = 'agent' then new.assigned_agent_id := coalesce(new.assigned_agent_id, public.my_agent()); end if;
    return new;
  end if;
  if new.assigned_agent_id is distinct from old.assigned_agent_id and public.my_role() = 'agent' then
    raise exception 'Only a manager or an admin can change who owns a lead.' using errcode = '42501';
  end if;
  if new.stage_key is distinct from old.stage_key then new.stage_changed_at := now(); end if;
  new.updated_at := now();
  return new;
end $$;
create trigger client_before_save before insert or update on public.telephony_clients for each row execute function public.client_before_save();

-- One line on the lead's timeline per change of stage or owner, whichever screen or function made it. The owner history the
-- lead page reads is written here too, so no path can forget it.
create function public.client_after_save() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_was text;
  v_is text;
  v_from uuid := case when tg_op = 'UPDATE' then old.assigned_agent_id end;
begin
  -- Deleting a company clears its owners on the way out; there is nothing left to write to.
  if not exists (select 1 from public.companies c where c.id = new.company_id) then return null; end if;
  if tg_op = 'UPDATE' and new.stage_key is distinct from old.stage_key then
    select max(s.label) filter (where s.key = old.stage_key), max(s.label) filter (where s.key = new.stage_key) into v_was, v_is
      from public.pipeline_stages s where s.company_id = new.company_id;
    insert into public.lead_activities (company_id, client_id, kind, body)
      values (new.company_id, new.id, 'stage', format('Stage changed from %s to %s', coalesce(v_was, old.stage_key), v_is));
  end if;
  if new.assigned_agent_id is distinct from v_from then
    select max(a.full_name) filter (where a.id = v_from), max(a.full_name) filter (where a.id = new.assigned_agent_id) into v_was, v_is
      from public.sales_agents a where a.company_id = new.company_id;
    insert into public.lead_activities (company_id, client_id, kind, body)
      values (new.company_id, new.id, 'owner', format('Owner changed from %s to %s', coalesce(v_was, 'nobody'), coalesce(v_is, 'nobody')));
    insert into public.lead_assignment_history (company_id, phone_number, from_agent_id, to_agent_id, assigned_by)
      values (new.company_id, new.phone_number,
        (select a.id from public.sales_agents a where a.company_id = new.company_id and a.id = v_from),  -- empty if that person was deleted
        new.assigned_agent_id, coalesce(nullif(current_setting('callflow.assigned_by', true), ''), 'crm'));
  end if;
  return null;
end $$;
create trigger client_after_save after insert or update on public.telephony_clients for each row execute function public.client_after_save();

-- Every call keeps its customer's row up to date. It writes only when something changes, and a failure never blocks the call.
create function public.client_from_call() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(new);
  v_number text;
  v_name text := nullif(trim(new.caller_name), '');
begin
  if length(new.customer_key) <> 10
    or exists (select 1 from public.own_numbers o where o.company_id = new.company_id and o.phone_key = new.customer_key) then return null; end if;
  select n into v_number from unnest(array[v_row->>'caller_number', v_row->>'destination', v_row->>'called_did']) n
    where n like '+%' and public.phone_key(n) = new.customer_key limit 1;
  -- The "name" on a call is sometimes just the number, or our own agent.
  if v_name !~ '[[:alpha:]]' or exists (select 1 from public.sales_agents a where a.company_id = new.company_id and a.full_name = v_name) then
    v_name := null;
  end if;
  insert into public.telephony_clients as c (company_id, phone_number, display_name, source, last_call_at)
  values (new.company_id, coalesce(v_number, '+91' || new.customer_key), v_name, new.source_name, coalesce(new.started_at, new.created_at))
  on conflict (company_id, phone_key) do update
    set last_call_at = greatest(c.last_call_at, excluded.last_call_at), display_name = coalesce(c.display_name, excluded.display_name)
    where c.last_call_at is null or c.last_call_at < excluded.last_call_at or (c.display_name is null and excluded.display_name is not null);
  return null;
exception when others then
  raise warning 'client_from_call: %', sqlerrm;
  return null;
end $$;
-- Only when something the lead is made of changes; renaming a person rewrites thousands of calls.
create trigger z_client_from_call after insert or update of direction, caller_number, destination, caller_name, started_at, source_name on public.telephony_cdr_records for each row execute function public.client_from_call();
create trigger z_client_from_call after insert or update of caller_number, called_did, agent_number, caller_name, started_at, source_name on public.call_recordings for each row execute function public.client_from_call();

commit;
