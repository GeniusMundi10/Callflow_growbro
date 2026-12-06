-- Docflow CRM call sync: the spoken agent name matches sales agents by sound, not exact spelling
-- (applied to the Docflow project as spoken_agent_fuzzy_name). "Sayansh", "Saiyansh" and "Saiansh" all find Saiansh Arora;
-- "Dipak" finds Deepak Prasad; "Sandip" finds Sandeep. Same safety rules as before: sales team, active, not PhoneN/tester,
-- and a result only when the matches are one person (or the same person with a longer name).
create or replace function public.name_key(p text) returns text
language sql immutable set search_path to '' as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    lower(regexp_replace(coalesce(p, ''), '[^[:alpha:]]', '', 'g')),
    'ph', 'f', 'g'), 'w', 'v', 'g'), 'z', 'j', 'g'), '(ee|ie|ii)', 'i', 'g'), '(oo|ou)', 'u', 'g'), '(ai|ay|ei|ey|ae|ya)', 'a', 'g'), '(.)\1+', '\1', 'g')
$$;

create or replace function public.resolve_spoken_agent(p text) returns text
language sql stable security definer set search_path to '' as $$
  with n as (
    select lower(regexp_replace(trim(coalesce(p, '')), '[^[:alpha:] ]', '', 'g')) nm,
           public.name_key(split_part(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'), ' ', 1)) first_k,
           public.name_key(regexp_replace(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'), '^.* ', '')) last_k,
           position(' ' in trim(coalesce(p, ''))) > 0 multi
  ),
  c as (
    select sa.full_name, lower(sa.full_name) ln,
           exists (select 1 from public.agent_employee_map m where m.agent_id = sa.id) mapped
    from public.sales_agents sa, n
    where n.nm <> '' and sa.team = 'sales' and sa.active and sa.full_name !~* '^(phone|tester)'
      and (lower(sa.full_name) = n.nm
           or public.name_key(sa.full_name) = public.name_key(n.nm)
           or (not n.multi and public.name_key(split_part(sa.full_name, ' ', 1)) = n.first_k)
           or (n.multi and public.name_key(split_part(sa.full_name, ' ', 1)) = n.first_k
               and public.name_key(regexp_replace(sa.full_name, '^.* ', '')) = n.last_k))
  ),
  top as (select * from c order by mapped desc, length(full_name) desc limit 1)
  select top.full_name from top where not exists (select 1 from c where top.ln not like c.ln || '%');
$$;
