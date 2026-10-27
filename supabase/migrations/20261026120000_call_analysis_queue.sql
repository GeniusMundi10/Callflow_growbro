-- Event-driven call analysis. A Supabase Queue (pgmq) says "analyze this recording now"; the database wakes Vercel workers
-- (api/analytics/worker) through pg_net, at most 6 analyses running at once. No polling: nothing runs while the queue is empty.
-- Retries, backoff and stale locks stay in telephony_call_analyses and are handled by the slow sweep (api/analytics/process-pending).
-- Safe to apply before configuring: analysis_wake_workers() does nothing until the two vault secrets below exist.
--
-- One-time setup after applying (SQL editor, real values):
--   select vault.create_secret('https://<production-domain>/api/analytics/worker', 'analysis_worker_url');
--   select vault.create_secret('<same value as CRON_SECRET in Vercel>', 'analysis_worker_secret');

create extension if not exists pgmq;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from pgmq.list_queues() where queue_name = 'call_analysis') then
    perform pgmq.create('call_analysis');
  end if;
end $$;

create or replace function public.analysis_queue_enqueue(p_recording_id uuid)
returns bigint language sql security definer set search_path = '' as $$
  select pgmq.send('call_analysis', jsonb_build_object('recording_id', p_recording_id));
$$;

-- Leases one job for p_vt seconds (longer than the 120 s function limit, so a crashed worker's job reappears). Returns nothing while p_max_active analyses are running.
create or replace function public.analysis_queue_read(p_vt integer default 150, p_max_active integer default 6)
returns table (msg_id bigint, read_ct integer, recording_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.telephony_call_analyses a where a.analysis_status = 'processing' and a.locked_at > now() - interval '130 seconds') >= p_max_active then
    return;
  end if;
  return query select m.msg_id, m.read_ct, (m.message ->> 'recording_id')::uuid from pgmq.read('call_analysis', p_vt, 1) m;
end;
$$;

create or replace function public.analysis_queue_done(p_msg_id bigint)
returns void language sql security definer set search_path = '' as $$
  select pgmq.archive('call_analysis', p_msg_id);
$$;

-- p_vt = 0 makes the job visible again immediately (hand-off after a time-budgeted run).
create or replace function public.analysis_queue_delay(p_msg_id bigint, p_vt integer)
returns void language sql security definer set search_path = '' as $$
  select pgmq.set_vt('call_analysis', p_msg_id, p_vt);
$$;

-- Posts one request per waiting job (max p_max) to the Vercel worker. pg_net sends it asynchronously; the caller never waits.
create or replace function public.analysis_wake_workers(p_max integer default 6)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
  v_waiting integer;
  v_n integer;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'analysis_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'analysis_worker_secret';
  if v_url is null or v_secret is null then return 0; end if;
  select count(*) into v_waiting from pgmq.q_call_analysis where vt <= clock_timestamp();
  v_n := least(v_waiting, p_max);
  for i in 1..v_n loop
    perform net.http_post(url := v_url, body := '{}'::jsonb, headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'), timeout_milliseconds := 125000);
  end loop;
  return v_n;
end;
$$;

revoke all on function public.analysis_queue_enqueue(uuid) from public, anon, authenticated;
revoke all on function public.analysis_queue_read(integer, integer) from public, anon, authenticated;
revoke all on function public.analysis_queue_done(bigint) from public, anon, authenticated;
revoke all on function public.analysis_queue_delay(bigint, integer) from public, anon, authenticated;
revoke all on function public.analysis_wake_workers(integer) from public, anon, authenticated;
grant execute on function public.analysis_queue_enqueue(uuid) to service_role;
grant execute on function public.analysis_queue_read(integer, integer) to service_role;
grant execute on function public.analysis_queue_done(bigint) to service_role;
grant execute on function public.analysis_queue_delay(bigint, integer) to service_role;
grant execute on function public.analysis_wake_workers(integer) to service_role;
