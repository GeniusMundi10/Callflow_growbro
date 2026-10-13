-- NOTE: telephony_cdr_records is intentionally NOT published (PBX sync rewrites every row every 10 s); see 20261012100000.
-- Realtime change signals: the client only uses these as "something changed" hints and refetches via REST.
do $$
declare t text;
begin
  foreach t in array array[
    'call_recordings','telephony_call_analyses',
    'routing_change_requests','agent_call_preferences','telephony_routes','callflow_zoho_calls'
  ] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
