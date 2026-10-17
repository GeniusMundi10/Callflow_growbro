-- HR / Ops teams: same login role (sales_agent) and same sales_agents row, but their calls are analysed as
-- Minutes of Meeting (telephony_call_minutes) instead of sales lead score / efficacy. sales_agents.team picks the pipeline.

alter table public.sales_agents add column if not exists team text not null default 'sales';
alter table public.sales_agents drop constraint if exists sales_agents_team_check;
alter table public.sales_agents add constraint sales_agents_team_check check (team in ('sales', 'hr', 'ops'));

-- Self-registration now reads the chosen team (only sales/hr/ops, anything else -> sales).
create or replace function public.telephony_provision_elt_registration()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  work_email text;
  agent_name text;
  agent_mobile text;
  agent_team text;
  linked_agent uuid;
begin
  if TG_OP = 'INSERT' then
    if new.raw_user_meta_data->>'callingflow_registration' is distinct from 'v1' then return new; end if;
    work_email := lower(trim(new.email));
    agent_name := regexp_replace(trim(new.raw_user_meta_data->>'full_name'), '\s+', ' ', 'g');
    agent_mobile := new.raw_user_meta_data->>'mobile';
    agent_team := case when new.raw_user_meta_data->>'team' in ('hr', 'ops') then new.raw_user_meta_data->>'team' else 'sales' end;
    if work_email is null or work_email !~ '^[a-z0-9]+([._+-][a-z0-9]+)*@eltcorporate\.com$' then
      raise exception 'CallingFlow requires an ELT Corporate work email';
    end if;
    if agent_name is null or length(agent_name) < 2 or length(agent_name) > 100 or agent_name ~ '[[:cntrl:]]' then
      raise exception 'CallingFlow requires a valid full name';
    end if;
    if agent_mobile is null or agent_mobile !~ '^[6-9][0-9]{9}$' then
      raise exception 'CallingFlow requires a valid mobile number';
    end if;
    if exists(select 1 from public.sales_agents a where lower(trim(a.email)) = work_email or a.full_name = agent_name) then
      raise exception 'CallingFlow account or profile already exists';
    end if;
    insert into public.sales_agents(full_name,email,mobile,active,team)
      values(agent_name,work_email,agent_mobile,new.email_confirmed_at is not null,agent_team)
      returning id into linked_agent;
    insert into public.telephony_registration_links(auth_user_id,agent_id) values(new.id,linked_agent);
  elsif old.email_confirmed_at is null and new.email_confirmed_at is not null then
    select l.agent_id into linked_agent from public.telephony_registration_links l where l.auth_user_id = new.id;
    if linked_agent is not null then
      update public.sales_agents set active = true where id = linked_agent;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.telephony_provision_elt_registration() from public, anon, authenticated;

create table if not exists public.telephony_call_minutes (
  recording_id uuid primary key references public.call_recordings(id) on delete cascade,
  summary text,
  meeting_title text,
  attendees jsonb not null default '[]'::jsonb,      -- [{name, role}]
  topics jsonb not null default '[]'::jsonb,         -- [string]
  decisions jsonb not null default '[]'::jsonb,      -- [string]
  action_items jsonb not null default '[]'::jsonb,   -- [{task, owner, due_date, status}]
  next_follow_up_date date,
  next_steps text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.telephony_call_minutes enable row level security;
revoke all on public.telephony_call_minutes from anon, authenticated;
grant select on public.telephony_call_minutes to authenticated;

-- Owner (the agent whose recording it is) or admin. SECURITY DEFINER so the check does not depend on call_recordings RLS.
create or replace function public.can_read_call_minutes(p_recording uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lower(coalesce(auth.jwt()->>'email', '')) = 'priya.nair@eltcorporate.com'
    or exists (select 1 from public.user_profiles p where p.auth_user_id = auth.uid() and p.role = 'admin' and p.active)
    or exists (
      select 1 from public.call_recordings r
      join public.sales_agents a on a.full_name = r.agent_name
      where r.id = p_recording and a.active and lower(trim(a.email)) = lower(coalesce(auth.jwt()->>'email', ''))
    )
$$;
revoke all on function public.can_read_call_minutes(uuid) from public, anon;
grant execute on function public.can_read_call_minutes(uuid) to authenticated;

drop policy if exists telephony_call_minutes_read on public.telephony_call_minutes;
create policy telephony_call_minutes_read on public.telephony_call_minutes for select to authenticated using (public.can_read_call_minutes(recording_id));
