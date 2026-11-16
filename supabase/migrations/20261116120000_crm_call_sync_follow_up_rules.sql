-- Docflow CRM call sync: follow-up rules + wider lead search (applied to the Docflow project as crm_call_sync_follow_up_rules).
-- 1. A follow-up call with no lead for the number creates one, even when a contact/company record exists for it.
-- 2. A number with several open leads (different companies) no longer parks the call as "review": it joins the most
--    recently updated open lead (the existing "best_id" order).
-- 3. Lead search also matches the lead's WhatsApp number (classify + create_lead).
-- 4. A lead with no status gets "Not Started" when a call is applied; an existing status is never changed.
-- Patched by text replacement so the rest of each function stays as deployed; raises if an anchor is missing.
do $m$
declare
  c text; l text; a text;
  wa constant text := ' or public.phone_key(d.contact ->> ''whatsapp'') = v.k';
begin
  c := pg_get_functiondef('public.call_sync_classify'::regproc);
  l := pg_get_functiondef('public.call_sync_create_lead'::regproc);
  a := pg_get_functiondef('public.call_sync_apply'::regproc);

  if position('and not c.known_record and c.all_leads = 0' in c) = 0
     or position('when f.open_companies > 1 and not f.by_dial then ''review''' in c) = 0
     or position('when f.open_companies > 1 and not f.by_dial then ''ambiguous_open_leads''' in c) = 0
     or position('public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v.k' in c) = 0
     or position('public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v_key' in l) = 0
     or position('  return n;' in a) = 0 then
    raise exception 'call sync patch anchors not found';
  end if;

  c := replace(c, 'and not c.known_record and c.all_leads = 0', 'and c.all_leads = 0');
  c := replace(c, 'when f.open_companies > 1 and not f.by_dial then ''review''', 'when false then ''review''');
  c := replace(c, 'when f.open_companies > 1 and not f.by_dial then ''ambiguous_open_leads''', 'when false then ''ambiguous_open_leads''');
  c := replace(c, 'public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v.k', 'public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v.k' || wa);
  l := replace(l, 'public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v_key', 'public.phone_key(d.crm_metadata ->> ''alternateMobile'') = v_key or public.phone_key(d.contact ->> ''whatsapp'') = v_key');
  a := replace(a, '  return n;', '  update public.deals d set crm_metadata = jsonb_set(d.crm_metadata, ''{leadStatus}'', ''"Not Started"'')
   where d.crm_metadata ->> ''recordType'' = ''lead'' and coalesce(trim(d.crm_metadata ->> ''leadStatus''), '''') = ''''
     and d.id in (select s.deal_id from public.call_sync_state s where s.applied_at = v_now);

  return n;');

  execute c;
  execute l;
  execute a;
end
$m$;
