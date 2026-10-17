-- Username login: one profile per auth user (any role), short first-name usernames.
-- Rules: first name -> first + last initial -> first + 2, 3, ... ; case-insensitive unique; only admins rename (manual SQL for now).

create table if not exists public.user_profiles (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  role text not null check (role in ('admin', 'sales_agent')),
  agent_id uuid unique references public.sales_agents(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint user_profiles_username_format check (username ~ '^[a-z][a-z0-9._-]{1,29}$')
);
create unique index if not exists user_profiles_username_key on public.user_profiles (lower(username));

alter table public.user_profiles enable row level security;
revoke all on public.user_profiles from anon, authenticated;
grant select on public.user_profiles to authenticated;
drop policy if exists user_profiles_select_own on public.user_profiles;
create policy user_profiles_select_own on public.user_profiles for select to authenticated using (auth_user_id = auth.uid());

create or replace function public.pick_username(p_first text, p_last text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  f text := regexp_replace(lower(coalesce(p_first, '')), '[^a-z0-9]', '', 'g');
  l text := regexp_replace(lower(coalesce(p_last, '')), '[^a-z0-9]', '', 'g');
  cand text;
  n int := 2;
begin
  if f = '' then f := 'user'; end if;
  if left(f, 1) !~ '[a-z]' then f := 'u' || f; end if;
  f := left(f, 20);
  cand := f;
  if not exists (select 1 from public.user_profiles where lower(username) = cand) then return cand; end if;
  if l <> '' then
    cand := f || left(l, 1);
    if not exists (select 1 from public.user_profiles where lower(username) = cand) then return cand; end if;
  end if;
  loop
    cand := f || n;
    if not exists (select 1 from public.user_profiles where lower(username) = cand) then return cand; end if;
    n := n + 1;
  end loop;
end $$;
revoke all on function public.pick_username(text, text) from public, anon, authenticated;

-- Backfill: agents first (oldest first), then admins. Admin accounts without an agent row use their email
-- name; "<name>.admin@" accounts keep "<name>.admin" so they never take an agent's plain first name.
do $$
declare
  r record;
  v_name text;
  v_toks text[];
  v_user text;
begin
  for r in
    select u.id as uid, lower(u.email) as email, a.id as agent_id,
           coalesce(a.full_name, nullif(trim(u.raw_user_meta_data->>'full_name'), '')) as full_name,
           coalesce(a.active, true) and (u.banned_until is null or u.banned_until < now()) as active,
           (lower(u.email) = 'priya.nair@eltcorporate.com' or (a.id is null and split_part(lower(u.email), '@', 1) like '%.admin')) as is_admin
    from auth.users u
    left join public.sales_agents a on lower(trim(a.email)) = lower(u.email)
    where u.email is not null  -- force-create: every existing user, not only matched agents/admins
      and not exists (select 1 from public.user_profiles p where p.auth_user_id = u.id)
    order by (a.id is null and not (lower(u.email) = 'priya.nair@eltcorporate.com' or split_part(lower(u.email), '@', 1) like '%.admin')) , (a.id is null), coalesce(a.created_at, u.created_at), u.created_at, u.email
  loop
    v_name := coalesce(r.full_name, replace(split_part(r.email, '@', 1), '.', ' '));
    v_toks := regexp_split_to_array(trim(v_name), '\s+');
    if r.agent_id is null and split_part(r.email, '@', 1) like '%.admin' then
      v_user := split_part(r.email, '@', 1);
    else
      v_user := public.pick_username(v_toks[1], case when array_length(v_toks, 1) > 1 then v_toks[array_length(v_toks, 1)] else '' end);
    end if;
    insert into public.user_profiles (auth_user_id, username, role, agent_id, active)
    values (r.uid, v_user, case when r.is_admin then 'admin' else 'sales_agent' end, case when r.is_admin then null else r.agent_id end, r.active);
  end loop;
end $$;

-- Login lookup (anon-callable): email passes through, username resolves to the email, unknown -> null.
create or replace function public.resolve_login_email(p_identifier text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when position('@' in coalesce(p_identifier, '')) > 0 then lower(trim(p_identifier))
    else (select lower(u.email) from public.user_profiles p join auth.users u on u.id = p.auth_user_id
          where lower(p.username) = lower(trim(p_identifier)) and p.active limit 1)
  end
$$;
revoke all on function public.resolve_login_email(text) from public;
grant execute on function public.resolve_login_email(text) to anon, authenticated;

-- New accounts that match an agent row (self-registration or manually added) get a profile automatically.
-- Fires after telephony_elt_registration_created (alphabetical), so the agent row already exists on signup.
create or replace function public.user_profiles_autocreate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  a record;
  v_toks text[];
begin
  if new.email is null or exists (select 1 from public.user_profiles where auth_user_id = new.id) then return new; end if;
  select id, full_name into a from public.sales_agents where lower(trim(email)) = lower(trim(new.email)) limit 1;
  if not found then return new; end if;
  v_toks := regexp_split_to_array(trim(a.full_name), '\s+');
  insert into public.user_profiles (auth_user_id, username, role, agent_id)
  values (new.id, public.pick_username(v_toks[1], case when array_length(v_toks, 1) > 1 then v_toks[array_length(v_toks, 1)] else '' end), 'sales_agent', a.id)
  on conflict do nothing;
  return new;
exception when others then
  return new;  -- never block a signup over a username; the backfill/admin can fix the profile later
end $$;
revoke all on function public.user_profiles_autocreate() from public, anon, authenticated;
drop trigger if exists user_profiles_autocreate on auth.users;
create trigger user_profiles_autocreate after insert on auth.users for each row execute function public.user_profiles_autocreate();
