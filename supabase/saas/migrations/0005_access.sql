-- Who may read and change what from the app. A table that isn't named here stays closed to it.
--
--   owner, admin  everything in their company.
--   manager       the calls and leads of their team, plus leads nobody owns.
--   agent         own calls, plus every call of a customer they own, or have spoken to and nobody owns.
--   anyone else   nothing: signed out, email not confirmed, switched off, no company, our own staff.
-- Whatever hangs off a call (recording, analysis, minutes, tags, file) follows the call. A suspended company can read, not write.
begin;

-- 1. Customers. The company's own numbers (own_numbers, 0001) never count, or calling a colleague would open their calls.
-- Customers the caller (for a manager: their team) has a call with.
create function public.my_called_keys() returns setof text
language sql stable security definer set search_path = '' as $$
  with keys as (
    select c.customer_key as k from public.telephony_cdr_records c
      where c.company_id = (select public.my_company()) and c.agent_id in (select public.my_agents())
    union
    select r.customer_key from public.call_recordings r
      where r.company_id = (select public.my_company()) and r.agent_id in (select public.my_agents())
  )
  select k from keys where length(k) = 10
    and k not in (select n.phone_key from public.own_numbers n where n.company_id = (select public.my_company()))
$$;

-- Customers whose whole call history an agent may read: theirs, or spoken to and owned by nobody. Empty for other roles.
create function public.my_lead_keys() returns setof text
language sql stable security definer set search_path = '' as $$
  with owned as (
    select c.phone_key as k, c.assigned_agent_id as owner from public.telephony_clients c
    where c.company_id = (select public.my_company()) and c.assigned_agent_id is not null
  ), keys as (
    select k from owned where owner = (select public.my_agent())
    union
    select k from public.my_called_keys() k where k not in (select o.k from owned o)
  )
  select k from keys where (select public.my_role()) = 'agent'
    and k not in (select n.phone_key from public.own_numbers n where n.company_id = (select public.my_company()))
$$;

-- 2. Close everything, then open by name.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
-- phone_key: the computed phone_key column runs it as the person saving a lead.
grant execute on function public.my_company(), public.my_open_company(), public.my_role(), public.my_agent(), public.my_team(),
  public.my_agents(), public.my_called_keys(), public.my_lead_keys(), public.phone_key(text) to authenticated;

do $$
declare t record;
begin
  for t in select c.oid::regclass as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('alter table %s enable row level security', t.name);
  end loop;
end $$;

-- 3. The rules. The company check is added here, in front of every rule, so no line below can forget it. (select f()) makes
--    PostgreSQL ask once per query instead of once per row.
do $$
declare
  boss constant text := $p$(select public.my_role()) in ('owner', 'admin')$p$;
  own constant text := 'agent_id in (select public.my_agents())';
  via_recording constant text := boss || ' or exists (select 1 from public.call_recordings r where r.company_id = %1$s.company_id and r.id = %1$s.recording_id)';
  lead constant text := boss || $p$ or assigned_agent_id in (select public.my_agents()) or (assigned_agent_id is null
    and ((select public.my_role()) = 'manager' or phone_key in (select public.my_called_keys())))$p$;
  via_lead constant text := boss || ' or exists (select 1 from public.telephony_clients c where c.company_id = %1$s.company_id and c.id = %1$s.client_id)';
  -- An agent switching between phone and browser re-applies a line they are on: their own line in either way, a line they
  -- are only a fallback on just as it is. Who answers stays with owners and admins.
  reapply constant text := boss || $p$ or exists (
    select 1 from public.telephony_routes t where t.company_id = routing_change_requests.company_id and t.id = route_id and t.agent_id = requested_agent_id
      and (t.agent_id = (select public.my_agent()) or (t.delivery_mode = requested_delivery_mode and exists (
        select 1 from public.telephony_route_priority_targets x
        where x.company_id = t.company_id and x.route_id = t.id and x.enabled and x.agent_id = (select public.my_agent())))))$p$;
  r record;
begin
  for r in select * from (values
    -- Read.
    ('companies', 'select', boss),
    ('company_members', 'select', boss || ' or user_id = (select auth.uid())'),
    ('company_ai_profile', 'select', boss),
    ('support_grants', 'select', boss),
    ('subscriptions', 'select', $p$(select public.my_role()) = 'owner'$p$),
    ('teams', 'select', 'true'), ('sales_agents', 'select', 'true'), ('company_modules', 'select', 'true'),
    ('call_tag_defs', 'select', 'true'), ('pipeline_stages', 'select', 'true'),
    ('telephony_routes', 'select', 'true'), ('telephony_route_history', 'select', 'true'),
    ('telephony_route_priority_targets', 'select', 'true'), ('routing_change_requests', 'select', 'true'),
    ('telephony_cdr_records', 'select', boss || ' or ' || own || ' or customer_key in (select public.my_lead_keys())'),
    ('call_recordings', 'select', boss || ' or ' || own || ' or customer_key in (select public.my_lead_keys())'),
    ('telephony_call_analyses', 'select', via_recording),
    ('telephony_call_minutes', 'select', via_recording),
    ('call_tags', 'select', via_recording),
    ('call_change_feed', 'select', boss || ' or exists (select 1 from public.telephony_cdr_records c where c.company_id = call_change_feed.company_id and c.record_key = call_change_feed.record_key)'),
    ('agent_call_preferences', 'select', boss || ' or ' || own),
    ('client_tag_overrides', 'select', boss || ' or exists (select 1 from public.telephony_clients c where c.company_id = client_tag_overrides.company_id and c.phone_key = lead_key)'),
    ('lead_assignment_history', 'select', boss || ' or exists (select 1 from public.telephony_clients c where c.company_id = lead_assignment_history.company_id and c.phone_key = lead_assignment_history.phone_key)'),
    ('telephony_clients', 'select', lead),
    ('lead_activities', 'select', via_lead),
    ('tasks', 'select', boss || ' or ' || own),
    -- Change. What each role may write is this list and the column grants below; nothing else.
    ('sales_agents', 'update', boss),
    ('telephony_routes', 'update', boss),
    ('routing_change_requests', 'insert', 'requested_priority_targets is null and (' || reapply || ')'),
    ('pipeline_stages', 'insert', boss), ('pipeline_stages', 'update', boss), ('pipeline_stages', 'delete', boss),
    ('call_tag_defs', 'insert', boss), ('call_tag_defs', 'update', boss), ('call_tag_defs', 'delete', boss),
    ('teams', 'insert', boss), ('teams', 'update', boss), ('teams', 'delete', boss),
    ('company_ai_profile', 'insert', boss), ('company_ai_profile', 'update', boss),
    ('agent_call_preferences', 'insert', 'agent_id = (select public.my_agent())'),
    ('agent_call_preferences', 'update', 'agent_id = (select public.my_agent())'),
    -- An agent changing the owner is stopped in client_before_save (0003): a rule can't compare the old row with the new one.
    ('telephony_clients', 'insert', lead), ('telephony_clients', 'update', lead),
    ('lead_activities', 'insert', 'kind = ''note'' and (' || via_lead || ')'),
    ('tasks', 'insert', '(' || boss || ' or ' || own || ') and source = ''manual'' and (client_id is null or ' || via_lead || ')'),
    ('tasks', 'update', boss || ' or ' || own)
  ) as t(tbl, cmd, rule) loop
    execute format('create policy %1$I on public.%2$I for %1$s to authenticated %3$s', r.cmd, r.tbl,
      replace(case r.cmd
          when 'insert' then 'with check (<rule>)'
          when 'update' then 'using (<rule>) with check (<rule>)'
          else 'using (<rule>)' end,
        '<rule>', format('%s = (select public.%s()) and (%s)',
          case r.tbl when 'companies' then 'id' else 'company_id' end,
          case r.cmd when 'select' then 'my_company' else 'my_open_company' end,
          replace(r.rule, '%1$s', r.tbl))));
    if r.cmd in ('select', 'delete') then execute format('grant %s on public.%I to authenticated', r.cmd, r.tbl); end if;
  end loop;
end $$;
grant select on public.call_tags_effective to authenticated;

-- The price list is the only thing here that belongs to no company.
create policy "select" on public.plans for select to authenticated using (active and (select public.my_role()) = 'owner');
grant select on public.plans to authenticated;

-- Only these columns can be sent. company_id is never one of them: it always comes from the login.
grant update (mobile, team, active, sync_all_calls) on public.sales_agents to authenticated;
grant update (website_number) on public.telephony_routes to authenticated;
grant insert (route_id, did_e164, previous_agent_id, previous_agent_name, previous_agent_mobile, previous_delivery_mode, previous_web_username,
  requested_agent_id, requested_agent_name, requested_agent_mobile, requested_delivery_mode, requested_web_username, requested_source_name,
  status, requested_by) on public.routing_change_requests to authenticated;
grant insert (key, label, sort, kind), update (label, sort, kind) on public.pipeline_stages to authenticated;
grant insert (dimension, key, label, description, sort, active), update (label, description, sort, active) on public.call_tag_defs to authenticated;
grant insert (key, name, minutes_mode), update (name, minutes_mode) on public.teams to authenticated;
grant insert (about, services, scoring_notes, key_terms, template_key, status), update (about, services, scoring_notes, key_terms, template_key, status)
  on public.company_ai_profile to authenticated;
grant insert (agent_name, web_only), update (agent_name, web_only) on public.agent_call_preferences to authenticated;
grant insert (phone_number, display_name, company_name, email, source, stage_key, value_paise, assigned_agent_id, next_follow_up_at, lost_reason, notes),
  update (display_name, company_name, email, source, stage_key, value_paise, assigned_agent_id, next_follow_up_at, lost_reason, notes)
  on public.telephony_clients to authenticated;
grant insert (client_id, kind, body) on public.lead_activities to authenticated;
grant insert (client_id, agent_id, title, due_at, done_at, source), update (agent_id, title, due_at, done_at) on public.tasks to authenticated;

-- 4. Recording files: private, 40 MB each, one folder per company. A signed link is only given for a recording the person
--    may see. There is no write rule on purpose: files arrive through links the server signs.
insert into storage.buckets (id, name, public, file_size_limit) values ('call-recordings', 'call-recordings', false, 41943040)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
create policy callflow_recordings_read on storage.objects for select to authenticated using (
  bucket_id = 'call-recordings' and split_part(name, '/', 1) = (select public.my_company())::text
  and exists (select 1 from public.call_recordings r where r.storage_path = objects.name));

-- 5. Live updates. telephony_cdr_records is left out on purpose: screens listen to call_change_feed. Deletes are never sent:
--    Realtime doesn't apply the rules above to them, so everybody listening would get the deleted row's key.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  foreach t in array array['call_recordings', 'telephony_call_analyses', 'call_change_feed', 'routing_change_requests',
    'agent_call_preferences', 'telephony_routes', 'telephony_clients', 'tasks'] loop
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;
alter publication supabase_realtime set (publish = 'insert, update');

commit;
