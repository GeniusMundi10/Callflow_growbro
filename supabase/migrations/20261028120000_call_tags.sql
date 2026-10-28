-- Call tags: a fixed vocabulary (call_tag_defs) and the tags on each recording (call_tags).
-- The AI writes source='ai' rows. A person's edit writes source='manual' rows for a dimension, which then replace the AI's
-- rows for that dimension in call_tags_effective; the AI rows are kept so the AI's error rate can be measured.
-- Reads match telephony_call_analyses (anon + authenticated); all writes go through the API (service role).

create table if not exists public.call_tag_defs (
  dimension text not null check (dimension in ('call_type', 'service_line', 'objection', 'next_step')),
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  description text not null default '',
  sort integer not null default 0,
  active boolean not null default true,
  primary key (dimension, key)
);

create table if not exists public.call_tags (
  recording_id uuid not null references public.call_recordings(id) on delete cascade,
  dimension text not null,
  tag_key text not null,
  source text not null check (source in ('ai', 'manual')),
  confidence real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  note text,                      -- for the 'other' bucket: what the AI actually heard (vocabulary review)
  set_by text,                    -- manual edits: the editor's email
  set_at timestamptz not null default now(),
  primary key (recording_id, dimension, tag_key, source),
  foreign key (dimension, tag_key) references public.call_tag_defs (dimension, key)
);

create index if not exists call_tags_by_tag on public.call_tags (dimension, tag_key);
create index if not exists call_tags_by_recording on public.call_tags (recording_id);

-- What the app shows and counts: a manual edit of a dimension replaces the AI's tags for that dimension.
create or replace view public.call_tags_effective with (security_invoker = true) as
select t.* from public.call_tags t
where t.source = 'manual'
   or not exists (select 1 from public.call_tags m where m.recording_id = t.recording_id and m.dimension = t.dimension and m.source = 'manual');

alter table public.call_tag_defs enable row level security;
alter table public.call_tags enable row level security;
drop policy if exists call_tag_defs_read on public.call_tag_defs;
create policy call_tag_defs_read on public.call_tag_defs for select to anon, authenticated using (true);
drop policy if exists call_tags_read on public.call_tags;
create policy call_tags_read on public.call_tags for select to anon, authenticated using (true);
grant select on public.call_tag_defs, public.call_tags, public.call_tags_effective to anon, authenticated;

insert into public.call_tag_defs (dimension, key, label, description, sort) values
  ('call_type', 'new_enquiry',       'New enquiry',        'A prospect asking about a service for the first time.', 10),
  ('call_type', 'follow_up',         'Follow-up',          'A call about an earlier conversation, quote or promise.', 20),
  ('call_type', 'existing_client',   'Existing client',    'Service or operations call with a client who has already bought (documents, portal access, status).', 30),
  ('call_type', 'price_negotiation', 'Price negotiation',  'Fees, quotation or discount is the main subject.', 40),
  ('call_type', 'wrong_number',      'Wrong number',       'Not a prospect or client; wrong number or unrelated.', 50),
  ('call_type', 'voicemail_silent',  'Voicemail / silent', 'Voicemail, silence, noise only, or hang-up before any exchange.', 60),
  ('call_type', 'internal',          'Internal',           'Between ELT team members.', 70),
  ('service_line', 'fssai',            'FSSAI',                     'FSSAI licence or registration, food safety.', 10),
  ('service_line', 'medical_device',   'Medical device',            'CDSCO, MD-5/9/14/15/42 and other medical-device licences and registrations.', 20),
  ('service_line', 'cosmetics',        'Cosmetics',                 'Cosmetic manufacturing, import or loan licence.', 30),
  ('service_line', 'bis',              'BIS',                       'BIS / ISI / CRS registration.', 40),
  ('service_line', 'import_iec',       'Import / IEC',              'Import export code and import permissions.', 50),
  ('service_line', 'legal_metrology',  'Legal Metrology',           'Packer, importer, dealer registration, packaged commodity rules.', 60),
  ('service_line', 'gst_company',      'GST / company',             'GST, company or LLP registration, trademark, virtual office.', 70),
  ('service_line', 'drug_wholesale',   'Drug / wholesale licence',  'Drug, wholesale and retail pharma licences.', 80),
  ('service_line', 'ayush',            'Ayush',                     'Ayush / Ayurvedic / herbal product licences.', 90),
  ('service_line', 'iso_cert',         'ISO / certification',        'ISO, GMP, HACCP and other certifications.', 100),
  ('service_line', 'epr',              'EPR',                       'EPR, plastic and e-waste.', 110),
  ('service_line', 'label_artwork',    'Label / artwork',           'Label and packaging artwork compliance.', 120),
  ('service_line', 'other',            'Other',                     'Anything else; the AI writes what it heard in the tag note.', 900),
  ('objection', 'none',                 'No objection',             'No objection was raised.', 10),
  ('objection', 'price_high',           'Price too high',           'Fees or quote seen as too high.', 20),
  ('objection', 'cheaper_option',       'Cheaper option found',     'The customer has or is looking at a cheaper provider.', 30),
  ('objection', 'eligibility',          'Eligibility / qualification', 'Customer unsure they qualify (qualification, eligibility, category).', 40),
  ('objection', 'documents_premises',   'Documents / premises',     'Missing documents, premises or setup requirements.', 50),
  ('objection', 'needs_time',           'Needs time',               'Not now; will decide later or discuss internally.', 60),
  ('objection', 'other_consultant',     'Using another consultant', 'Already working with another consultant.', 70),
  ('objection', 'other',                'Other objection',          'Any other objection; the AI writes it in the tag note.', 900),
  ('next_step', 'callback',      'Callback',                'A callback was requested or promised.', 10),
  ('next_step', 'send_details',  'Send details',            'Send details or documents by WhatsApp or email.', 20),
  ('next_step', 'quotation',     'Send quotation',          'A quotation or itemised fees were promised.', 30),
  ('next_step', 'meeting',       'Meeting',                 'A meeting or demo was agreed.', 40),
  ('next_step', 'no_followup',   'No follow-up',            'No follow-up needed or the customer declined.', 50)
on conflict (dimension, key) do nothing;
