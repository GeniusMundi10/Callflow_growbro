-- Starting data: plans and industry templates. Run after the migrations; safe to run again (it never touches a plan that
-- exists, and refreshes the templates). Companies get their own copy of a template when they are created.
begin;

-- PRICES ARE NOT SET. The owner must set price_paise, overage_paise and included_minutes for each plan before selling it
-- (whole paise: Rs 999 = 99900). The included minutes below are placeholders.
insert into public.plans (id, name, price_paise, included_minutes, overage_paise, modules, sort) values
  ('starter', 'Starter', 0, 500, 0, '{ai_insights}', 10),
  ('growth', 'Growth', 0, 2000, 0, '{ai_insights,minutes,crm}', 20),
  ('scale', 'Scale', 0, 6000, 0, '{ai_insights,minutes,crm,browser_calling}', 30)
on conflict (id) do nothing;

with teams as (
  select '[{"key": "sales", "name": "Sales", "minutes_mode": false},
           {"key": "hr", "name": "HR", "minutes_mode": true},
           {"key": "ops", "name": "Operations", "minutes_mode": true}]'::jsonb as v
), stages as (  -- the same keys, order and labels as src/lib/clientState.ts
  select '[{"key": "new", "label": "New", "sort": 10, "kind": "open"},
           {"key": "qualified", "label": "Qualified", "sort": 20, "kind": "open"},
           {"key": "quoted", "label": "Quoted", "sort": 30, "kind": "open"},
           {"key": "negotiating", "label": "Negotiating", "sort": 40, "kind": "open"},
           {"key": "nurturing", "label": "Nurturing", "sort": 50, "kind": "paused"},
           {"key": "won", "label": "Won", "sort": 60, "kind": "won"},
           {"key": "lost", "label": "Lost", "sort": 70, "kind": "lost"}]'::jsonb as v
), shared_tags (dimension, key, label, description, sort) as (values
  ('call_type', 'new_enquiry',       'New enquiry',        'A prospect asking about a service for the first time.', 10),
  ('call_type', 'follow_up',         'Follow-up',          'A call about an earlier conversation, quote or promise.', 20),
  ('call_type', 'existing_client',   'Existing client',    'A service or support call with a client who has already bought.', 30),
  ('call_type', 'not_interested',    'Not interested',     'The right person for an enquiry or follow-up who says they have no requirement, is not interested, or declines. A real conversation.', 35),
  ('call_type', 'price_negotiation', 'Price negotiation',  'Fees, quotation or discount is the main subject.', 40),
  ('call_type', 'wrong_number',      'Wrong number',       'Misdialled number or the wrong person: the caller or the person who answered is not who the call was meant for.', 50),
  ('call_type', 'unrelated',         'Unrelated',          'The call has nothing to do with the company''s business: parcels, a floor or lift, a mistaken call about something else.', 55),
  ('call_type', 'voicemail_silent',  'Voicemail / silent', 'Voicemail, silence, noise only, or hang-up before any exchange.', 60),
  ('call_type', 'internal',          'Internal',           'Between people of the same company.', 70),
  ('service_line', 'other',          'Other',              'Anything else; the AI writes what it heard in the tag note.', 900),
  ('objection', 'none',               'No objection',                'No objection was raised.', 10),
  ('objection', 'price_high',         'Price too high',              'Fees or quote seen as too high.', 20),
  ('objection', 'cheaper_option',     'Cheaper option found',        'The customer has or is looking at a cheaper provider.', 30),
  ('objection', 'eligibility',        'Eligibility / suitability',   'Customer unsure the service suits them or that they qualify for it.', 40),
  ('objection', 'documents_premises', 'Documents / requirements',    'Missing documents, premises or other requirements on the customer''s side.', 50),
  ('objection', 'needs_time',         'Needs time',                  'Not now; will decide later or discuss with others first.', 60),
  ('objection', 'other_consultant',   'Using another provider',      'Already working with somebody else.', 70),
  ('objection', 'other',              'Other objection',             'Any other objection; the AI writes it in the tag note.', 900),
  ('next_step', 'callback',     'Callback',       'A callback was requested or promised.', 10),
  ('next_step', 'send_details', 'Send details',   'Send details or documents by WhatsApp or email.', 20),
  ('next_step', 'quotation',    'Send quotation', 'A quotation or itemised fees were promised.', 30),
  ('next_step', 'meeting',      'Meeting',        'A meeting, visit, appointment or demo was agreed.', 40),
  ('next_step', 'no_followup',  'No follow-up',   'No follow-up needed or the customer declined.', 50),
  ('lead_action', 'offer_discount', 'Offer a discount',         'Price or fees were the hesitation: offer a discount or a sweeter package.', 10),
  ('lead_action', 'negotiate',      'Negotiate / revise quote', 'The customer is comparing or bargaining: revisit scope, package or payment terms.', 20),
  ('lead_action', 'educate',        'Educate',                  'The customer is unsure how it works, whether it suits them or why they need it: explain it, and what waiting costs them.', 30),
  ('lead_action', 'qualify',        'Qualify further',          'The requirement, budget or decision-maker is still unclear: ask the missing questions.', 40),
  ('lead_action', 'escalate',       'Escalate to a senior',     'A senior or specialist should take over the conversation.', 50),
  ('lead_action', 'nurture',        'Nurture, check back later', 'Not ready now: stay in touch and follow up at a set time.', 60),
  ('lead_action', 'none',           'No action needed',         'Won, not a prospect (wrong number, voicemail, internal, existing-client service), or the customer clearly refused for a reason we cannot address.', 900)
), templates (key, name, profile, services) as (values
  ('general_sales', 'General sales', $j${
    "about": "We sell products and services to individuals and businesses. Leads arrive as phone enquiries, and our team calls them back, understands the need, sends a quotation and follows up until they decide.",
    "services": [{"key": "product_enquiry", "name": "Products"}, {"key": "service_enquiry", "name": "Services"}, {"key": "bulk_order", "name": "Bulk or business orders"}, {"key": "after_sales", "name": "Support after the sale"}],
    "scoring_notes": "A good call finds out what the customer needs, for when, for how much and who decides; explains the offer clearly; answers objections honestly; and ends with an agreed next step and date. Never reward pressure or promises we may not keep.",
    "key_terms": ["quotation", "delivery", "warranty", "discount", "GST invoice"]
  }$j$::jsonb, $j$[
    {"key": "product_enquiry", "label": "Products", "description": "Asking about a product: features, stock, price or delivery.", "sort": 10},
    {"key": "service_enquiry", "label": "Services", "description": "Asking about a service we carry out.", "sort": 20},
    {"key": "bulk_order", "label": "Bulk / business order", "description": "Large quantity, reseller or company purchase.", "sort": 30},
    {"key": "after_sales", "label": "After-sales support", "description": "Installation, repair, warranty, return or replacement.", "sort": 40}
  ]$j$::jsonb),
  ('professional_services', 'Professional services', $j${
    "about": "We are a professional services firm. Clients call for advice, registrations, filings or ongoing work. We understand their situation, explain the scope, the documents, the time and the fees, and then send a proposal.",
    "services": [{"key": "consultation", "name": "Consultation and advice"}, {"key": "registration_filing", "name": "Registrations and filings"}, {"key": "documentation", "name": "Documents and drafting"}, {"key": "retainer", "name": "Ongoing work (retainer)"}],
    "scoring_notes": "A good call understands the client's situation before quoting; explains scope, documents, timeline and fees, with government charges kept apart from ours; sets honest expectations about results we don't control; and ends with an agreed next step and date.",
    "key_terms": ["proposal", "scope of work", "professional fees", "timeline", "retainer", "GST"]
  }$j$::jsonb, $j$[
    {"key": "consultation", "label": "Consultation", "description": "Advice or an opinion on the client's situation.", "sort": 10},
    {"key": "registration_filing", "label": "Registration / filing", "description": "A registration, licence, application, return or other filing.", "sort": 20},
    {"key": "documentation", "label": "Documents / drafting", "description": "Preparing, reviewing or correcting documents.", "sort": 30},
    {"key": "retainer", "label": "Ongoing work", "description": "Monthly or yearly work, support or compliance.", "sort": 40}
  ]$j$::jsonb),
  ('clinic', 'Clinic', $j${
    "about": "We are a clinic. Patients call to book, move or cancel appointments, to ask about doctors, timings, treatments and charges, and for reports. The front desk helps them and books the visit.",
    "services": [{"key": "appointment", "name": "Appointments"}, {"key": "treatment", "name": "Treatments and procedures"}, {"key": "tests_reports", "name": "Tests and reports"}, {"key": "insurance_billing", "name": "Insurance and billing"}],
    "scoring_notes": "A good call is calm and kind; finds out what the patient needs and how urgent it is; gives timings and charges clearly; and ends with a booked visit or a clear next step. The front desk never gives a diagnosis or medical advice, and sends emergencies to emergency care at once.",
    "key_terms": ["appointment", "consultation fee", "follow-up visit", "report", "insurance", "cashless"]
  }$j$::jsonb, $j$[
    {"key": "appointment", "label": "Appointment", "description": "Booking, moving or cancelling a visit.", "sort": 10},
    {"key": "treatment", "label": "Treatment / procedure", "description": "Asking about a treatment or procedure, or its charges.", "sort": 20},
    {"key": "tests_reports", "label": "Tests / reports", "description": "Lab tests, scans or collecting reports.", "sort": 30},
    {"key": "insurance_billing", "label": "Insurance / billing", "description": "Insurance cover, bills, payments or refunds.", "sort": 40}
  ]$j$::jsonb)
)
insert into public.industry_templates (key, name, profile, tags)
select t.key, t.name, t.profile || jsonb_build_object('teams', teams.v, 'stages', stages.v),
  (select jsonb_agg(to_jsonb(s)) from shared_tags s) || (select jsonb_agg(x || '{"dimension": "service_line"}') from jsonb_array_elements(t.services) x)
from templates t, teams, stages
on conflict (key) do update set name = excluded.name, profile = excluded.profile, tags = excluded.tags;

commit;
