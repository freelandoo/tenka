-- O offer conta a tentativa; os demais eventos da mesma chamada atualizam o registro.
alter table public.wa_sales_calls
  add column last_status text not null default 'offer',
  add column last_event_at timestamptz;

update public.wa_sales_calls set last_event_at = started_at where last_event_at is null;
alter table public.wa_sales_calls alter column last_event_at set not null;
