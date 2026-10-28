-- Recommended action: what to do to keep (or win back) the lead. Separate from next_step, which is what was actually promised on the call.
-- A call with an objection and no promised follow-up is a lead we can still save: the tagger must always say how.
-- Also tightens two service descriptions (MD-42 is a medical-device licence, not a pharma one).

alter table public.call_tag_defs drop constraint if exists call_tag_defs_dimension_check;
alter table public.call_tag_defs add constraint call_tag_defs_dimension_check
  check (dimension in ('call_type', 'service_line', 'objection', 'next_step', 'lead_action'));

insert into public.call_tag_defs (dimension, key, label, description, sort) values
  ('lead_action', 'offer_discount', 'Offer a discount', 'Price or fees were the hesitation: offer a discount or a sweeter package.', 10),
  ('lead_action', 'negotiate',      'Negotiate / revise quote', 'The customer is comparing or bargaining: revisit scope, package or payment terms.', 20),
  ('lead_action', 'educate',        'Educate', 'The customer is unsure about the process, eligibility, documents or why the licence is needed: explain it and the cost of not complying.', 30),
  ('lead_action', 'qualify',        'Qualify further', 'The requirement, budget or decision-maker is still unclear: ask the missing questions.', 40),
  ('lead_action', 'escalate',       'Escalate to a senior', 'A senior or specialist should take over the conversation.', 50),
  ('lead_action', 'nurture',        'Nurture, check back later', 'Not ready now: stay in touch and follow up at a set time.', 60),
  ('lead_action', 'none',           'No action needed', 'Won, not a prospect (wrong number, voicemail, internal, existing-client service), or the customer clearly refused for a reason we cannot address.', 900)
on conflict (dimension, key) do nothing;

update public.call_tag_defs set description = 'Pharma drug licences and wholesale/retail pharmacy licences. NOT medical devices (MD-42 and other device licences are medical_device).' where dimension = 'service_line' and key = 'drug_wholesale';
update public.call_tag_defs set description = 'CDSCO and every medical-device licence or registration: MD-5, MD-9, MD-14, MD-15, MD-42 (device sale/distribution), import and manufacturing of devices.' where dimension = 'service_line' and key = 'medical_device';
