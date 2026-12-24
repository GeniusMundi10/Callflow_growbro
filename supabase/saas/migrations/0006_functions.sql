-- What the app and the servers call. Functions made after 0001 are closed; the last lines open the few the app uses.
-- Those run with the owner's rights, so each one works out the company and the role from the login itself.
begin;

-- ---- For the app ---------------------------------------------------------------------------------------------------

-- Exactly Workspace in src/contracts/core.ts. null = no access.
create function public.my_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('platform', true, 'company', null, 'role', null, 'agent_id', null, 'full_name', p.full_name, 'team', null, 'modules', '[]'::jsonb)
  from public.platform_admins p join auth.users u on u.id = p.user_id
  where p.user_id = auth.uid() and p.active and u.email_confirmed_at is not null
  union all
  select jsonb_build_object(
    'platform', false,
    'company', jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status, 'access_until', c.access_until, 'upload_all_calls', c.upload_all_calls, 'timezone', c.timezone),
    'role', m.role, 'agent_id', m.agent_id, 'full_name', m.full_name, 'team', m.team,
    'modules', (select coalesce(jsonb_agg(x.module order by x.module), '[]') from public.company_modules x where x.company_id = c.id and x.enabled))
  from public.my_membership() m join public.companies c on c.id = m.company_id
$$;

-- Lead owners: everything for owners and admins; for the others also the owner of a customer they spoke to when that is
-- somebody else, because the list must not show that lead as free.
create function public.lead_assignments() returns table (phone_number text, assigned_agent_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.phone_number, c.assigned_agent_id from public.telephony_clients c
  where c.company_id = (select public.my_company()) and c.assigned_agent_id is not null
    and ((select public.my_role()) in ('owner', 'admin') or c.assigned_agent_id in (select public.my_agents())
      or c.phone_key in (select public.my_called_keys()))
$$;

create function public.reassign_lead(p_phone text, p_agent_id uuid, p_by text default 'admin_app') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := public.my_open_company();
  v_manager boolean := public.my_role() = 'manager';
  v_from uuid;
begin
  if v_company is null or public.my_role() not in ('owner', 'admin', 'manager') then
    raise exception 'You are not allowed to do this.' using errcode = '42501';
  end if;
  if length(public.phone_key(p_phone)) <> 10 then raise exception 'Enter a full phone number.'; end if;
  select c.assigned_agent_id into v_from from public.telephony_clients c where c.company_id = v_company and c.phone_key = public.phone_key(p_phone) for update;
  if p_agent_id is not null and not exists (select 1 from public.sales_agents a where a.company_id = v_company and a.id = p_agent_id)
    or v_manager and exists (select 1 from unnest(array[v_from, p_agent_id]) x where x is not null and x not in (select public.my_agents())) then
    raise exception 'You are not allowed to do this.' using errcode = '42501';
  end if;
  -- client_after_save (0003) writes the history and the timeline.
  perform set_config('callflow.assigned_by', coalesce(p_by, 'admin_app'), true);
  insert into public.telephony_clients (company_id, phone_number, assigned_agent_id) values (v_company, p_phone, p_agent_id)
  on conflict (company_id, phone_key) do update set assigned_agent_id = excluded.assigned_agent_id;
  perform set_config('callflow.assigned_by', '', true);
  return jsonb_build_object('phone_number', p_phone, 'from_agent_id', v_from, 'to_agent_id', p_agent_id);
end $$;

-- Changing a line. Our app asks for a change by adding a row here; there is no phone server to wait for, so it is applied
-- at once. Before: names and numbers are taken from the real line and person, whatever was sent. Then the access rule in
-- 0005 decides. After: the line changes; if anything fails, nothing is saved.
create function public.prepare_routing_change() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_route public.telephony_routes%rowtype;
  v_agent public.sales_agents%rowtype;
  v_endpoint text := (select e.username from public.phone_endpoints e where e.company_id = new.company_id and e.agent_id = new.requested_agent_id);
begin
  select * into v_route from public.telephony_routes t where t.company_id = new.company_id and t.id = new.route_id for update;
  if not found then raise exception 'Route not found'; end if;
  select * into v_agent from public.sales_agents a where a.company_id = new.company_id and a.id = new.requested_agent_id and a.active;
  if not found then raise exception 'This person is switched off or no longer exists.'; end if;
  if new.requested_delivery_mode = 'web' and v_endpoint is null then
    raise exception 'Browser calling is not set up for % yet.', v_agent.full_name;
  end if;
  new.did_e164 := v_route.did_e164;
  new.previous_agent_id := v_route.agent_id;
  new.previous_agent_name := v_route.agent_name;
  new.previous_agent_mobile := v_route.agent_mobile;
  new.previous_delivery_mode := v_route.delivery_mode;
  new.previous_web_username := coalesce(v_route.web_username, '');
  new.requested_agent_name := v_agent.full_name;
  new.requested_agent_mobile := v_agent.mobile;
  new.requested_web_username := coalesce(v_endpoint, '');
  new.requested_source_name := v_route.source_name;
  new.status := 'applied';
  new.applied_at := now();
  return new;
end $$;
create trigger prepare_routing_change before insert on public.routing_change_requests for each row execute function public.prepare_routing_change();

create function public.apply_routing_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.telephony_routes set agent_id = new.requested_agent_id, agent_name = new.requested_agent_name, agent_mobile = new.requested_agent_mobile,
    delivery_mode = new.requested_delivery_mode, web_username = nullif(new.requested_web_username, ''), server_sync_status = 'synced'
    where company_id = new.company_id and id = new.route_id;
  -- The first person in the ring order is always the line's own agent.
  delete from public.telephony_route_priority_targets
    where company_id = new.company_id and route_id = new.route_id and agent_id = new.requested_agent_id and priority > 1;
  insert into public.telephony_route_priority_targets (company_id, route_id, priority, agent_id, agent_name, agent_mobile, delivery_mode, web_username)
  values (new.company_id, new.route_id, 1, new.requested_agent_id, new.requested_agent_name, new.requested_agent_mobile, new.requested_delivery_mode, nullif(new.requested_web_username, ''))
  on conflict (company_id, route_id, priority) do update set agent_id = excluded.agent_id, agent_name = excluded.agent_name,
    agent_mobile = excluded.agent_mobile, delivery_mode = excluded.delivery_mode, web_username = excluded.web_username, enabled = true;
  -- The others on the line ring the way they chose. No browser line yet: their mobile.
  update public.telephony_route_priority_targets t
    set delivery_mode = case when w.username is null then 'mobile' else 'web' end, web_username = w.username
    from (select a.id, (select e.username from public.phone_endpoints e join public.agent_call_preferences p on p.company_id = e.company_id and p.agent_id = e.agent_id
        where e.company_id = a.company_id and e.agent_id = a.id and p.web_only) as username
      from public.sales_agents a where a.company_id = new.company_id) w
    where t.company_id = new.company_id and t.route_id = new.route_id and t.priority > 1 and t.agent_id = w.id;
  return null;
end $$;
create trigger apply_routing_change after insert on public.routing_change_requests for each row execute function public.apply_routing_change();

create function public.save_telephony_route_priority_targets(p_route_id uuid, p_targets jsonb, p_requested_by text default 'admin_app') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := public.my_open_company();
  v_item jsonb;
  v_agent public.sales_agents%rowtype;
  v_priority smallint := 0;
  v_ring integer;
  v_endpoint text;
  v_mode text;
  v_first_agent uuid;
  v_first_mode text;
  v_request_id uuid;
begin
  if v_company is null or public.my_role() not in ('owner', 'admin') then raise exception 'You are not allowed to do this.' using errcode = '42501'; end if;
  if coalesce(jsonb_typeof(p_targets), '') <> 'array' or jsonb_array_length(p_targets) not between 1 and 10 then
    raise exception 'Priority list must contain between 1 and 10 agents';
  end if;
  if (select count(distinct x->>'agent_id') from jsonb_array_elements(p_targets) x) <> jsonb_array_length(p_targets) then
    raise exception 'Each person can be in the priority list only once, and every item needs a person';
  end if;
  perform 1 from public.telephony_routes t where t.company_id = v_company and t.id = p_route_id for update;
  if not found then raise exception 'Route not found'; end if;

  delete from public.telephony_route_priority_targets t where t.company_id = v_company and t.route_id = p_route_id;
  for v_item in select value from jsonb_array_elements(p_targets) loop
    v_priority := v_priority + 1;
    select * into v_agent from public.sales_agents a where a.company_id = v_company and a.id = (v_item->>'agent_id')::uuid and a.active;
    if not found then raise exception 'Priority item % references an inactive or missing sales agent', v_priority; end if;
    v_ring := coalesce(nullif(v_item->>'ring_seconds', '')::integer, 15);
    if v_ring not between 5 and 120 then raise exception 'Priority item % ring_seconds must be between 5 and 120', v_priority; end if;
    v_endpoint := (select e.username from public.phone_endpoints e where e.company_id = v_company and e.agent_id = v_agent.id);
    v_mode := case when exists (select 1 from public.agent_call_preferences p where p.company_id = v_company and p.agent_id = v_agent.id and p.web_only) then 'web' else 'mobile' end;
    if v_mode = 'web' and v_endpoint is null then raise exception 'Browser calling is not set up for % yet.', v_agent.full_name; end if;
    if v_priority = 1 then v_first_agent := v_agent.id; v_first_mode := v_mode; end if;
    insert into public.telephony_route_priority_targets (company_id, route_id, priority, agent_id, agent_name, agent_mobile, ring_seconds, delivery_mode, web_username)
    values (v_company, p_route_id, v_priority, v_agent.id, v_agent.full_name, v_agent.mobile, v_ring, v_mode, v_endpoint);
  end loop;
  -- The two triggers above fill in the rest and change the line.
  insert into public.routing_change_requests (company_id, route_id, did_e164, requested_agent_id, requested_delivery_mode, requested_priority_targets, requested_by)
  values (v_company, p_route_id, '', v_first_agent, v_first_mode, p_targets, coalesce(nullif(p_requested_by, ''), 'admin_app')) returning id into v_request_id;
  return jsonb_build_object('request_id', v_request_id, 'route_id', p_route_id, 'target_count', jsonb_array_length(p_targets));
end $$;

-- Screens match people by name, so a new name goes everywhere the old one was copied.
create function public.rename_agent(p_agent_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := public.my_open_company();
  v_name text := regexp_replace(trim(p_name), '\s+', ' ', 'g');
begin
  if v_company is null or public.my_role() not in ('owner', 'admin') then raise exception 'You are not allowed to do this.' using errcode = '42501'; end if;
  if coalesce(length(v_name), 0) not between 2 and 100 then raise exception 'Enter a name of 2 to 100 characters.'; end if;
  if exists (select 1 from public.sales_agents a where a.company_id = v_company and a.full_name = v_name and a.id <> p_agent_id) then
    raise exception 'Somebody else is already called %.', v_name;
  end if;
  update public.sales_agents set full_name = v_name where company_id = v_company and id = p_agent_id;  -- agent_call_preferences follows by its key
  if not found then raise exception 'You are not allowed to do this.' using errcode = '42501'; end if;
  update public.company_members set full_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.telephony_cdr_records set agent_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.call_recordings set agent_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.telephony_routes set agent_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.telephony_route_history set agent_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.telephony_route_priority_targets set agent_name = v_name where company_id = v_company and agent_id = p_agent_id;
  update public.routing_change_requests set previous_agent_name = v_name where company_id = v_company and previous_agent_id = p_agent_id;
  update public.routing_change_requests set requested_agent_name = v_name where company_id = v_company and requested_agent_id = p_agent_id;
end $$;

-- ---- For the servers only ------------------------------------------------------------------------------------------

-- Gives a company its teams, stages, tags and a draft AI profile. Safe to run again: it only adds what is missing.
create function public.seed_company(p_company uuid, p_template text) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.industry_templates%rowtype;
begin
  select * into v from public.industry_templates where key = p_template;
  if not found then raise exception 'Unknown industry template "%". Has seed.sql been run?', p_template; end if;
  insert into public.teams (company_id, key, name, minutes_mode)
    select p_company, x.key, x.name, x.minutes_mode from jsonb_to_recordset(v.profile->'teams') x(key text, name text, minutes_mode boolean) on conflict do nothing;
  insert into public.pipeline_stages (company_id, key, label, sort, kind)
    select p_company, x.key, x.label, x.sort, x.kind from jsonb_to_recordset(v.profile->'stages') x(key text, label text, sort integer, kind text) on conflict do nothing;
  insert into public.call_tag_defs (company_id, dimension, key, label, description, sort)
    select p_company, x.dimension, x.key, x.label, x.description, x.sort
    from jsonb_to_recordset(v.tags) x(dimension text, key text, label text, description text, sort integer) on conflict do nothing;
  insert into public.company_ai_profile (company_id, about, services, scoring_notes, key_terms, template_key)
    values (p_company, v.profile->>'about', v.profile->'services', v.profile->>'scoring_notes',
      array(select jsonb_array_elements_text(v.profile->'key_terms')), v.key) on conflict do nothing;
  insert into public.company_phone (company_id) values (p_company) on conflict do nothing;
end $$;

-- p = NewCompany in src/contracts/platform.ts, plus created_by (the staff member). All or nothing, and the same
-- request_key always gives the same company. `industry` is a template key; anything else gets the general one.
-- The owner's login is made by the server afterwards: their details stay in the audit entry so that step can be retried.
create function public.create_company(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_slug text := coalesce(nullif(trim(both '-' from regexp_replace(lower(p->>'name'), '[^a-z0-9]+', '-', 'g')), ''), 'company');
  v_until timestamptz := now() + make_interval(days => coalesce((p->>'trial_days')::integer, 0));
  v_plan public.plans%rowtype;
begin
  if coalesce(p->>'request_key', '') = '' then raise exception 'request_key is required'; end if;
  select * into v_plan from public.plans where id = p->>'plan_id' and active;
  if not found then raise exception 'Choose a plan'; end if;
  if exists (select 1 from public.companies where slug = v_slug) then v_slug := v_slug || '-' || left(md5(p->>'request_key'), 6); end if;

  insert into public.companies (name, slug, industry, timezone, gstin, access_until, request_key, created_by)
  values (trim(p->>'name'), v_slug, p->>'industry', coalesce(nullif(p->>'timezone', ''), 'Asia/Kolkata'), nullif(p->>'gstin', ''), v_until, p->>'request_key', (p->>'created_by')::uuid)
  on conflict (request_key) do nothing returning id into v_id;

  if v_id is not null then
    perform public.seed_company(v_id, coalesce((select t.key from public.industry_templates t where t.key = p->>'industry'), 'general_sales'));
    insert into public.company_modules (company_id, module, enabled, source)
      select v_id, m, wanted, case when wanted = (m = any (v_plan.modules)) then 'plan' else 'override' end
      from unnest(array['ai_insights', 'minutes', 'crm', 'browser_calling']) m, lateral (select coalesce(p->'modules', '[]') ? m) w(wanted);
    insert into public.subscriptions (company_id, plan_id, seats, status, period_start, period_end)
      values (v_id, v_plan.id, (p->>'seats')::integer, 'trialing', now(), v_until);
    insert into public.own_numbers (company_id, phone_key)
      select v_id, k from (select public.phone_key(p->'owner'->>'mobile')) x(k) where length(k) = 10 on conflict do nothing;
    insert into public.provisioning_steps (company_id, key, state, detail) values
      (v_id, 'company', 'done', null), (v_id, 'owner', 'pending', p->'owner'->>'email'), (v_id, 'defaults', 'done', null), (v_id, 'team', 'pending', null), (v_id, 'phone', 'pending', null);
    insert into public.audit_log (company_id, actor_user_id, actor_kind, action, target, detail)
      values (v_id, (p->>'created_by')::uuid, case when p ? 'created_by' then 'staff' else 'system' end, 'company_created', trim(p->>'name'), p);
  else
    v_id := (select c.id from public.companies c where c.request_key = p->>'request_key');
  end if;
  return jsonb_build_object('company_id', v_id, 'steps', (
    select jsonb_agg(jsonb_build_object('key', s.key, 'state', s.state, 'detail', s.detail, 'error', s.error, 'updated_at', s.updated_at)
      order by array_position(array['company', 'owner', 'defaults', 'team', 'phone'], s.key))
    from public.provisioning_steps s where s.company_id = v_id));
end $$;

-- Whether AI runs for a company: not paused or closed, on a plan, and inside its trial or paid time.
create function public.ai_open(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.companies c join public.subscriptions s on s.company_id = c.id and s.status in ('trialing', 'active', 'past_due')
    where c.id = p_company and c.status not in ('suspended', 'cancelled')
      and (c.access_until is null or c.access_until > now() or (s.status = 'active' and s.period_end > now())))
$$;

create function public.company_entitlements(p_company uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', c.status,
    'access_until', c.access_until,
    'period_end', s.period_end,
    'ai_open', public.ai_open(c.id),
    'modules', (select coalesce(jsonb_agg(m.module order by m.module), '[]') from public.company_modules m where m.company_id = c.id and m.enabled),
    'seats', coalesce(s.seats, 0),
    'seats_used', (select count(*) from public.company_members m where m.company_id = c.id and m.active),
    'minutes_included', coalesce(p.included_minutes, 0),
    'minutes_used', u.used,
    'minutes_left', greatest(coalesce(p.included_minutes, 0) - u.used, 0))
  from public.companies c
  left join public.subscriptions s on s.company_id = c.id and s.status in ('trialing', 'active', 'past_due')
  left join public.plans p on p.id = s.plan_id
  cross join lateral (
    select coalesce(sum(e.quantity), 0) as used from public.usage_events e
    where e.company_id = c.id and e.kind = 'transcription' and e.created_at >= coalesce(s.period_start, c.created_at)) u
  where c.id = p_company
$$;

-- Recordings to analyse now. Same rules as getPendingRecordingIds() in callAnalytics.ts (stuck work released after 15
-- minutes; waiting or retryable; analysed but never scored; uploaded and answered but never queued), but companies take
-- turns: everybody's first call goes before anybody's second, and what a company has running counts as its turns.
-- Companies that are suspended, cancelled, past their end date, without a plan or without an AI module are left out.
create function public.next_ai_jobs(p_limit integer default 3, p_per_company integer default 2) returns table (company_id uuid, recording_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update public.telephony_call_analyses set analysis_status = 'pending', transcript_status = 'pending', locked_at = null, next_attempt_at = null,
    analysis_error = 'Recovered stale analytics lock', updated_at = now()
    where analysis_status = 'processing' and locked_at < now() - interval '15 minutes';
  return query
  with open as (
    select c.id, (select count(*) from public.telephony_call_analyses a where a.company_id = c.id and a.analysis_status = 'processing') as running
    from public.companies c
    where public.ai_open(c.id)
      and exists (select 1 from public.company_modules m where m.company_id = c.id and m.enabled and m.module in ('ai_insights', 'minutes'))
  ), ready as (
    select o.id as company_id, j.recording_id, j.step, o.running + row_number() over (partition by o.id order by j.step, j.pos) as turn
    from open o cross join lateral (
      (select a.recording_id, 1 as step, extract(epoch from a.created_at) as pos from public.telephony_call_analyses a
        where a.company_id = o.id and a.analysis_status in ('pending', 'failed') and a.consecutive_failures < 3
          and (a.next_attempt_at is null or a.next_attempt_at <= now())
        order by a.created_at limit p_per_company)
      union all
      (select a.recording_id, 2, extract(epoch from a.updated_at) from public.telephony_call_analyses a
        where a.company_id = o.id and a.analysis_status = 'completed' and a.transcript_status = 'completed' and a.metric_evaluations is null and a.transcript is not null
        order by a.updated_at limit p_per_company)
      union all
      -- ponytail: a call nobody queued is only found for 7 days, so this never reads a company's whole history. Queue older ones by hand.
      (select r.id, 3, -extract(epoch from r.created_at) from public.call_recordings r
        where r.company_id = o.id and r.created_at > now() - interval '7 days' and r.upload_status = 'uploaded' and r.size_bytes > 44
          and (r.answered_at is not null or upper(coalesce(nullif(r.call_status, ''), nullif(r.disposition, ''), 'ANSWERED')) = 'ANSWERED')
          and not exists (select 1 from public.telephony_call_analyses a where a.company_id = o.id and a.recording_id = r.id)
        order by r.created_at desc limit p_per_company)
    ) j
  ), picked as (
    -- random(): when there are more companies than places, the same ones mustn't win every time.
    select * from ready where turn <= p_per_company order by turn, random() limit p_limit
  ), queued as (
    insert into public.telephony_call_analyses (company_id, recording_id) select p.company_id, p.recording_id from picked p where p.step = 3 on conflict do nothing
  )
  select p.company_id, p.recording_id from picked p order by p.turn;
end $$;

grant execute on function public.my_context(), public.lead_assignments(), public.reassign_lead(text, uuid, text),
  public.save_telephony_route_priority_targets(uuid, jsonb, text), public.rename_agent(uuid, text) to authenticated;

commit;
