-- CallingFlow-only analytics table. This does not alter CRM tables.
create table if not exists public.telephony_call_analyses (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null unique references public.call_recordings(id) on delete cascade,
  transcript text,
  transcript_language text,
  transcript_status text not null default 'pending' check (transcript_status in ('pending','processing','completed','failed')),
  analysis_status text not null default 'pending' check (analysis_status in ('pending','processing','completed','failed')),
  analysis_error text,
  customer_name text,
  company_name text,
  phone_number text,
  product_requirement text,
  budget_range text,
  timeline_for_purchase text,
  decision_maker_status text,
  key_objections text,
  next_follow_up_date text,
  next_action_required text,
  summary text,
  sentiment text check (sentiment in ('positive','neutral','negative')),
  lead_score integer check (lead_score between 0 and 100),
  estimated_revenue numeric,
  revenue_category text check (revenue_category in ('high_potential','needs_followup','low_potential','no_conversation')),
  buying_signals jsonb,
  pain_points jsonb,
  competitor_mentions jsonb,
  compliance_or_risk_flags jsonb,
  call_quality_score integer check (call_quality_score between 0 and 100),
  analyzed_by text,
  analyzed_at timestamptz,
  processing_attempts integer not null default 0,
  next_attempt_at timestamptz,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists telephony_call_analyses_status_idx on public.telephony_call_analyses(analysis_status, next_attempt_at);
create index if not exists telephony_call_analyses_recording_idx on public.telephony_call_analyses(recording_id);
create index if not exists telephony_call_analyses_lead_idx on public.telephony_call_analyses(lead_score);
create index if not exists telephony_call_analyses_sentiment_idx on public.telephony_call_analyses(sentiment);
create index if not exists telephony_call_analyses_analyzed_at_idx on public.telephony_call_analyses(analyzed_at);

alter table public.telephony_call_analyses enable row level security;
grant select on public.telephony_call_analyses to anon, authenticated;
drop policy if exists telephony_call_analyses_read on public.telephony_call_analyses;
create policy telephony_call_analyses_read on public.telephony_call_analyses for select to anon, authenticated using (true);
