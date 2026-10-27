-- Signup teams: marketing, admin, founders_office, accounts, technical join sales/hr/ops.
-- These are labels on sales_agents.team only; login role stays sales_agent (real admins are granted in user_profiles by an admin).

alter table public.sales_agents drop constraint if exists sales_agents_team_check;
alter table public.sales_agents add constraint sales_agents_team_check
  check (team in ('sales', 'hr', 'ops', 'marketing', 'admin', 'founders_office', 'accounts', 'technical'));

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
    agent_team := case when new.raw_user_meta_data->>'team' in ('hr', 'ops', 'marketing', 'admin', 'founders_office', 'accounts', 'technical') then new.raw_user_meta_data->>'team' else 'sales' end;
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
