-- Only explicitly tagged CallingFlow signups are handled; other project accounts are untouched.
create unique index if not exists sales_agents_registration_email_key on public.sales_agents (lower(trim(email))) where email is not null;

create table if not exists public.telephony_registration_links (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  agent_id uuid not null unique references public.sales_agents(id),
  created_at timestamptz not null default now()
);
alter table public.telephony_registration_links enable row level security;
revoke all on public.telephony_registration_links from anon, authenticated;

create or replace function public.telephony_provision_elt_registration()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  work_email text;
  agent_name text;
  agent_mobile text;
  linked_agent uuid;
begin
  if TG_OP = 'INSERT' then
    if new.raw_user_meta_data->>'callingflow_registration' is distinct from 'v1' then return new; end if;
    work_email := lower(trim(new.email));
    agent_name := regexp_replace(trim(new.raw_user_meta_data->>'full_name'), '\s+', ' ', 'g');
    agent_mobile := new.raw_user_meta_data->>'mobile';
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
    insert into public.sales_agents(full_name,email,mobile,active)
      values(agent_name,work_email,agent_mobile,new.email_confirmed_at is not null)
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
drop trigger if exists telephony_elt_registration_created on auth.users;
create trigger telephony_elt_registration_created after insert on auth.users for each row execute function public.telephony_provision_elt_registration();
drop trigger if exists telephony_elt_registration_verified on auth.users;
create trigger telephony_elt_registration_verified after update of email_confirmed_at on auth.users for each row execute function public.telephony_provision_elt_registration();
