-- Testes manuais são envios reais, mas não consomem a ocorrência agendada do dia.
alter table public.internal_reminder_deliveries
  add column kind text not null default 'scheduled'
    check (kind in ('scheduled', 'test')),
  add column initiated_by uuid references public.profiles (id) on delete set null;

alter table public.internal_reminder_deliveries
  drop constraint internal_reminder_deliveries_reminder_id_local_date_key;

create unique index internal_reminder_deliveries_scheduled_uniq
  on public.internal_reminder_deliveries (reminder_id, local_date)
  where kind = 'scheduled';

create index internal_reminder_deliveries_tests_idx
  on public.internal_reminder_deliveries (reminder_id, claimed_at desc)
  where kind = 'test';
