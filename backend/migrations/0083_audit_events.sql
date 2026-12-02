-- Registro operacional: cada linha descreve uma mudança confirmada no banco.
-- IDs e nomes são snapshots; apagar o objeto original não apaga sua evidência.
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default clock_timestamp(),
  area text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  entity_label text not null default '',
  origin text not null check (origin in ('manual', 'system', 'integration', 'unknown')),
  actor_id uuid,
  actor_name text,
  responsible_id uuid,
  responsible_name text,
  status text not null check (status in ('success', 'failed', 'uncertain', 'skipped', 'pending')),
  quantity integer not null default 1,
  expected_quantity integer,
  correlation_id text,
  operation_key text,
  attempt integer,
  error_code text,
  metadata jsonb not null default '{}'::jsonb
);

create index audit_events_recent_idx on public.audit_events (occurred_at desc, id desc);
create index audit_events_area_recent_idx on public.audit_events (area, occurred_at desc, id desc);
create index audit_events_status_recent_idx on public.audit_events (status, occurred_at desc, id desc);
create index audit_events_entity_idx on public.audit_events (entity_type, entity_id, occurred_at desc);
create index audit_events_correlation_idx on public.audit_events (correlation_id, occurred_at desc)
  where correlation_id is not null;
create index audit_events_operation_idx on public.audit_events (operation_key, action, occurred_at desc)
  where operation_key is not null;

-- A aplicação só acrescenta eventos; correções são novas linhas, nunca reescritas.
create function public.audit_events_no_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Registros de auditoria não podem ser alterados ou removidos.';
end;
$$;
create trigger audit_events_no_mutation before update or delete on public.audit_events
  for each row execute function public.audit_events_no_mutation();

-- Captura após a operação: se a transação falhar, a linha de auditoria também cai.
-- Só campos seguros entram em metadata. Mensagens, telefones, tokens, URLs e payloads não entram.
create function public.audit_capture() returns trigger language plpgsql as $$
declare
  v_actor uuid := public.current_user_id();
  v_responsible uuid;
  v_area text;
  v_action text;
  v_entity_id uuid;
  v_label text := '';
  v_origin text;
  v_status text := 'success';
  v_correlation text;
  v_operation text;
  v_error text;
  v_attempt integer;
  v_metadata jsonb := '{}'::jsonb;
begin
  case tg_table_name
    when 'profiles' then
      if tg_op = 'UPDATE' and (new.name, new.role, new.active, new.client_id) is not distinct from
          (old.name, old.role, old.active, old.client_id) then return new; end if;
      v_area := 'configuracoes'; v_action := 'usuario_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('role', new.role, 'active', new.active); end if;
    when 'clients' then
      if tg_op = 'UPDATE' and (new.name, new.archived_at, new.email, new.phone) is not distinct from
          (old.name, old.archived_at, old.email, old.phone) then return new; end if;
      v_area := 'clientes'; v_action := 'cliente_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('archived', new.archived_at is not null); end if;
    when 'costs' then
      if tg_op = 'UPDATE' and (new.description, new.amount_cents, new.kind, new.incurred_on,
          new.active, new.project_id) is not distinct from
          (old.description, old.amount_cents, old.kind, old.incurred_on,
           old.active, old.project_id) then return new; end if;
      v_area := 'financeiro'; v_action := 'custo_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.description else new.description end;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      v_correlation := (case when tg_op = 'DELETE' then old.project_id else new.project_id end)::text;
    when 'internal_reminders' then
      if tg_op = 'UPDATE' and (new.name, new.cadence, new.weekdays, new.local_time,
          new.target_conversation_id, new.enabled) is not distinct from
          (old.name, old.cadence, old.weekdays, old.local_time,
           old.target_conversation_id, old.enabled) then return new; end if;
      v_area := 'configuracoes'; v_action := 'lembrete_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
      v_actor := coalesce(v_actor, case when tg_op = 'INSERT' then new.created_by
        when tg_op = 'UPDATE' then new.updated_by else null end);
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('cadence', new.cadence,
        'enabled', new.enabled); end if;
    when 'products' then
      if tg_op = 'INSERT' and not new.custom then return new; end if;
      if tg_op = 'UPDATE' and (not new.custom or (new.name, new.price_cents, new.kind,
          new.interval_months, new.active, new.description) is not distinct from
          (old.name, old.price_cents, old.kind, old.interval_months, old.active, old.description)) then return new; end if;
      if tg_op = 'DELETE' and not old.custom then return old; end if;
      v_area := 'loja'; v_action := lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
    when 'projects' then
      if tg_op = 'UPDATE' and (new.name, new.status, new.archived_at, new.finalized_at,
          new.due_date) is not distinct from
          (old.name, old.status, old.archived_at, old.finalized_at, old.due_date) then return new; end if;
      v_area := 'projetos'; v_action := lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
    when 'daily_task_series' then
      if tg_op = 'UPDATE' and (new.title, new.frequency, new.weekdays, new.month_day,
          new.starts_on, new.ends_on, new.start_time) is not distinct from
          (old.title, old.frequency, old.weekdays, old.month_day, old.starts_on,
           old.ends_on, old.start_time) then return new; end if;
      v_area := 'diarias'; v_action := 'series_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.title else new.title end;
      if tg_op <> 'DELETE' then v_responsible := new.assignee_id; end if;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
    when 'daily_tasks' then
      if tg_op = 'UPDATE' and (new.title, new.description, new.day, new.row_key,
          new.project_id, new.assignee_id, new.start_time, new.reminder_offsets,
          new.reminder_notify_assignee, new.reminder_groups,
          new.reminder_personal_user_id) is not distinct from
          (old.title, old.description, old.day, old.row_key, old.project_id,
           old.assignee_id, old.start_time, old.reminder_offsets,
           old.reminder_notify_assignee, old.reminder_groups,
           old.reminder_personal_user_id) then return new; end if;
      v_area := 'diarias'; v_action := lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.title else new.title end;
      v_responsible := case when tg_op = 'DELETE' then old.assignee_id else new.assignee_id end;
      if tg_op = 'INSERT' and new.series_id is not null then
        v_action := 'generated'; v_actor := null;
        v_correlation := coalesce(nullif(current_setting('app.audit_run_id', true), ''), new.series_id::text);
        v_operation := 'daily:' || new.series_id::text || ':' || new.series_day::text;
        v_metadata := jsonb_build_object('day', new.day, 'row', new.row_key,
          'seriesId', new.series_id);
      elsif tg_op = 'INSERT' then
        v_actor := coalesce(v_actor, new.created_by);
      end if;
      if v_action <> 'generated' then
        v_metadata := jsonb_build_object('day', case when tg_op = 'DELETE' then old.day else new.day end,
          'row', case when tg_op = 'DELETE' then old.row_key else new.row_key end);
      end if;
    when 'project_payments' then
      if tg_op = 'UPDATE' and (new.name, new.amount_cents, new.due_date, new.status,
          new.sync_status) is not distinct from
          (old.name, old.amount_cents, old.due_date, old.status, old.sync_status) then return new; end if;
      v_area := 'financeiro'; v_action := 'pendencia_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_label := case when tg_op = 'DELETE' then old.name else new.name end;
      v_correlation := (case when tg_op = 'DELETE' then old.project_id else new.project_id end)::text;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('businessStatus', new.status); end if;
    when 'client_billing_batches' then
      if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
      v_area := 'financeiro'; v_action := 'lote_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_correlation := (case when tg_op = 'DELETE' then old.client_id else new.client_id end)::text;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      if tg_op = 'INSERT' then
        v_correlation := coalesce(nullif(current_setting('app.audit_run_id', true), ''), v_correlation);
      end if;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('businessStatus', new.status); end if;
    when 'subscription_payments' then
      if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
      v_area := 'financeiro'; v_action := 'mensalidade_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_correlation := (case when tg_op = 'DELETE' then old.project_id else new.project_id end)::text;
      if tg_op <> 'DELETE' then
        v_metadata := jsonb_build_object('competence', new.competence, 'businessStatus', new.status);
        if tg_op = 'INSERT' then
          v_correlation := coalesce(nullif(current_setting('app.audit_run_id', true), ''), v_correlation);
          v_operation := 'monthly:' || new.project_id::text || ':' || new.competence::text
            || ':' || coalesce(new.client_service_id::text, new.subscription_id::text, 'project');
        end if;
      end if;
    when 'finance_client_links' then
      if tg_op = 'UPDATE' and (new.status, new.checkout_state, new.sent_at) is not distinct from
          (old.status, old.checkout_state, old.sent_at) then return new; end if;
      v_area := 'financeiro'; v_action := 'link_cobranca_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_correlation := (case when tg_op = 'DELETE' then old.client_id else new.client_id end)::text;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('businessStatus', new.status,
        'checkoutState', new.checkout_state); end if;
    when 'finance_project_payment_links' then
      v_area := 'financeiro'; v_action := 'link_cobranca_insert';
      v_entity_id := new.id; v_actor := coalesce(v_actor, new.created_by);
      v_correlation := new.project_payment_id::text;
    when 'finance_subscription_links' then
      if tg_op = 'UPDATE' and (new.method, new.checkout_state, new.revoked_at) is not distinct from
          (old.method, old.checkout_state, old.revoked_at) then return new; end if;
      v_area := 'financeiro'; v_action := 'link_assinatura_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_correlation := (case when tg_op = 'DELETE' then old.subscription_id else new.subscription_id end)::text;
      if tg_op = 'INSERT' then v_actor := coalesce(v_actor, new.created_by); end if;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('method', new.method,
        'checkoutState', new.checkout_state, 'revoked', new.revoked_at is not null); end if;
    when 'store_client_links' then
      if tg_op = 'UPDATE' and (new.token, new.revoked_at) is not distinct from
          (old.token, old.revoked_at) then return new; end if;
      v_area := 'loja'; v_action := 'link_cliente_' || lower(tg_op);
      v_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
      v_correlation := (case when tg_op = 'DELETE' then old.client_id else new.client_id end)::text;
      if tg_op <> 'DELETE' then v_metadata := jsonb_build_object('revoked', new.revoked_at is not null); end if;
    when 'internal_reminder_deliveries' then
      if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
      v_area := 'whatsapp'; v_action := case when tg_op = 'INSERT' then 'reminder_attempt' else 'reminder_result' end;
      v_entity_id := new.id; v_label := new.reminder_name;
      v_actor := case when new.kind = 'test' then new.initiated_by else null end;
      v_correlation := new.reminder_id::text;
      v_operation := case when new.kind = 'scheduled' then
        'internal-reminder:' || coalesce(new.reminder_id::text, new.id::text) || ':' || new.local_date::text
        else 'internal-reminder-test:' || new.id::text end;
      v_status := case new.status when 'preparing' then 'pending' when 'sent' then 'success'
        when 'failed' then 'failed' else 'uncertain' end;
      v_error := new.error_code;
      v_metadata := jsonb_build_object('kind', new.kind, 'localDate', new.local_date,
        'group', left(new.group_name, 120));
    when 'daily_task_reminders' then
      if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
      v_area := 'whatsapp'; v_action := case when tg_op = 'INSERT' then 'daily_reminder_attempt' else 'daily_reminder_result' end;
      v_entity_id := new.id; v_responsible := new.user_id;
      v_correlation := new.task_id::text;
      v_operation := 'daily-reminder:' || new.task_id::text || ':' || new.offset_minutes::text
        || ':' || new.due_at::text || ':' || encode(digest(new.target, 'sha256'), 'hex');
      v_status := case new.status when 'preparing' then 'pending' when 'sent' then 'success'
        when 'failed' then 'failed' else 'uncertain' end;
      v_error := new.error_code;
      v_metadata := jsonb_build_object('offsetMinutes', new.offset_minutes,
        'target', case when new.target = 'pessoal' then 'pessoal' else 'grupo' end,
        'group', left(coalesce(new.group_name, ''), 120));
    when 'personal_report_deliveries' then
      if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
      v_area := 'whatsapp'; v_action := case when tg_op = 'INSERT' then 'personal_report_attempt'
        else 'personal_report_result' end;
      v_entity_id := new.id; v_responsible := new.user_id;
      v_correlation := new.user_id::text;
      v_operation := 'personal-report:' || new.user_id::text || ':' || new.local_date::text
        || ':' || new.local_time::text;
      v_status := case new.status when 'preparing' then 'pending' when 'sent' then 'success'
        when 'failed' then 'failed' else 'uncertain' end;
      v_error := new.error_code;
      v_metadata := jsonb_build_object('localDate', new.local_date);
    when 'asaas_operations' then
      if tg_op = 'UPDATE' and (new.status, new.attempts) is not distinct from
          (old.status, old.attempts) then return new; end if;
      v_area := 'financeiro'; v_action := 'provider_operation';
      v_entity_id := new.id; v_correlation := new.project_id::text;
      v_operation := 'asaas:' || encode(digest(new.operation_key, 'sha256'), 'hex');
      v_status := case new.status when 'succeeded' then 'success' when 'failed' then 'failed'
        when 'uncertain' then 'uncertain' else 'pending' end;
      v_attempt := new.attempts;
      v_error := case when new.status in ('failed', 'uncertain') then 'provider-operation-' || new.status end;
      v_metadata := jsonb_build_object('kind', new.kind, 'providerStatus', new.status);
    when 'wa_messages' then
      if new.direction <> 'out' then return new; end if;
      v_area := 'atendimento'; v_action := 'message_recorded';
      v_entity_id := new.id; v_actor := new.author_user_id;
      v_correlation := new.conversation_id::text;
      v_status := case when new.error is null and new.wa_message_id is not null then 'success'
        when new.error is not null then 'failed' else 'uncertain' end;
      v_metadata := jsonb_build_object('mediaType', new.media_type);
    else
      raise exception 'Fonte de auditoria não mapeada: %', tg_table_name;
  end case;

  v_origin := case when v_actor is not null then 'manual'
    when nullif(current_setting('app.audit_run_id', true), '') is not null then 'system'
    when tg_table_name = 'daily_tasks' and v_action = 'generated' then 'system'
    when tg_table_name in ('internal_reminder_deliveries', 'daily_task_reminders',
      'personal_report_deliveries', 'asaas_operations') then 'system'
    else 'unknown' end;
  insert into public.audit_events(area, action, entity_type, entity_id, entity_label,
    origin, actor_id, actor_name, responsible_id, responsible_name, status,
    correlation_id, operation_key, attempt, error_code, metadata)
  values (v_area, v_action, tg_table_name, v_entity_id, left(v_label, 160),
    v_origin, v_actor, (select name from public.profiles where id = v_actor),
    v_responsible, (select name from public.profiles where id = v_responsible),
    v_status, v_correlation, v_operation, v_attempt, v_error, v_metadata);
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger audit_products after insert or update or delete on public.products
  for each row execute function public.audit_capture();
create trigger audit_profiles after insert or update or delete on public.profiles
  for each row execute function public.audit_capture();
create trigger audit_clients after insert or update or delete on public.clients
  for each row execute function public.audit_capture();
create trigger audit_costs after insert or update or delete on public.costs
  for each row execute function public.audit_capture();
create trigger audit_internal_reminders after insert or update or delete on public.internal_reminders
  for each row execute function public.audit_capture();
create trigger audit_projects after insert or update or delete on public.projects
  for each row execute function public.audit_capture();
create trigger audit_daily_task_series after insert or update or delete on public.daily_task_series
  for each row execute function public.audit_capture();
create trigger audit_daily_tasks after insert or update or delete on public.daily_tasks
  for each row execute function public.audit_capture();
create trigger audit_project_payments after insert or update or delete on public.project_payments
  for each row execute function public.audit_capture();
create trigger audit_client_billing_batches after insert or update or delete on public.client_billing_batches
  for each row execute function public.audit_capture();
create trigger audit_subscription_payments after insert or update or delete on public.subscription_payments
  for each row execute function public.audit_capture();
create trigger audit_finance_client_links after insert or update or delete on public.finance_client_links
  for each row execute function public.audit_capture();
create trigger audit_finance_project_payment_links after insert on public.finance_project_payment_links
  for each row execute function public.audit_capture();
create trigger audit_finance_subscription_links after insert or update or delete on public.finance_subscription_links
  for each row execute function public.audit_capture();
create trigger audit_store_client_links after insert or update or delete on public.store_client_links
  for each row execute function public.audit_capture();
create trigger audit_internal_reminder_deliveries after insert or update on public.internal_reminder_deliveries
  for each row execute function public.audit_capture();
create trigger audit_daily_task_reminders after insert or update on public.daily_task_reminders
  for each row execute function public.audit_capture();
create trigger audit_personal_report_deliveries after insert or update on public.personal_report_deliveries
  for each row execute function public.audit_capture();
create trigger audit_asaas_operations after insert or update on public.asaas_operations
  for each row execute function public.audit_capture();
create trigger audit_wa_messages after insert on public.wa_messages
  for each row execute function public.audit_capture();
