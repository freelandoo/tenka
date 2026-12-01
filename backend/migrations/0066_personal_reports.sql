-- Preferências individuais, separadas dos lembretes administrativos enviados a grupos.
create table public.personal_report_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  phone text check (phone is null or phone ~ '^55[1-9][0-9]{9,10}$'),
  verified_at timestamptz,
  verification_hash text,
  verification_expires_at timestamptz,
  verification_sent_at timestamptz,
  verification_attempts smallint not null default 0,
  enabled boolean not null default false,
  local_times time without time zone[] not null default array['08:00'::time],
  effective_at timestamptz,
  last_test_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint personal_report_settings_times check (cardinality(local_times) between 1 and 3),
  constraint personal_report_settings_enabled check (
    not enabled or (phone is not null and verified_at is not null and effective_at is not null)
  )
);

create index personal_report_settings_enabled_idx on public.personal_report_settings (user_id)
  where enabled;

create table public.personal_report_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  local_date date not null,
  local_time time without time zone not null,
  phone text not null,
  status text not null default 'preparing'
    check (status in ('preparing', 'sent', 'failed', 'uncertain')),
  error_code text,
  claimed_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (user_id, local_date, local_time)
);

create index personal_report_deliveries_claimed_idx on public.personal_report_deliveries (claimed_at)
  where status = 'preparing';
