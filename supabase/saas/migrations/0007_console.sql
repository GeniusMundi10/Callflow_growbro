-- What the GrowBro console and the people screens need from the database. For the servers only: nothing here is opened to the app.
-- Errors raised without a code are written for people: the server shows them as they are. The hint names the wrong field.
begin;

-- The setup checklist. Two states follow from the facts instead of being stored: the owner is done once they have signed in,
-- and a client without browser calling has no phone to set up.
create function public.company_steps(p_company uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'state', case
      when s.key = 'owner' and s.state = 'waiting' and exists (select 1 from public.company_members m join auth.users u on u.id = m.user_id
        where m.company_id = s.company_id and m.role = 'owner' and m.active and u.last_sign_in_at is not null) then 'done'
      when s.key = 'phone' and s.state = 'pending' and not exists (select 1 from public.company_modules m
        where m.company_id = s.company_id and m.module = 'browser_calling' and m.enabled) then 'skipped'
      else s.state end, 'detail', s.detail, 'error', s.error, 'updated_at', s.updated_at)
    order by array_position(array['company', 'owner', 'defaults', 'team', 'phone'], s.key)), '[]')
  from public.provisioning_steps s where s.company_id = p_company
$$;

-- CompanyRow in src/contracts/platform.ts, plus the three extra fields of CompanyDetail. All companies, or one.
create function public.company_rows(p_company uuid default null) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status, 'access_until', c.access_until,
    'plan', case when p.id is not null then jsonb_build_object('id', p.id, 'name', p.name) end,
    'seats', e.v->'seats', 'people', e.v->'seats_used', 'minutes_used', e.v->'minutes_used', 'minutes_included', e.v->'minutes_included',
    'last_call_at', (select t.started_at from public.telephony_cdr_records t where t.company_id = c.id and t.started_at is not null order by t.started_at desc limit 1),
    'calls_7d', (select count(*) from public.telephony_cdr_records t where t.company_id = c.id and t.started_at > now() - interval '7 days'),
    'steps_done', (select count(*) from jsonb_array_elements(s.v) x where x->>'state' in ('done', 'skipped')), 'steps_total', jsonb_array_length(s.v),
    'created_at', c.created_at, 'timezone', c.timezone, 'industry', c.industry, 'gstin', c.gstin, 'upload_all_calls', c.upload_all_calls)
  from public.companies c
  left join public.subscriptions b on b.company_id = c.id and b.status in ('trialing', 'active', 'past_due')
  left join public.plans p on p.id = b.plan_id
  cross join lateral (select public.company_entitlements(c.id)) e(v)
  cross join lateral (select public.company_steps(c.id)) s(v)
  where p_company is null or c.id = p_company
  order by c.created_at desc
$$;

-- Person in src/contracts/platform.ts.
create function public.company_people(p_company uuid) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', m.user_id, 'agent_id', m.agent_id, 'full_name', m.full_name, 'email', m.email, 'mobile', coalesce(a.mobile, m.mobile),
    'role', m.role, 'team', coalesce(a.team, m.team), 'active', m.active and (m.role <> 'agent' or a.active), 'last_sign_in_at', u.last_sign_in_at)
  from public.company_members m join auth.users u on u.id = m.user_id
  left join public.sales_agents a on a.company_id = m.company_id and a.id = m.agent_id
  where m.company_id = p_company
  order by array_position(array['owner', 'admin', 'manager', 'agent'], m.role), m.full_name
$$;

-- CompanyDetail in src/contracts/platform.ts: everything the client page shows. null = no such client.
create function public.company_detail(p_company uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('company', r,
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'name', t.name) order by t.name), '[]') from public.teams t where t.company_id = p_company),
    'steps', public.company_steps(p_company),
    'people', (select coalesce(jsonb_agg(p), '[]') from public.company_people(p_company) p),
    'modules', (select coalesce(jsonb_agg(jsonb_build_object('key', m.module, 'enabled', m.enabled, 'source', m.source)
      order by array_position(array['ai_insights', 'minutes', 'crm', 'browser_calling'], m.module)), '[]') from public.company_modules m where m.company_id = p_company),
    'phone', (select jsonb_build_object('provider', h.provider, 'status', h.status, 'last_checked_at', h.last_checked_at, 'last_error', h.last_error,
        'numbers', (select count(*) from public.telephony_routes t where t.company_id = p_company),
        'extensions', (select count(*) from public.phone_endpoints e where e.company_id = p_company))
      from public.company_phone h where h.company_id = p_company),
    'health', jsonb_build_object(
      'failed_uploads_7d', (select count(*) from public.call_recordings c where c.company_id = p_company and c.created_at > now() - interval '7 days' and c.upload_status = 'failed'),
      'failed_analyses_7d', (select count(*) from public.telephony_call_analyses a where a.company_id = p_company and a.analysis_status = 'failed' and a.created_at > now() - interval '7 days'),
      'waiting_analyses', (select count(*) from public.telephony_call_analyses a where a.company_id = p_company and a.analysis_status in ('pending', 'processing'))),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'action', l.action, 'target', l.target, 'actor',
        coalesce((select s.full_name from public.platform_admins s where s.user_id = l.actor_user_id), (select m.full_name from public.company_members m where m.user_id = l.actor_user_id and m.company_id = p_company), 'Callflow'))
        order by l.id desc), '[]')
      from (select * from public.audit_log x where x.company_id = p_company order by x.at desc limit 50) l))
  from public.company_rows(p_company) r
$$;

-- Whose login is this email? Lets a repeated request find the login it made the first time.
create function public.login_of(p_email text) returns table (user_id uuid, company_id uuid, is_staff boolean)
language sql stable security definer set search_path = '' as $$
  select u.id, m.company_id, exists (select 1 from public.platform_admins p where p.user_id = u.id)
  from auth.users u left join public.company_members m on m.user_id = u.id
  where lower(u.email) = lower(trim(p_email))
$$;

-- Puts a login into a company. p = NewPerson. All or nothing; the same login and company again changes nothing.
-- Agents and managers take calls, so they also get a row in sales_agents. A person who left and comes back keeps theirs.
create function public.add_person(p_company uuid, p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := p->>'role';
  v_name text := regexp_replace(trim(coalesce(p->>'full_name', '')), '\s+', ' ', 'g');
  v_email text := lower(trim(coalesce(p->>'email', '')));
  v_team text := nullif(p->>'team', '');
  v_calls boolean := v_role in ('agent', 'manager');
  v_status text;
  v_seats integer;
  v_member public.company_members%rowtype;
  v_agent uuid;
begin
  -- Holding the company makes two people added at the same moment take turns, so seats can't be oversold.
  select status into v_status from public.companies where id = p_company for update;
  if not found or v_status = 'cancelled' then raise exception 'This client is closed.'; end if;
  if v_role is null or v_role not in ('owner', 'admin', 'manager', 'agent') then raise exception 'Choose a role.' using hint = 'role'; end if;
  if length(v_name) not between 2 and 100 then raise exception 'Enter a name of 2 to 100 characters.' using hint = 'full_name'; end if;
  if length(public.phone_key(p->>'mobile')) <> 10 then raise exception 'Enter a 10-digit mobile number.' using hint = 'mobile'; end if;
  if not exists (select 1 from auth.users u where u.id = p_user and lower(u.email) = v_email) then raise exception 'The login and the email don''t match.' using hint = 'email'; end if;
  if exists (select 1 from public.platform_admins a where a.user_id = p_user) then raise exception 'GrowBro staff can''t be added to a client.' using hint = 'email'; end if;

  select * into v_member from public.company_members where user_id = p_user;
  if found then
    if v_member.company_id = p_company and v_member.active and v_member.role = v_role then return jsonb_build_object('user_id', p_user, 'agent_id', v_member.agent_id, 'added', false); end if;
    raise exception 'This email already has a login.' using hint = 'email';
  end if;
  if v_role = 'owner' and exists (select 1 from public.company_members m where m.company_id = p_company and m.role = 'owner' and m.active) then
    raise exception 'This client already has an owner.' using hint = 'role';
  end if;
  if v_calls and v_team is null then raise exception 'Choose a team.' using hint = 'team'; end if;
  if v_team is not null and not exists (select 1 from public.teams t where t.company_id = p_company and t.key = v_team) then raise exception 'There is no team "%".', v_team using hint = 'team'; end if;
  select coalesce(max(s.seats), 0) into v_seats from public.subscriptions s where s.company_id = p_company and s.status in ('trialing', 'active', 'past_due');
  if (select count(*) from public.company_members m where m.company_id = p_company and m.active) >= v_seats then raise exception 'All % seats are taken. Add seats first.', v_seats using hint = 'seats'; end if;

  if v_calls then
    select a.id into v_agent from public.sales_agents a where a.company_id = p_company and lower(a.email) = v_email
      and not exists (select 1 from public.company_members m where m.company_id = p_company and m.agent_id = a.id);
    if exists (select 1 from public.sales_agents a where a.company_id = p_company and a.id is distinct from v_agent and a.full_name = v_name) then
      raise exception 'Somebody is already called %. Add an initial or a surname.', v_name using hint = 'full_name';
    end if;
    if exists (select 1 from public.sales_agents a where a.company_id = p_company and a.id is distinct from v_agent and public.phone_key(a.mobile) = public.phone_key(p->>'mobile')) then
      raise exception 'Somebody else here already uses this mobile number.' using hint = 'mobile';
    end if;
    if v_agent is null then
      insert into public.sales_agents (company_id, full_name, mobile, email, team) values (p_company, v_name, p->>'mobile', v_email, v_team) returning id into v_agent;
    else
      -- Old calls carry the old name, and screens match by name: keep it. rename_agent() changes both.
      update public.sales_agents set mobile = p->>'mobile', team = v_team, active = true where company_id = p_company and id = v_agent returning full_name into v_name;
    end if;
  end if;
  insert into public.company_members (user_id, company_id, role, agent_id, team, full_name, email, mobile)
    values (p_user, p_company, v_role, v_agent, v_team, v_name, v_email, p->>'mobile');
  return jsonb_build_object('user_id', p_user, 'agent_id', v_agent, 'added', true);
end $$;

-- A lost or departed owner: their login stops opening this company and the new one takes over, in one step.
-- p = {full_name, email, mobile}. Somebody already in the company is moved up and keeps their calls.
create function public.replace_owner(p_company uuid, p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old uuid[];
begin
  perform 1 from public.companies where id = p_company and status <> 'cancelled' for update;
  if not found then raise exception 'This client is closed.'; end if;
  if exists (select 1 from public.company_members m where m.company_id = p_company and m.user_id = p_user and m.role = 'owner' and m.active) then
    raise exception 'They already own this client.' using hint = 'email';
  end if;
  select coalesce(array_agg(m.user_id), '{}') into v_old from public.company_members m where m.company_id = p_company and m.role = 'owner' and m.active;
  update public.company_members set active = false where company_id = p_company and user_id = any (v_old);
  -- Their phone stops too: its sign-in outlives the login.
  update public.sales_agents a set active = false, device_token_version = a.device_token_version + 1
    from public.company_members m where m.company_id = p_company and m.user_id = any (v_old) and a.company_id = p_company and a.id = m.agent_id;
  update public.company_members set role = 'owner', active = true where company_id = p_company and user_id = p_user;
  if not found then perform public.add_person(p_company, p_user, p || '{"role": "owner", "team": null}'); end if;
  return jsonb_build_object('user_id', p_user, 'replaced', to_jsonb(v_old));
end $$;

-- Plan and seats for a client that doesn't pay through Razorpay yet. Modules staff switched by hand stay as they are.
create function public.set_company_plan(p_company uuid, p_plan text, p_seats integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_people integer;
  v_plan public.plans%rowtype;
  v_sub public.subscriptions%rowtype;
begin
  perform 1 from public.companies where id = p_company and status <> 'cancelled' for update;
  if not found then raise exception 'This client is closed.'; end if;
  select * into v_plan from public.plans where id = p_plan and active;
  if not found then raise exception 'Choose a plan.' using hint = 'plan_id'; end if;
  if p_seats is null or p_seats not between 1 and 1000 then raise exception 'Enter 1 to 1,000 seats.' using hint = 'seats'; end if;
  v_people := (select count(*) from public.company_members m where m.company_id = p_company and m.active);
  if p_seats < v_people then raise exception '% people have a login, so at least % seats.', v_people, v_people using hint = 'seats'; end if;
  select * into v_sub from public.subscriptions s where s.company_id = p_company and s.status in ('trialing', 'active', 'past_due');
  if v_sub.razorpay_subscription_id is not null then raise exception 'This client pays by subscription. Change it under Billing.'; end if;
  if v_sub.id is null then
    insert into public.subscriptions (company_id, plan_id, seats, status, period_start, period_end)
      select p_company, p_plan, p_seats, 'trialing', now(), c.access_until from public.companies c where c.id = p_company;
  else
    update public.subscriptions set plan_id = p_plan, seats = p_seats where id = v_sub.id;
  end if;
  update public.company_modules m set enabled = m.module = any (v_plan.modules) where m.company_id = p_company and m.source = 'plan';
end $$;

commit;
