-- Uma venda convertida guarda o vínculo mesmo após novas edições do projeto.
alter table public.site_leads
  add column converted_project_id uuid unique references public.projects(id) on delete restrict,
  add column first_daily_id uuid references public.daily_tasks(id) on delete set null,
  add column accepted_by uuid references public.profiles(id) on delete set null,
  add column accepted_at timestamptz;

create table public.project_reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  client_id uuid not null references public.clients(id) on delete restrict,
  version integer not null check (version > 0),
  title text not null,
  description text not null,
  link text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  decision text check (decision in ('approved','changes')),
  feedback text not null default '',
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  unique(project_id, version)
);
create index project_reviews_client on public.project_reviews(client_id, created_at desc);
create unique index project_reviews_open on public.project_reviews(project_id,client_id) where decision is null;
alter table public.project_reviews enable row level security;
