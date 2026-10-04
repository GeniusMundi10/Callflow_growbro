-- CallingFlow telephony-only immutable call identity layer.
-- This migration does not modify CRM tables.

create extension if not exists pgcrypto;

create table if not exists public.telephony_call_identities (
  id uuid primary key default gen_random_uuid(),
  identity_key text not null unique,
  direction text,
  caller_number text,
  called_number text,
  did_e164 text,
  agent_name text,
  agent_number text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  billable_seconds integer,
  disposition text,
  call_state text not null default 'unknown',
  failure_code text,
  failure_message text,
  primary_recording_id uuid,
  transcript_status text not null default 'not_started',
  analysis_status text not null default 'not_started',
  reconciliation_status text not null default 'linked',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.telephony_cdr_records add column if not exists call_identity_id uuid;
alter table public.telephony_cdr_records add column if not exists identity_source text;
alter table public.telephony_cdr_records add column if not exists failure_code text;
alter table public.telephony_cdr_records add column if not exists failure_message text;
alter table public.call_recordings add column if not exists call_identity_id uuid;
alter table public.call_recordings add column if not exists identity_source text;
alter table public.call_recordings add column if not exists failure_code text;
alter table public.call_recordings add column if not exists failure_message text;
alter table public.telephony_call_analyses add column if not exists call_identity_id uuid;

-- One parent identity per source call group. Linked IDs group bridge legs; record keys
-- remain a safe fallback for handset imports and incomplete carrier events.
with grouped as (
  select
    'cdr:' || coalesce(nullif(linked_id, ''), record_key) as identity_key,
    direction,
    caller_number,
    called_number,
    did_e164,
    agent_name,
    agent_number,
    started_at,
    answered_at,
    ended_at,
    duration_seconds,
    billable_seconds,
    disposition
  from (
    select distinct on ('cdr:' || coalesce(nullif(linked_id, ''), record_key))
      linked_id, record_key, direction, caller_number, called_number, did_e164,
      agent_name, agent_number, started_at, answered_at, ended_at,
      duration_seconds, billable_seconds, disposition
    from public.telephony_cdr_records
    order by 'cdr:' || coalesce(nullif(linked_id, ''), record_key),
      (upper(coalesce(disposition, '')) = 'ANSWERED') desc,
      coalesce(billable_seconds, 0) desc,
      started_at asc nulls last
  ) selected
)
insert into public.telephony_call_identities (
  identity_key, direction, caller_number, called_number, did_e164,
  agent_name, agent_number, started_at, answered_at, ended_at,
  duration_seconds, billable_seconds, disposition
)
select identity_key, direction, caller_number, called_number, did_e164,
  agent_name, agent_number, started_at, answered_at, ended_at,
  duration_seconds, billable_seconds, disposition
from grouped
on conflict (identity_key) do nothing;

with recordings_without_cdr as (
  select distinct on ('recording:' || coalesce(nullif(linked_id, ''), id::text))
    'recording:' || coalesce(nullif(linked_id, ''), id::text) as identity_key,
    direction, caller_number, called_did, agent_name, agent_number,
    started_at, answered_at, ended_at, duration_seconds, billable_seconds,
    disposition, id as recording_id
  from public.call_recordings r
  where not exists (
    select 1 from public.telephony_cdr_records c
    where c.linked_id = r.linked_id or c.unique_id = r.unique_id
  )
  order by 'recording:' || coalesce(nullif(linked_id, ''), id::text), created_at asc
)
insert into public.telephony_call_identities (
  identity_key, direction, caller_number, did_e164, agent_name, agent_number,
  started_at, answered_at, ended_at, duration_seconds, billable_seconds,
  disposition, primary_recording_id
)
select identity_key, direction, caller_number, called_did, agent_name, agent_number,
  started_at, answered_at, ended_at, duration_seconds, billable_seconds,
  disposition, recording_id
from recordings_without_cdr
on conflict (identity_key) do nothing;

update public.telephony_cdr_records c
set call_identity_id = i.id,
    identity_source = 'cdr_linked_id'
from public.telephony_call_identities i
where c.call_identity_id is null
  and i.identity_key = 'cdr:' || coalesce(nullif(c.linked_id, ''), c.record_key);

with recording_matches as (
  select r.id as recording_id, i.id as identity_id,
    case when c.call_identity_id is not null then 'cdr_linked_id' else 'recording_linked_id' end as identity_source
  from public.call_recordings r
  left join lateral (
    select c1.call_identity_id, c1.linked_id, c1.record_key
    from public.telephony_cdr_records c1
    where c1.linked_id = r.linked_id or c1.unique_id = r.unique_id
    order by c1.started_at asc nulls last limit 1
  ) c on true
  join public.telephony_call_identities i on i.identity_key = case
    when c.call_identity_id is not null then 'cdr:' || coalesce(nullif(c.linked_id, ''), c.record_key)
    else 'recording:' || coalesce(nullif(r.linked_id, ''), r.id::text)
  end
  where r.call_identity_id is null
)
update public.call_recordings r
set call_identity_id = m.identity_id, identity_source = m.identity_source
from recording_matches m
where r.id = m.recording_id;

update public.telephony_call_analyses a
set call_identity_id = r.call_identity_id
from public.call_recordings r
where a.call_identity_id is null and a.recording_id = r.id;

alter table public.telephony_cdr_records
  add constraint telephony_cdr_call_identity_fk foreign key (call_identity_id) references public.telephony_call_identities(id);
alter table public.call_recordings
  add constraint call_recordings_call_identity_fk foreign key (call_identity_id) references public.telephony_call_identities(id);
alter table public.telephony_call_analyses
  add constraint telephony_call_analyses_call_identity_fk foreign key (call_identity_id) references public.telephony_call_identities(id);

create index if not exists telephony_cdr_call_identity_idx on public.telephony_cdr_records(call_identity_id);
create index if not exists telephony_recordings_call_identity_idx on public.call_recordings(call_identity_id);
create index if not exists telephony_analyses_call_identity_idx on public.telephony_call_analyses(call_identity_id);
create index if not exists telephony_call_identities_updated_idx on public.telephony_call_identities(updated_at desc);
create index if not exists telephony_call_identities_state_idx on public.telephony_call_identities(call_state, updated_at desc);

create or replace function public.ensure_telephony_call_identity(
  p_identity_key text,
  p_direction text default null,
  p_caller_number text default null,
  p_called_number text default null,
  p_did_e164 text default null,
  p_started_at timestamptz default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_identity_key is null or btrim(p_identity_key) = '' then
    p_identity_key := 'generated:' || gen_random_uuid()::text;
  end if;
  insert into public.telephony_call_identities (
    identity_key, direction, caller_number, called_number, did_e164, started_at
  ) values (
    p_identity_key, p_direction, p_caller_number, p_called_number, p_did_e164, p_started_at
  )
  on conflict (identity_key) do update set
    direction = coalesce(public.telephony_call_identities.direction, excluded.direction),
    caller_number = coalesce(public.telephony_call_identities.caller_number, excluded.caller_number),
    called_number = coalesce(public.telephony_call_identities.called_number, excluded.called_number),
    did_e164 = coalesce(public.telephony_call_identities.did_e164, excluded.did_e164),
    started_at = coalesce(public.telephony_call_identities.started_at, excluded.started_at),
    updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.refresh_telephony_call_identity(p_identity_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_best public.telephony_cdr_records%rowtype;
  v_disposition text;
  v_state text;
  v_failure_code text;
  v_failure_message text;
  v_recording_id uuid;
  v_analysis_status text;
  v_transcript_status text;
begin
  select * into v_best
  from public.telephony_cdr_records
  where call_identity_id = p_identity_id
  order by (upper(coalesce(disposition, '')) = 'ANSWERED') desc,
    coalesce(billable_seconds, 0) desc,
    started_at asc nulls last,
    created_at asc
  limit 1;

  select case
    when exists (select 1 from public.telephony_cdr_records where call_identity_id = p_identity_id and upper(coalesce(disposition, '')) = 'ANSWERED') then 'ANSWERED'
    when exists (select 1 from public.telephony_cdr_records where call_identity_id = p_identity_id and upper(coalesce(disposition, '')) = 'NO ANSWER') then 'NO ANSWER'
    when exists (select 1 from public.telephony_cdr_records where call_identity_id = p_identity_id and upper(coalesce(disposition, '')) = 'BUSY') then 'BUSY'
    when exists (select 1 from public.telephony_cdr_records where call_identity_id = p_identity_id and upper(coalesce(disposition, '')) in ('CONGESTION', 'FAILED', 'CHANUNAVAIL')) then upper(coalesce(v_best.disposition, 'FAILED'))
    else v_best.disposition
  end into v_disposition;

  v_state := case
    when upper(coalesce(v_disposition, '')) = 'ANSWERED' then 'completed'
    when upper(coalesce(v_disposition, '')) = 'NO ANSWER' then 'missed'
    when upper(coalesce(v_disposition, '')) in ('BUSY', 'CONGESTION', 'FAILED', 'CHANUNAVAIL') then 'failed'
    else 'unknown'
  end;
  if v_state = 'failed' then
    v_failure_code := upper(coalesce(v_disposition, 'FAILED'));
    v_failure_message := coalesce(v_best.last_data, v_best.destination_channel, 'Telephony leg failed');
  end if;

  select r.id into v_recording_id
  from public.call_recordings r
  where r.call_identity_id = p_identity_id
  order by (r.upload_status = 'uploaded') desc, r.created_at asc
  limit 1;

  select a.analysis_status, a.transcript_status into v_analysis_status, v_transcript_status
  from public.telephony_call_analyses a
  where a.call_identity_id = p_identity_id
  order by a.updated_at desc
  limit 1;

  update public.telephony_call_identities
  set direction = coalesce(v_best.direction, direction),
      caller_number = coalesce(v_best.caller_number, caller_number),
      called_number = coalesce(v_best.called_number, called_number),
      did_e164 = coalesce(v_best.did_e164, did_e164),
      agent_name = coalesce(v_best.agent_name, agent_name),
      agent_number = coalesce(v_best.agent_number, agent_number),
      started_at = coalesce(v_best.started_at, started_at),
      answered_at = coalesce(v_best.answered_at, answered_at),
      ended_at = coalesce(v_best.ended_at, ended_at),
      duration_seconds = coalesce(v_best.duration_seconds, duration_seconds),
      billable_seconds = coalesce(v_best.billable_seconds, billable_seconds),
      disposition = v_disposition,
      call_state = v_state,
      failure_code = v_failure_code,
      failure_message = v_failure_message,
      primary_recording_id = coalesce(v_recording_id, primary_recording_id),
      analysis_status = coalesce(v_analysis_status, analysis_status),
      transcript_status = coalesce(v_transcript_status, transcript_status),
      updated_at = now()
  where id = p_identity_id;
end;
$$;

create or replace function public.before_telephony_cdr_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.call_identity_id is null then
    new.call_identity_id := public.ensure_telephony_call_identity(
      'cdr:' || coalesce(nullif(new.linked_id, ''), new.record_key),
      new.direction, new.caller_number, new.called_number, new.did_e164, new.started_at
    );
  end if;
  new.identity_source := coalesce(new.identity_source, 'cdr_linked_id');
  return new;
end;
$$;

create or replace function public.after_telephony_cdr_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_telephony_call_identity(new.call_identity_id);
  return new;
end;
$$;

create or replace function public.before_call_recording_identity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if new.call_identity_id is null then
    select c.call_identity_id into v_id
    from public.telephony_cdr_records c
    where c.linked_id = new.linked_id or c.unique_id = new.unique_id
    order by c.started_at asc nulls last
    limit 1;
    new.call_identity_id := coalesce(v_id, public.ensure_telephony_call_identity(
      'recording:' || coalesce(nullif(new.linked_id, ''), new.id::text),
      new.direction, new.caller_number, null, new.called_did, new.started_at
    ));
  end if;
  new.identity_source := coalesce(new.identity_source, 'recording_linked_id');
  return new;
end;
$$;

create or replace function public.after_call_recording_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.telephony_call_identities
  set primary_recording_id = coalesce(primary_recording_id, new.id),
      updated_at = now()
  where id = new.call_identity_id;
  perform public.refresh_telephony_call_identity(new.call_identity_id);
  return new;
end;
$$;

create or replace function public.before_telephony_analysis_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.call_identity_id is null then
    select call_identity_id into new.call_identity_id from public.call_recordings where id = new.recording_id;
  end if;
  return new;
end;
$$;

create or replace function public.after_telephony_analysis_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_telephony_call_identity(new.call_identity_id);
  return new;
end;
$$;

drop trigger if exists telephony_cdr_identity_before on public.telephony_cdr_records;
create trigger telephony_cdr_identity_before before insert or update of linked_id, record_key, call_identity_id on public.telephony_cdr_records for each row execute function public.before_telephony_cdr_identity();
drop trigger if exists telephony_cdr_identity_after on public.telephony_cdr_records;
create trigger telephony_cdr_identity_after after insert or update of call_identity_id, disposition, started_at, answered_at, ended_at, billable_seconds on public.telephony_cdr_records for each row execute function public.after_telephony_cdr_identity();
drop trigger if exists call_recording_identity_before on public.call_recordings;
create trigger call_recording_identity_before before insert or update of linked_id, unique_id, call_identity_id on public.call_recordings for each row execute function public.before_call_recording_identity();
drop trigger if exists call_recording_identity_after on public.call_recordings;
create trigger call_recording_identity_after after insert or update of call_identity_id, upload_status on public.call_recordings for each row execute function public.after_call_recording_identity();
drop trigger if exists telephony_analysis_identity_before on public.telephony_call_analyses;
create trigger telephony_analysis_identity_before before insert or update of recording_id, call_identity_id on public.telephony_call_analyses for each row execute function public.before_telephony_analysis_identity();
drop trigger if exists telephony_analysis_identity_after on public.telephony_call_analyses;
create trigger telephony_analysis_identity_after after insert or update of call_identity_id, analysis_status, transcript_status on public.telephony_call_analyses for each row execute function public.after_telephony_analysis_identity();

-- Final parent refresh for all historical identities.
do $$
declare v_id uuid;
begin
  for v_id in select id from public.telephony_call_identities loop
    perform public.refresh_telephony_call_identity(v_id);
  end loop;
end $$;
