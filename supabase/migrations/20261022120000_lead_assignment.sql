-- Lead Journey: one assigned agent per client number, plus an append-only reassignment history.
-- telephony_clients keeps RLS with no anon policies; the app reads and writes ownership only through these functions.
alter table public.telephony_clients add column if not exists assigned_agent_id uuid references public.sales_agents(id) on delete set null;

create table if not exists public.lead_assignment_history (
  id uuid primary key default gen_random_uuid(),
  phone_number text not null,
  from_agent_id uuid references public.sales_agents(id) on delete set null,
  to_agent_id uuid references public.sales_agents(id) on delete set null,
  assigned_by text not null default 'admin_app',
  created_at timestamptz not null default now()
);
create index if not exists lead_assignment_history_phone_idx on public.lead_assignment_history (phone_number, created_at desc);
alter table public.lead_assignment_history enable row level security;
create policy lead_assignment_history_read on public.lead_assignment_history for select to anon, authenticated using (true);

-- ponytail: callable with the publishable key like every other write in this app; gate on a real admin JWT once the app sends one.
create or replace function public.reassign_lead(p_phone text, p_agent_id uuid, p_by text default 'admin_app') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from uuid;
begin
  select assigned_agent_id into v_from from public.telephony_clients where phone_number = p_phone for update;
  insert into public.telephony_clients (phone_number, name_source, lookup_status, assigned_agent_id)
  values (p_phone, 'imported', 'not_requested', p_agent_id)
  on conflict (phone_number) do update set assigned_agent_id = excluded.assigned_agent_id, updated_at = now();
  if v_from is distinct from p_agent_id then
    insert into public.lead_assignment_history (phone_number, from_agent_id, to_agent_id, assigned_by) values (p_phone, v_from, p_agent_id, coalesce(p_by, 'admin_app'));
  end if;
  return jsonb_build_object('phone_number', p_phone, 'from_agent_id', v_from, 'to_agent_id', p_agent_id);
end $$;

create or replace function public.lead_assignments() returns table (phone_number text, assigned_agent_id uuid)
language sql stable security definer set search_path = public as $$
  select phone_number, assigned_agent_id from public.telephony_clients where assigned_agent_id is not null;
$$;

grant execute on function public.reassign_lead(text, uuid, text) to anon, authenticated;
grant execute on function public.lead_assignments() to anon, authenticated;
