-- CallingFlow telephony-only lead and call-efficacy scoring fields.
-- Applied to Supabase project zdhhylubcwfycviccwdh.
-- Does not modify CRM tables.

alter table public.telephony_call_analyses add column if not exists buying_urgency text;
alter table public.telephony_call_analyses add column if not exists potential_revenue_band text;
alter table public.telephony_call_analyses add column if not exists lead_temperature text;
alter table public.telephony_call_analyses add column if not exists lead_score_reason text;
alter table public.telephony_call_analyses add column if not exists metric_evaluations jsonb;
alter table public.telephony_call_analyses add column if not exists efficacy_composite_score numeric;
alter table public.telephony_call_analyses add column if not exists mandatory_subscore numeric;
alter table public.telephony_call_analyses add column if not exists optional_subscore numeric;
alter table public.telephony_call_analyses add column if not exists penalty_applied numeric;
alter table public.telephony_call_analyses add column if not exists passed_gate boolean;
alter table public.telephony_call_analyses add column if not exists mandatory_all_hit boolean;
alter table public.telephony_call_analyses add column if not exists optional_hit_rate numeric;
alter table public.telephony_call_analyses add column if not exists negative_flag_count integer;
alter table public.telephony_call_analyses add column if not exists gate_reasoning text;
alter table public.telephony_call_analyses add column if not exists efficacy_status text;
alter table public.telephony_call_analyses add column if not exists coaching_summary text;
alter table public.telephony_call_analyses add column if not exists improvement_areas jsonb;
alter table public.telephony_call_analyses add column if not exists recommended_actionables jsonb;

create index if not exists telephony_call_analyses_lead_temperature_idx on public.telephony_call_analyses(lead_temperature, updated_at desc);
create index if not exists telephony_call_analyses_efficacy_idx on public.telephony_call_analyses(efficacy_composite_score desc, updated_at desc);
