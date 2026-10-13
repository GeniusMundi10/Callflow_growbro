-- Company-owned phones: when true, the Android background sync uploads ALL of that agent's answered calls + recordings
-- (not only calls on ELT numbers). Default false keeps the privacy-safe ELT-numbers-only behaviour. Admin-controlled.
alter table public.sales_agents add column if not exists sync_all_calls boolean not null default false;
