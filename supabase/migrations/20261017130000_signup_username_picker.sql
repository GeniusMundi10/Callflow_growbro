-- Signup username picker: anon-callable availability check + suggestions, and the signup trigger honours the chosen username.
-- (Chosen name is re-checked inside the trigger; if it was taken in the meantime it falls back to pick_username.)

create or replace function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = '' as $$
  select lower(trim(coalesce(p_username, ''))) ~ '^[a-z][a-z0-9._-]{1,29}$'
    and lower(trim(p_username)) not in ('admin', 'administrator', 'root', 'support', 'system', 'callingflow', 'salesflow')
    and not exists (select 1 from public.user_profiles where lower(username) = lower(trim(p_username)))
$$;
revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

-- Up to 4 free usernames from the person's name (or, when the name is empty, the email's local part).
create or replace function public.username_suggestions(p_name text, p_email text) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_src text := coalesce(nullif(trim(coalesce(p_name, '')), ''), replace(replace(split_part(lower(coalesce(p_email, '')), '@', 1), '.', ' '), '_', ' '));
  v_toks text[] := regexp_split_to_array(trim(v_src), '\s+');
  f text := left(regexp_replace(lower(coalesce(v_toks[1], '')), '[^a-z0-9]', '', 'g'), 20);
  l text := case when array_length(v_toks, 1) > 1 then regexp_replace(lower(v_toks[array_length(v_toks, 1)]), '[^a-z0-9]', '', 'g') else '' end;
  cands text[];
  out text[] := '{}';
  c text;
  n int := 2;
begin
  if f = '' then f := 'user'; end if;
  if left(f, 1) !~ '[a-z]' then f := 'u' || f; end if;
  cands := array[f];
  if l <> '' then
    cands := cands || (f || left(l, 1)) || (f || '.' || left(l, 20)) || (f || left(l, 20));
  end if;
  foreach c in array cands loop
    exit when array_length(out, 1) >= 4;
    if public.username_available(c) and not (c = any(out)) then out := out || c; end if;
  end loop;
  while coalesce(array_length(out, 1), 0) < 4 and n < 100 loop
    c := f || n;
    if public.username_available(c) then out := out || c; end if;
    n := n + 1;
  end loop;
  return out;
end $$;
revoke all on function public.username_suggestions(text, text) from public;
grant execute on function public.username_suggestions(text, text) to anon, authenticated;

create or replace function public.user_profiles_autocreate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  a record;
  v_toks text[];
  v_want text;
  v_user text;
begin
  if new.email is null or exists (select 1 from public.user_profiles where auth_user_id = new.id) then return new; end if;
  select id, full_name into a from public.sales_agents where lower(trim(email)) = lower(trim(new.email)) limit 1;
  if not found then return new; end if;
  v_toks := regexp_split_to_array(trim(a.full_name), '\s+');
  v_want := lower(trim(coalesce(new.raw_user_meta_data->>'username', '')));
  if v_want <> '' and public.username_available(v_want) then
    v_user := v_want;
  else
    v_user := public.pick_username(v_toks[1], case when array_length(v_toks, 1) > 1 then v_toks[array_length(v_toks, 1)] else '' end);
  end if;
  begin
    insert into public.user_profiles (auth_user_id, username, role, agent_id) values (new.id, v_user, 'sales_agent', a.id);
  exception when unique_violation then
    insert into public.user_profiles (auth_user_id, username, role, agent_id)
    values (new.id, public.pick_username(v_toks[1], case when array_length(v_toks, 1) > 1 then v_toks[array_length(v_toks, 1)] else '' end), 'sales_agent', a.id)
    on conflict do nothing;
  end;
  return new;
exception when others then
  return new;  -- never block a signup over a username; the backfill/admin can fix the profile later
end $$;
revoke all on function public.user_profiles_autocreate() from public, anon, authenticated;
