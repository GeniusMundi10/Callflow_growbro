-- Slim realtime feed for call changes.
-- telephony_cdr_records receives ~4.8M no-op UPDATEs (the PBX sync re-upserts every row every poll), so it must not be
-- published to Supabase Realtime directly. This feed gets one row per CDR record_key, written ONLY when a UI-visible
-- column really changes. Clients subscribe to this table and refetch just the affected calls.

-- Undo the earlier publication of the noisy table if it was added.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'telephony_cdr_records') then
    alter publication supabase_realtime drop table public.telephony_cdr_records;
  end if;
end $$;

create table if not exists public.call_change_feed (
  record_key text primary key,
  call_identity_id text,
  unique_id text,
  linked_id text,
  changed_at timestamptz not null default now()
);

alter table public.call_change_feed enable row level security;
drop policy if exists call_change_feed_read on public.call_change_feed;
create policy call_change_feed_read on public.call_change_feed for select to anon, authenticated using (true);

create or replace function public.note_cdr_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.call_change_feed (record_key, call_identity_id, unique_id, linked_id, changed_at)
  values (new.record_key, new.call_identity_id::text, new.unique_id, new.linked_id, now())
  on conflict (record_key) do update
    set call_identity_id = excluded.call_identity_id, unique_id = excluded.unique_id, linked_id = excluded.linked_id, changed_at = now();
  return null;
exception when others then
  return null; -- the feed is best-effort; it must never block CDR ingestion
end $$;

drop trigger if exists zz_note_cdr_insert on public.telephony_cdr_records;
create trigger zz_note_cdr_insert after insert on public.telephony_cdr_records
  for each row execute function public.note_cdr_change();

drop trigger if exists zz_note_cdr_update on public.telephony_cdr_records;
create trigger zz_note_cdr_update after update on public.telephony_cdr_records
  for each row
  when ((old.call_identity_id, old.disposition, old.started_at, old.answered_at, old.ended_at, old.duration_seconds, old.billable_seconds,
         old.caller_name, old.caller_number, old.called_number, old.destination, old.destination_channel, old.direction, old.did_e164,
         old.source_name, old.agent_name, old.agent_number, old.recording_file)
        is distinct from
        (new.call_identity_id, new.disposition, new.started_at, new.answered_at, new.ended_at, new.duration_seconds, new.billable_seconds,
         new.caller_name, new.caller_number, new.called_number, new.destination, new.destination_channel, new.direction, new.did_e164,
         new.source_name, new.agent_name, new.agent_number, new.recording_file))
  execute function public.note_cdr_change();

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'call_change_feed') then
    alter publication supabase_realtime add table public.call_change_feed;
  end if;
end $$;
