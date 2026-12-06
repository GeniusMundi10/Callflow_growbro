-- A lead still owned by a shared Phone1..8 account moves to the sales agent a call identified.
-- The agent of a shared-phone call is the person who named themselves on it (the analysis worker rewrites the call's agent;
-- before that, docflow_call_log already resolves the spoken name). call_sync_apply now also hands such a lead over:
--   * only leads whose owner is still a Phone account; a real owner is never changed,
--   * only to a sales-team agent that is mapped to an employee (agent_employee_map), never to Phone/tester accounts,
--   * the newest call applied for the lead decides, and the timeline gets one "Owner changed" note.
-- Patched by text replacement so the large function body stays untouched; fails loudly if the anchor moved, skips if already applied.

do $m$
declare
  o text; d text;
  anchor constant text := $q$update public.deals d set crm_metadata = jsonb_set(d.crm_metadata, '{leadStatus}'$q$;
  addition constant text := $q$with x as (
    select distinct on (s.deal_id) s.deal_id, l.agent_name
    from public.call_sync_state s join public.docflow_call_log l on l.call_key = s.call_key
    where s.applied_at = v_now
    order by s.deal_id, s.started_at desc
  ), c as (
    select d.id as deal_id, d.owner as old_owner, e.id as emp_id, e.name, e.id_code, e.email, e.phone
    from x
    join public.deals d on d.id = x.deal_id and d.deleted_at is null and d.owner ~* '^phone[0-9]'
    join public.sales_agents sa on sa.full_name = x.agent_name and sa.team = 'sales' and sa.full_name !~* '^(phone|tester)'
    join public.agent_employee_map m on m.agent_id = sa.id
    join public.elt_employees e on e.id = m.employee_id and e.deleted_at is null
  ), n as (
    insert into public.deal_activities (deal_id, activity_type, subject, details, completed_at, is_completed, is_next_action, owner, source, external_key)
    select c.deal_id, 'Note', 'Owner changed', 'Owner changed from ' || c.old_owner || ' to ' || c.name || ' (the agent who took the call).', now(), true, false, 'Call Sync (CallFlow)', 'callflow', 'owner:' || c.deal_id || ':' || c.emp_id
    from c
    on conflict (external_key) where external_key is not null do nothing
  )
  update public.deals d set owner = c.name, owner_code = c.id_code, owner_email = c.email, owner_phone = c.phone, owner_employee_id = c.emp_id
  from c where d.id = c.deal_id;

  $q$;
begin
  select pg_get_functiondef('public.call_sync_apply(integer)'::regprocedure) into o;
  if position('Owner changed from' in o) > 0 then return; end if;
  if (length(o) - length(replace(o, anchor, ''))) <> length(anchor) then raise exception 'call_sync_apply patch anchor not found exactly once'; end if;
  d := replace(o, anchor, addition || anchor);
  execute d;
end $m$;
