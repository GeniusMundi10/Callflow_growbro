-- Docflow CRM call sync fixes (applied to the Docflow project as crm_spoken_agent_and_not_started, crm_all_call_summaries,
-- crm_keep_not_started_no_agent_override).
-- 1. Who took the call: the recorded agent is never overridden. Only when it is missing or a shared Phone1..8 account does the name the agent
--    says in the transcript (telephony_call_analyses.spoken_agent_name) stand in for it.
-- 2. Call sync never moves a lead's Lead Status (it used to push Not Started -> In Progress / Attempt to Contact), and new leads it creates start Not Started.
-- 3. deal_call_insights.summary carries every call's summary, newest first, not only the latest.
-- The sync functions are patched by text replacement so their large bodies stay untouched; each patch fails loudly if its anchor moved.

alter table public.telephony_call_analyses add column if not exists spoken_agent_name text;

-- Spoken name -> one active sales-team agent, or null when missing, unknown or ambiguous. Phone/tester accounts never match.
-- Single word = first name; several words must equal a full name. "Sujal" / "Sujal Rajput" are one person: prefer the employee-mapped one, else the longest.
create or replace function public.resolve_spoken_agent(p text) returns text
language sql stable security definer set search_path = '' as $$
  with n as (select lower(regexp_replace(trim(coalesce(p, '')), '[^[:alpha:] ]', '', 'g')) nm),
  c as (
    select sa.full_name, lower(sa.full_name) ln,
           exists (select 1 from public.agent_employee_map m where m.agent_id = sa.id) mapped
    from public.sales_agents sa, n
    where n.nm <> '' and sa.team = 'sales' and sa.active and sa.full_name !~* '^(phone|tester)'
      and (lower(sa.full_name) = n.nm or (position(' ' in n.nm) = 0 and split_part(lower(sa.full_name), ' ', 1) = n.nm))
  ),
  top as (select * from c order by mapped desc, length(full_name) desc limit 1)
  select top.full_name from top where not exists (select 1 from c where top.ln not like c.ln || '%');
$$;

do $$
declare d text; o text; base text := 'COALESCE(dr.agent_name, NULLIF(s.cdr_agent, ''''::text), rt.agent_name)';
begin
  select pg_get_viewdef('public.docflow_call_log'::regclass) into o;
  d := replace(o, 't.analysis_status', 't.analysis_status, public.resolve_spoken_agent(t.spoken_agent_name) AS spoken_agent');
  d := replace(d, base, 'CASE WHEN ' || base || ' IS NULL OR ' || base || ' ~* ''^phone[0-9]'' THEN COALESCE(an.spoken_agent, ' || substr(base, 10) || ' ELSE ' || base || ' END');
  if d = o or position('an.spoken_agent' in d) = 0 then raise exception 'docflow_call_log patch anchors not found'; end if;
  execute 'create or replace view public.docflow_call_log with (security_invoker = true) as ' || d;

  select pg_get_functiondef('public.call_sync_create_lead(text)'::regprocedure) into o;
  d := replace(o, '''leadStatus'', ''In Progress''', '''leadStatus'', ''Not Started''');
  if d = o then raise exception 'call_sync_create_lead patch anchor not found'; end if;
  execute d;

  select pg_get_functiondef('public.call_sync_fill_apply()'::regprocedure) into o;
  d := replace(o, 'p.field = ''leadStatus'' and p.action = ''advance''', 'p.field = ''leadStatus'' and p.action = ''advance'' and false');
  if d = o then raise exception 'call_sync_fill_apply patch anchor not found'; end if;
  execute d;
end $$;

-- Every answered sales call's summary for a deal, newest first. The array() filter lets the planner push the call keys into the call-log view.
create or replace function public.call_sync_all_summaries(p_deal text) returns text
language sql stable security definer set search_path = '' as $$
  select nullif(string_agg(
    concat_ws(' · ', to_char(s.started_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI'), l.agent_name) || E'\n' || trim(a.summary),
    E'\n\n' order by s.started_at desc), '')
  from public.call_sync_state s
  join public.docflow_call_log l on l.call_key = any (array(select z.call_key from public.call_sync_state z where z.deal_id = p_deal)) and l.call_key = s.call_key and l.status = 'answered'
  join public.sales_agents sa on sa.full_name = l.agent_name and sa.team = 'sales'
  join public.telephony_call_analyses a on a.recording_id = s.recording_id and a.analysis_status = 'completed' and a.analyzed_by = 'CallingFlow AI'
  where s.deal_id = p_deal and s.outcome in ('enrich', 'attempt_only') and coalesce(trim(a.summary), '') <> '';
$$;

do $$
declare d text; o text;
begin
  select pg_get_functiondef('public.call_sync_apply(integer)'::regprocedure) into o;
  d := replace(o, 'a.sentiment, nullif(a.summary, ''''),', 'a.sentiment, public.call_sync_all_summaries(g.deal_id),');
  if d = o then raise exception 'call_sync_apply patch anchor not found'; end if;
  execute d;
end $$;

-- One-off backfills (idempotent; run in batches in production because the summary rebuild is slow).
update public.deals set crm_metadata = jsonb_set(crm_metadata, '{leadStatus}', '"Not Started"')
 where crm_metadata ->> 'createdByName' = 'Call Sync (CallFlow)' and crm_metadata ->> 'modifiedByName' = 'Call Sync (CallFlow)'
   and crm_metadata ->> 'leadStatus' = 'In Progress';
update public.deal_call_insights i set summary = t.s
  from (select d.deal_id, public.call_sync_all_summaries(d.deal_id) s from (select distinct deal_id from public.call_sync_state where deal_id is not null group by 1 having count(*) > 1) d) t
 where t.deal_id = i.deal_id and t.s is not null and t.s is distinct from i.summary;
