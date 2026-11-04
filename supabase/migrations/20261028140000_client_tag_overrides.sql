-- Manual changes to a client's derived state. The state itself is derived from the calls' tags (src/lib/clientState.ts); only a person's decisions are stored:
--   stage / set      the client's stage, chosen by a person (sticky until a later call disagrees, then it is shown as a suggestion)
--   objection / resolve   the objection is settled (hidden until a later call raises it again)
--   service_line / remove the service is not relevant for this client (hidden until a later call mentions it again)
-- lead_key = last 10 digits of the customer's number (same key as the Lead Journey). Reads like the call tags; writes only through the API.

create table if not exists public.client_tag_overrides (
  lead_key text not null check (lead_key ~ '^[0-9]{10}$'),
  dimension text not null check (dimension in ('stage', 'objection', 'service_line')),
  tag_key text not null check (tag_key ~ '^[a-z0-9_]+$'),
  action text not null check (action in ('set', 'resolve', 'remove')),
  set_by text,
  set_at timestamptz not null default now(),
  primary key (lead_key, dimension, tag_key),
  check ((dimension = 'stage' and action = 'set') or (dimension = 'objection' and action = 'resolve') or (dimension = 'service_line' and action = 'remove'))
);

alter table public.client_tag_overrides enable row level security;
drop policy if exists client_tag_overrides_read on public.client_tag_overrides;
create policy client_tag_overrides_read on public.client_tag_overrides for select to anon, authenticated using (true);
grant select on public.client_tag_overrides to anon, authenticated;
