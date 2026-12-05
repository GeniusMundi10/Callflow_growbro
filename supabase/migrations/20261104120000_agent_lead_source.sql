-- Dedicated source phones (Phone1..8): the agent's SIM number IS the number a lead dialled, so the agent row carries the lead source.
-- Mobile-synced calls use it as source_name instead of "Mobile handset". account_code = PBX account code (+ SIM slot where a handset has two).
alter table public.sales_agents add column if not exists lead_source text, add column if not exists account_code text;
