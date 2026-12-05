-- Call sync no longer overwrites text a person added to a call entry (applied to the Docflow project as crm_sync_keeps_edited_call_entries).
-- deal_activities.sync_details remembers what the sync last wrote; call_sync_apply replaces `details` only while it still equals that.
-- Entries edited before this migration cannot be told apart, so their current text is the baseline.

alter table public.deal_activities add column if not exists sync_details text;

create or replace function public.deal_activities_remember_sync_details() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.source = 'callflow' and new.activity_type = 'Call' then new.sync_details := new.details; end if;
  return new;
end $$;
drop trigger if exists deal_activities_sync_details on public.deal_activities;
create trigger deal_activities_sync_details before insert on public.deal_activities
  for each row execute function public.deal_activities_remember_sync_details();

-- baseline for existing entries, without bumping updated_at
alter table public.deal_activities disable trigger deal_activities_set_updated_at;
update public.deal_activities set sync_details = details where source = 'callflow' and activity_type = 'Call' and sync_details is null;
alter table public.deal_activities enable trigger deal_activities_set_updated_at;

do $$
declare d text; o text;
begin
  select pg_get_functiondef('public.call_sync_apply(integer)'::regprocedure) into o;
  if length(o) - length(replace(o, 'details = excluded.details,', '')) <> length('details = excluded.details,') then raise exception 'anchor not unique'; end if;
  d := replace(o, 'details = excluded.details,',
    'details = case when public.deal_activities.details is not distinct from public.deal_activities.sync_details then excluded.details else public.deal_activities.details end, sync_details = case when public.deal_activities.details is not distinct from public.deal_activities.sync_details then excluded.details else public.deal_activities.sync_details end,');
  if d = o then raise exception 'call_sync_apply patch anchor not found'; end if;
  execute d;
end $$;
