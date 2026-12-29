import { gestaoV2 } from '../../panel/gestao';
import { useDraftClose } from '../../panel/useDraftClose';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoaderCircle } from 'lucide-react';
import type { PostItColorKey, ProfileRow } from '../../../lib/supabase/database.types';
import type { BoardProject } from '../services/projectsService';
import * as service from '../services/projectsService';
import { projectFormSchema, collectAssigneeIds, type ProjectFormValues } from '../schemas';
import * as clientsService from '../../clients/clientsService';
import type { ClientWithTotals } from '../../../lib/supabase/database.types';
import { COMPANY_KEYS, COMPANY_LABELS } from '../companies';
import {
  formatCpfCnpj,
  formatCurrencyFromCents,
  formatPhoneNumber,
  normalizeEmailInput,
  parseCurrencyToCents,
} from '../../panel/format';
import { PostItColorPicker } from './PostItColorPicker';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useToast } from '../../panel/ToastContext';
import { useAuth } from '../../auth/AuthContext';
import * as finance from '../../finance/financeService';

interface ProjectFormModalProps {
  /** null → criação; projeto → edição (somente admin). */
  project: BoardProject | null;
  profiles: ProfileRow[];
  onClose(): void;
  /** Na criação, recebe o id do projeto novo. */
  onSaved(projectId?: string): void;
  focusMonthlyDescription?: boolean;
  /** Criação já preenchida (ex.: projeto aberto a partir de um Pix recebido). */
  initialValues?: Partial<ProjectFormValues>;
  /** Valor já recebido (ex.: Pix): mostra quanto falta enquanto o total é digitado. */
  alreadyPaidCents?: number;
}

export function ProjectFormModal({ project, profiles, onClose, onSaved, focusMonthlyDescription = false, initialValues, alreadyPaidCents }: ProjectFormModalProps) {
  const { toast } = useToast();
  const { profile: me } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const isEdit = project !== null;
  // O formulário só configura valor e vencimento. O estado da recorrência é
  // preservado em edições e passa a ser administrado exclusivamente no Financeiro.
  const [subscriptionIsActive, setSubscriptionIsActive] = useState(project?.subscription_active ?? false);
  const [subscriptionHostingStatus, setSubscriptionHostingStatus] = useState<string | null>(null);
  const [subscriptionBaseline, setSubscriptionBaseline] =
    useState<{
      amountCents: number;
      dueDay: number;
      billingType: 'UNDEFINED' | 'BOLETO' | 'CREDIT_CARD' | 'PIX';
      exists: boolean;
      hostingStatus: string | null;
      deliveryTriggered: boolean;
    } | null>(null);

  const activeProfiles = useMemo(() => profiles.filter((p) => p.active), [profiles]);

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    setFocus,
    setError,
    formState: { isDirty, errors, dirtyFields },
  } = useForm<ProjectFormValues>({
    resolver: zodResolver(projectFormSchema),
    defaultValues: isEdit
      ? {
          name: project.name,
          description: project.description,
          clientId: project.client_id ?? '',
          clientName: project.client_name,
          clientPhone: formatPhoneNumber(project.client_phone),
          clientEmail: normalizeEmailInput(project.client_email),
          clientCpfCnpj: '',
          company: project.company,
          value: project.value_cents > 0 ? formatCurrencyFromCents(project.value_cents) : '',
          monthlyFee: project.monthly_fee_cents > 0 ? formatCurrencyFromCents(project.monthly_fee_cents) : '',
          monthlyDescription: '',
          dueDay: project.due_day?.toString() ?? '',
          dueDate: project.due_date,
          colorKey: project.color_key,
          mainAssignee: project.lead_user_id ?? project.assignees[0]?.user_id ?? '',
          otherAssignees: project.assignees.map((a) => a.user_id)
            .filter((id) => id !== (project.lead_user_id ?? project.assignees[0]?.user_id)),
        }
      : {
          name: '',
          description: '',
          clientId: '',
          clientName: '',
          clientPhone: '',
          clientEmail: '',
          clientCpfCnpj: '',
          company: 'tenka',
          value: '',
          monthlyFee: '',
          monthlyDescription: '',
          dueDay: '',
          dueDate: '',
          colorKey: 'amarelo',
          mainAssignee: '',
          otherAssignees: [],
          ...initialValues,
        },
  });

  const mainAssignee = watch('mainAssignee');
  const clientId = watch('clientId');
  const monthlyFeeInput = watch('monthlyFee');
  const hasMonthlyFee = (parseCurrencyToCents(monthlyFeeInput) ?? 0) > 0;
  const monthlyDescription = watch('monthlyDescription');

  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    finance.fetchProjectFinance(project.id).then((detail) => {
      if (cancelled) return;
      setValue('clientCpfCnpj', formatCpfCnpj(detail.project.cpf_cnpj ?? ''));
      if (!detail.subscription) {
        setSubscriptionIsActive(false);
        setSubscriptionBaseline({
          amountCents: 0, dueDay: 0, billingType: 'UNDEFINED', exists: false,
          hostingStatus: null, deliveryTriggered: false,
        });
        return;
      }
      setValue('monthlyFee', formatCurrencyFromCents(detail.subscription.amount_cents));
      setValue('monthlyDescription', detail.subscription.service_name ?? '');
      setValue('dueDay', String(detail.subscription.due_day));
      setSubscriptionIsActive(detail.subscription.status === 'active');
      setSubscriptionHostingStatus(detail.subscription.hosting_status ?? 'legacy');
      setSubscriptionBaseline({
        amountCents: detail.subscription.amount_cents,
        dueDay: detail.subscription.due_day,
        billingType: detail.subscription.billing_type,
        exists: true,
        hostingStatus: detail.subscription.hosting_status ?? 'legacy',
        deliveryTriggered: Boolean(detail.subscription.delivery_triggered_at),
      });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [project, setValue]);

  useEffect(() => {
    if (focusMonthlyDescription && hasMonthlyFee) setFocus('monthlyDescription');
  }, [focusMonthlyDescription, hasMonthlyFee, setFocus]);

  // Clientes já cadastrados: escolher um evita criar contato duplicado, que é
  // exatamente o que a aba Clientes passou a corrigir.
  const [clients, setClients] = useState<ClientWithTotals[]>([]);
  useEffect(() => {
    clientsService
      .fetchClients()
      .then(setClients)
      .catch(() => setClients([]));
  }, []);
  // O select só aceita o cliente pré-escolhido depois que a lista chega; sem
  // reaplicar, ele fica vazio e salvar criaria um cliente duplicado.
  const presetClientId = initialValues?.clientId;
  useEffect(() => {
    if (presetClientId && clients.some((c) => c.id === presetClientId)) setValue('clientId', presetClientId);
  }, [clients, presetClientId, setValue]);

  // Ao escolher um cliente existente, preenchemos os dados atuais dele. Os
  // campos continuam editáveis: ao salvar, qualquer mudança é persistida no
  // cadastro central e o trigger do banco a replica para todos os projetos.
  const selecionado = clients.find((c) => c.id === clientId) ?? null;
  useEffect(() => {
    if (!selecionado) return;
    setValue('clientName', selecionado.name);
    setValue('clientPhone', formatPhoneNumber(selecionado.phone));
    setValue('clientEmail', normalizeEmailInput(selecionado.email));
    setValue('clientCpfCnpj', formatCpfCnpj(selecionado.cpf_cnpj ?? ''));
  }, [selecionado, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    const valueCents = values.value.trim() === '' ? 0 : parseCurrencyToCents(values.value) ?? 0;
    const monthlyFeeCents = values.monthlyFee.trim() === ''
      ? 0
      : parseCurrencyToCents(values.monthlyFee) ?? 0;
    if (!isEdit && monthlyFeeCents > 0 && !values.monthlyDescription.trim()) {
      setError('monthlyDescription', { message: 'Descreva o que será cobrado nesta mensalidade.' });
      setFocus('monthlyDescription');
      return;
    }
    setSubmitting(true);
    const clientPhone = formatPhoneNumber(values.clientPhone).trim();
    const clientEmail = normalizeEmailInput(values.clientEmail);
    const clientCpfCnpj = formatCpfCnpj(values.clientCpfCnpj).trim();
    const assigneeIds = collectAssigneeIds(values);

    try {
      let resolvedClientId = values.clientId || null;
      if (resolvedClientId && isEdit) {
        const clientChanged =
          !selecionado ||
          values.clientName.trim() !== selecionado.name ||
          clientPhone !== formatPhoneNumber(selecionado.phone) ||
          clientEmail !== normalizeEmailInput(selecionado.email) ||
          clientCpfCnpj !== formatCpfCnpj(selecionado.cpf_cnpj ?? '');
        if (clientChanged) {
          await clientsService.updateClient(resolvedClientId, {
            name: values.clientName.trim(),
            phone: clientPhone,
            email: clientEmail,
            cpf_cnpj: clientCpfCnpj,
          });
        }
      }

      let createdId: string | undefined;
      if (!isEdit) {
        // O backend cria o cliente novo e o projeto na mesma transação quando
        // `clientId` é nulo, evitando contato órfão se a criação falhar.
        createdId = await service.createProject({
          name: values.name,
          description: values.description,
          valueCents,
          monthlyFeeCents,
          monthlyDescription: values.monthlyDescription,
          subscriptionActive: false,
          dueDay: null,
          clientName: values.clientName,
          clientPhone,
          clientEmail,
          clientCpfCnpj,
          clientId: resolvedClientId,
          company: values.company,
          dueDate: values.dueDate,
          colorKey: values.colorKey as PostItColorKey,
          assigneeIds,
        });
        toast('success', `Projeto "${values.name}" criado na coluna Início.`);
      } else {
        const dueDay = Number(values.dueDay);
        const baselineDueDay = subscriptionBaseline?.dueDay ?? project.due_day;
        const dueDayChanged = monthlyFeeCents > 0
          && dueDay !== baselineDueDay;
        const atomicHostingEdit = Boolean(subscriptionBaseline?.exists
          && subscriptionBaseline.hostingStatus !== 'legacy'
          && !subscriptionBaseline.deliveryTriggered);
        await service.updateProject(project.id, {
          name: values.name,
          description: values.description,
          value_cents: valueCents,
          client_name: values.clientName,
          client_phone: clientPhone,
          client_email: clientEmail,
          client_id: resolvedClientId,
          company: values.company,
          due_date: values.dueDate,
          color_key: values.colorKey as PostItColorKey,
          ...(atomicHostingEdit ? {
            monthly_fee_cents: monthlyFeeCents,
            due_day: dueDay,
          } : {}),
          ...(monthlyFeeCents > 0 && dirtyFields.monthlyDescription
            ? { monthly_description: values.monthlyDescription } : {}),
        });
        const subscriptionChanged = !subscriptionBaseline
          || monthlyFeeCents !== subscriptionBaseline.amountCents
          || dueDay !== subscriptionBaseline.dueDay;
        if (!atomicHostingEdit && monthlyFeeCents > 0 && subscriptionChanged) {
          await finance.saveSubscription(project.id, {
            amountCents: monthlyFeeCents,
            dueDay,
            ...(dirtyFields.monthlyDescription ? { serviceName: values.monthlyDescription } : {}),
            // Editar valor/dia não muda o estado. Se já estava ativa, apenas
            // sincroniza a nova configuração para as cobranças futuras.
            activate: subscriptionIsActive,
            applyToCurrentPayment: false,
          });
        } else if (!atomicHostingEdit && monthlyFeeCents === 0
          && (subscriptionBaseline?.exists || project.monthly_fee_cents > 0)) {
          // Zerar o valor é como o admin remove a mensalidade. Antes isso não
          // fazia nada e a recorrência seguia cobrando no Asaas; agora o backend
          // desliga a assinatura e zera o valor do projeto.
          await finance.clearSubscription(project.id);
        }
        if (dueDayChanged && subscriptionBaseline?.billingType
          && subscriptionBaseline.billingType !== 'UNDEFINED') {
          await finance.configureProjectRecurringBilling(project.id, {
            dueDay,
            billingType: subscriptionBaseline.billingType,
          });
        }
        // Sincroniza responsáveis: adiciona novos, remove ausentes.
        const current = new Set(project.assignees.map((a) => a.user_id));
        const next = new Set(assigneeIds);
        for (const id of assigneeIds) {
          if (!current.has(id) && me) await service.addAssignee(project.id, id, me.id);
        }
        for (const id of current) {
          if (!next.has(id)) await service.removeAssignee(project.id, id);
        }
        // Principal é gravado à parte: trocar entre dois atribuídos não mexe na lista.
        const lead = values.mainAssignee || null;
        if (lead !== (project.lead_user_id ?? null)) await service.setProjectLead(project.id, lead);
        toast('success', 'Projeto atualizado.');
      }
      onSaved(createdId);
      onClose();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const friendly: Record<string, string> = {
        'asaas-nao-configurado': 'A integração com o Asaas ainda não está configurada.',
        'cliente-obrigatorio-para-ativacao': 'Selecione um cliente antes de ativar a assinatura.',
        'cpf-cnpj-obrigatorio-para-ativacao': 'Falta cadastrar o CPF/CNPJ para funcionar no Asaas.',
        'cobranca-atual-nao-sincronizada': 'A cobrança deste mês não está no Asaas e não pode ser alterada por aqui.',
        'competencia-ja-liquidada': 'A competência do próximo vencimento já consta como paga.',
        'hospedagem-ja-entregue': 'A hospedagem já entrou no fluxo de autorização e não pode mais ser alterada aqui.',
        'descricao-mensalidade-obrigatoria': 'Descreva o que será cobrado nesta mensalidade.',
      };
      toast(
        'error',
        friendly[code] ?? (code || 'Falha ao salvar o projeto. Tente novamente.'),
      );
    } finally {
      setSubmitting(false);
    }
  });

  const clientPhoneField = register('clientPhone', {
    onChange: (event: { target: HTMLInputElement }) => {
      event.target.value = formatPhoneNumber(event.target.value);
      setValue('clientPhone', event.target.value, { shouldDirty: true, shouldValidate: true });
    },
  });
  const clientEmailField = register('clientEmail', {
    onChange: (event: { target: HTMLInputElement }) => {
      event.target.value = normalizeEmailInput(event.target.value);
      setValue('clientEmail', event.target.value, { shouldDirty: true, shouldValidate: true });
    },
  });
  const clientCpfCnpjField = register('clientCpfCnpj', {
    onChange: (event: { target: HTMLInputElement }) => {
      event.target.value = formatCpfCnpj(event.target.value);
      setValue('clientCpfCnpj', event.target.value, { shouldDirty: true, shouldValidate: true });
    },
  });

  const { requestClose, prompt } = useDraftClose(isDirty, submitting, onClose);
  return (
    <>
    <PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} labelledBy="project-form-title" onClose={requestClose}>
      <form onSubmit={onSubmit} noValidate style={{ display: 'grid', gap: 20 }}>
        <div>
          <p className="panel-eyebrow" style={{ marginBottom: 8 }}>
            {gestaoV2 ? 'Projetos' : isEdit ? 'Editar projeto' : 'Novo projeto'}
          </p>
          <h2 id="project-form-title">
            {isEdit ? project.name : gestaoV2 ? 'Novo projeto' : 'Colar um novo post-it no mural'}
          </h2>
        </div>

        <div className="panel-field">
          <label htmlFor="project-name">Nome do projeto *</label>
          <input
            id="project-name"
            className="panel-input"
            maxLength={120}
            aria-invalid={Boolean(errors.name)}
            {...register('name')}
          />
          {errors.name && <p className="panel-field__error">{errors.name.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="project-company">Empresa *</label>
          <select
            id="project-company"
            className="panel-select"
            aria-invalid={Boolean(errors.company)}
            {...register('company')}
          >
            {COMPANY_KEYS.map((key) => (
              <option key={key} value={key}>
                {COMPANY_LABELS[key]}
              </option>
            ))}
          </select>
          {errors.company && <p className="panel-field__error">{errors.company.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="project-description">Descrição</label>
          <textarea
            id="project-description"
            className="panel-textarea"
            rows={3}
            {...register('description')}
          />
          {errors.description && (
            <p className="panel-field__error">{errors.description.message}</p>
          )}
        </div>

        {/* Cliente / Lead — grava a linha da aba Leads */}
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 16 }}>
          <legend
            className="panel-eyebrow"
            style={{ letterSpacing: '0.22em', fontSize: 10.5, marginBottom: 2 }}
          >
            Cliente
          </legend>

          <div className="panel-field">
            <label htmlFor="project-client-id">Cadastro</label>
            <select id="project-client-id" className="panel-select" {...register('clientId')}>
              <option value="">+ Novo cliente</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone ? ` · ${c.phone}` : ''}
                </option>
              ))}
            </select>
            <p className="panel-field__hint">
              {selecionado
                ? `Este projeto entra na ficha de ${selecionado.name}. Alterações abaixo atualizam o cadastro e todos os projetos desse cliente.`
                : 'Um cadastro novo será criado com os dados abaixo.'}
            </p>
          </div>

          <div className="panel-field">
            <label htmlFor="project-client-name">Nome do cliente *</label>
            <input
              id="project-client-name"
              className="panel-input"
              maxLength={120}
              aria-invalid={Boolean(errors.clientName)}
              {...register('clientName')}
            />
            {errors.clientName && <p className="panel-field__error">{errors.clientName.message}</p>}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 16,
            }}
          >
            <div className="panel-field">
              <label htmlFor="project-client-phone">Telefone</label>
              <input
                id="project-client-phone"
                className="panel-input"
                inputMode="tel"
                placeholder="(11) 90000-0000"
                aria-invalid={Boolean(errors.clientPhone)}
                {...clientPhoneField}
              />
              {errors.clientPhone && (
                <p className="panel-field__error">{errors.clientPhone.message}</p>
              )}
            </div>
            <div className="panel-field">
              <label htmlFor="project-client-email">E-mail</label>
              <input
                id="project-client-email"
                className="panel-input"
                inputMode="email"
                placeholder="cliente@email.com"
                aria-invalid={Boolean(errors.clientEmail)}
                {...clientEmailField}
              />
              {errors.clientEmail && (
                <p className="panel-field__error">{errors.clientEmail.message}</p>
              )}
            </div>
            <div className="panel-field">
              <label htmlFor="project-client-cpf-cnpj">CPF/CNPJ (opcional)</label>
              <input
                id="project-client-cpf-cnpj"
                className="panel-input"
                inputMode="numeric"
                placeholder="000.000.000-00"
                maxLength={20}
                aria-invalid={Boolean(errors.clientCpfCnpj)}
                {...clientCpfCnpjField}
              />
              {errors.clientCpfCnpj && (
                <p className="panel-field__error">{errors.clientCpfCnpj.message}</p>
              )}
            </div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--panel-text-faint)', marginTop: -4 }}>
            Informe ao menos telefone ou e-mail — vira uma linha na aba Leads.
          </p>
        </fieldset>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 16,
          }}
        >
          <div className="panel-field">
            <label htmlFor="project-value">Valor (R$)</label>
            <input
              id="project-value"
              className="panel-input"
              inputMode="decimal"
              placeholder="0,00"
              aria-invalid={Boolean(errors.value)}
              {...register('value')}
            />
            {errors.value && <p className="panel-field__error">{errors.value.message}</p>}
            {alreadyPaidCents !== undefined && (() => {
              const total = parseCurrencyToCents(watch('value') ?? '') ?? 0;
              return <small style={{ color: 'var(--panel-text-dim)' }}>
                Entrada paga: {formatCurrencyFromCents(Math.min(alreadyPaidCents, total || alreadyPaidCents))}
                {total > alreadyPaidCents ? ` · fica em aberto: ${formatCurrencyFromCents(total - alreadyPaidCents)}` : ''}
              </small>;
            })()}
          </div>

          <div className="panel-field">
            <label htmlFor="project-due">Data de entrega *</label>
            <input
              id="project-due"
              type="date"
              className="panel-input"
              aria-invalid={Boolean(errors.dueDate)}
              {...register('dueDate')}
            />
            {errors.dueDate && <p className="panel-field__error">{errors.dueDate.message}</p>}
          </div>
        </div>

        <section className="project-form__finance" aria-labelledby="project-subscription-title">
          <div className="project-form__finance-heading">
            <span id="project-subscription-title" className="panel-eyebrow">Mensalidade do projeto</span>
            <small>{isEdit ? 'Ajuste o contrato antes da entrega.' : 'A hospedagem fica contratada agora e só pede autorização na entrega.'}</small>
          </div>
          <div className="project-form__finance-grid">
            <div className="panel-field">
              <label htmlFor="project-monthly-fee">Valor mensal (R$)</label>
              <input id="project-monthly-fee" className="panel-input" inputMode="decimal"
                placeholder="0,00" aria-invalid={Boolean(errors.monthlyFee)} {...register('monthlyFee')} />
              {errors.monthlyFee && <p className="panel-field__error">{errors.monthlyFee.message}</p>}
            </div>
            {isEdit && <div className="panel-field">
              <label htmlFor="project-due-day">Dia do vencimento</label>
              <input id="project-due-day" className="panel-input" type="number" min={1} max={31}
                placeholder="10" aria-invalid={Boolean(errors.dueDay)} {...register('dueDay')} />
              {errors.dueDay && <p className="panel-field__error">{errors.dueDay.message}</p>}
            </div>}
          </div>
          {hasMonthlyFee && <div className={`panel-field${focusMonthlyDescription && !monthlyDescription?.trim() ? ' project-form__description-attention' : ''}`}>
            <label htmlFor="project-monthly-description">Descrição da mensalidade</label>
            <textarea id="project-monthly-description" className="panel-textarea" rows={2}
              maxLength={120} placeholder="Ex.: Hospedagem e manutenção mensal do site"
              aria-invalid={Boolean(errors.monthlyDescription)}
              {...register('monthlyDescription')} />
            <small>Identifica a cobrança e será usada no link de pagamento da Tenka.</small>
            {errors.monthlyDescription && <p className="panel-field__error">{errors.monthlyDescription.message}</p>}
          </div>}
          {hasMonthlyFee && !isEdit && (
            <p className="project-form__finance-notice" role="status">
              A hospedagem não será cobrada agora. Ao marcar o projeto como entregue, o painel gera um Checkout do Asaas para o cliente autorizar a recorrência. O primeiro vencimento fica para um mês depois da entrega real.
            </p>
          )}
          {hasMonthlyFee && isEdit && (
            <p className="project-form__finance-notice" role="status">
              {subscriptionHostingStatus && subscriptionHostingStatus !== 'legacy'
                ? 'A hospedagem está contratada. Valor e vencimento podem ser ajustados aqui até a entrega.'
                : subscriptionIsActive
                ? 'Esta mensalidade já está ativa. Para desativar ou reativar, use a área Financeiro.'
                : 'A mensalidade será salva como inativa. Para começar a cobrar, acesse Financeiro e clique em Ativar.'}
            </p>
          )}
        </section>

        <div className="panel-field">
          <label id="project-color-label">Cor do post-it *</label>
          <Controller
            control={control}
            name="colorKey"
            render={({ field }) => (
              <PostItColorPicker
                value={(field.value as PostItColorKey) ?? null}
                onChange={field.onChange}
              />
            )}
          />
          {errors.colorKey && <p className="panel-field__error">{errors.colorKey.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="project-main-assignee">Responsável principal</label>
          <select id="project-main-assignee" className="panel-select" {...register('mainAssignee')}>
            <option value="">— Sem responsável —</option>
            {activeProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="panel-field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend
            className="panel-eyebrow"
            style={{ letterSpacing: '0.22em', fontSize: 10.5, marginBottom: 8 }}
          >
            Outros responsáveis
          </legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {activeProfiles
              .filter((p) => p.id !== mainAssignee)
              .map((p) => (
                <label key={p.id} className="panel-checkbox">
                  <input type="checkbox" value={p.id} {...register('otherAssignees')} />
                  {p.name}
                </label>
              ))}
            {activeProfiles.length === 0 && (
              <p style={{ fontSize: 13, color: 'var(--panel-text-faint)' }}>
                Nenhum usuário ativo disponível.
              </p>
            )}
          </div>
        </fieldset>

        {!isEdit && (
          <p style={{ fontSize: 12.5, color: 'var(--panel-text-faint)' }}>
            O projeto entra automaticamente no fim da coluna <strong>Início</strong>.
          </p>
        )}

        <div className="draft-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={requestClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" className="panel-btn panel-btn--primary" disabled={submitting}>
            {submitting ? (
              <>
                <LoaderCircle
                  size={16}
                  aria-hidden="true"
                  style={{ animation: 'panel-spin 900ms linear infinite' }}
                />
                Salvando…
              </>
            ) : isEdit ? (
              'Salvar alterações'
            ) : (
              'Criar projeto'
            )}
          </button>
        </div>
      </form>
    </PanelOverlay>
    {prompt}
    </>
  );
}
