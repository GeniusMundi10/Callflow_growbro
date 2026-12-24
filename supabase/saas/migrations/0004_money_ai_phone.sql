-- Plans and billing, AI usage and profile, the client's own phone provider, industry templates.
begin;

create table public.plans (
  id text primary key,
  name text not null,
  price_paise bigint not null check (price_paise >= 0),
  included_minutes integer not null default 0 check (included_minutes >= 0),
  overage_paise bigint not null default 0 check (overage_paise >= 0),
  modules text[] not null default '{}' check (modules <@ array['ai_insights', 'minutes', 'crm', 'browser_calling']),
  active boolean not null default true,
  sort integer not null default 0
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  plan_id text not null references public.plans,
  seats integer not null check (seats > 0),
  -- created: waiting for its first payment, or for the current one to run out.
  status text not null default 'created' check (status in ('created', 'trialing', 'active', 'past_due', 'cancelled')),
  razorpay_subscription_id text unique,
  period_start timestamptz,
  period_end timestamptz,
  payment_method text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_company on public.subscriptions (company_id, created_at desc);
create unique index subscriptions_one_current on public.subscriptions (company_id) where status in ('trialing', 'active', 'past_due');

create table public.billing_events (
  id text primary key,  -- Razorpay's event id: the same webhook twice is one row
  company_id uuid references public.companies on delete cascade,  -- empty until matched
  type text not null,
  payload jsonb not null default '{}',
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);
create index billing_events_company on public.billing_events (company_id, received_at desc);

create table public.usage_events (
  id bigint generated always as identity primary key,
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  kind text not null,        -- 'transcription' (unit 'minute') is the one that uses up the plan's minutes
  source_key text not null,  -- what it was for, e.g. the recording and job: a retry can't be billed twice
  quantity numeric not null check (quantity >= 0),
  unit text not null,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now(),
  unique (company_id, kind, source_key)
);
create index usage_events_period on public.usage_events (company_id, kind, created_at);

create table public.industry_templates (
  key text primary key check (key ~ '^[a-z0-9_]+$'),
  name text not null,
  profile jsonb not null,  -- {about, services, scoring_notes, key_terms, teams, stages}
  tags jsonb not null      -- [{dimension, key, label, description, sort}]
);

create table public.company_ai_profile (
  company_id uuid primary key default public.my_company() references public.companies on delete cascade,
  about text not null default '',
  services jsonb not null default '[]',
  scoring_notes text not null default '',
  key_terms text[] not null default '{}',
  template_key text references public.industry_templates on delete set null,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  approved_by uuid,
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);

create function public.profile_before_save() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  -- Who approved it is the person signed in, not what the request says.
  if new.status = 'approved' then
    new.approved_by := coalesce(auth.uid(), new.approved_by);
    new.approved_at := now();
  else
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;
create trigger profile_before_save before insert or update on public.company_ai_profile for each row execute function public.profile_before_save();

create table public.company_phone (
  company_id uuid primary key default public.my_company() references public.companies on delete cascade,
  provider text not null default 'none' check (provider in ('none', 'plivo', 'asterisk')),
  status text not null default 'not_connected' check (status in ('not_connected', 'kyc_pending', 'connected', 'ready', 'error')),
  auth_id text,
  application_id text,
  last_checked_at timestamptz,
  last_error text,
  settings jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.phone_endpoints (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies on delete cascade,
  agent_id uuid not null,
  username text not null,
  provider_endpoint_id text,
  created_at timestamptz not null default now(),
  unique (company_id, agent_id),
  unique (company_id, username),
  foreign key (company_id, agent_id) references public.sales_agents (company_id, id) on delete cascade
);

create trigger touch_updated_at before update on public.subscriptions for each row execute function public.touch_updated_at();
create trigger touch_updated_at before update on public.company_phone for each row execute function public.touch_updated_at();

commit;
