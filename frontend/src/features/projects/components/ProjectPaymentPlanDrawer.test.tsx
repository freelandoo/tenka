import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as finance from '../../finance/financeService';
import { ProjectPaymentPlanDrawer } from './ProjectPaymentPlanDrawer';

vi.mock('../../finance/financeService', () => ({
  fetchProjectFinance: vi.fn(),
  savePaymentPlan: vi.fn(),
  savePaymentPlanDraft: vi.fn(),
}));
const toast = vi.fn();
vi.mock('../../panel/ToastContext', () => ({ useToast: () => ({ toast }) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(finance.savePaymentPlan).mockResolvedValue({ ok: true, queuedCount: 0, billingIssues: [] });
  vi.mocked(finance.savePaymentPlanDraft).mockResolvedValue({
    saved: true, updatedAt: '2026-09-09T12:00:00.000Z',
  });
  vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
    configured: true,
    environment: 'sandbox',
    project: { id: 'project-1', name: 'Site Braslar', value_cents: 250000 } as finance.ProjectFinance['project'],
    subscription: null,
    projectPayments: [],
    subscriptionPayments: [],
    paymentPlanDraft: null,
  });
});

describe('ProjectPaymentPlanDrawer', () => {
  it('abrir o atalho e fechar sem editar não acrescenta uma etapa ao rascunho', async () => {
    const project = { id: 'project-1', name: 'Projeto', value_cents: 250000 };
    const onClose = vi.fn();
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'sandbox', project: project as finance.ProjectFinance['project'],
      subscription: null, projectPayments: [], subscriptionPayments: [],
      paymentPlanDraft: { updatedAt: '2026-09-09T12:00:00.000Z', payments: [{
        name: 'Sinal', description: '', amountCents: 50000, dueDate: null, kind: 'stage',
        installmentGroupId: null, installmentNumber: null, installmentCount: null, groupLabel: '',
      }] },
    });
    render(<ProjectPaymentPlanDrawer project={project} appendStage
      onBack={vi.fn()} onClose={onClose} onSaved={vi.fn()} />);
    expect(await screen.findByDisplayValue('Etapa 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(finance.savePaymentPlanDraft).not.toHaveBeenCalled();
  });

  it('cria uma divisão rápida que fecha o total e aceita etapas sem data', async () => {
    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Site Braslar', value_cents: 250000 }}
        appendStage
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByDisplayValue('Entrada')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Etapa 2')).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('1250,00')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Salvar rascunho' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Salvar e ativar' })).toBeEnabled();
    expect(screen.getByLabelText('Vencimento da etapa 1')).toHaveValue('');
    expect(screen.getByLabelText('Vencimento da etapa 2')).toHaveValue('');
  });

  it('permite acrescentar etapa, mas bloqueia uma soma acima do valor do projeto', async () => {
    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Site Braslar', value_cents: 250000 }}
        appendStage
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar etapa' }));
    fireEvent.change(screen.getByLabelText('Valor da etapa 3'), { target: { value: '1,00' } });

    expect(screen.getByText('Valor excedido')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar e ativar' })).toBeDisabled();
  });

  it('previsualiza parcelas e salva o rascunho automaticamente ao sair', async () => {
    const onClose = vi.fn();
    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Site Braslar', value_cents: 250000 }}
        onBack={vi.fn()}
        onClose={onClose}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Parcelar restante/ }));
    fireEvent.change(screen.getByLabelText('Quantidade de parcelas'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Primeiro vencimento'), { target: { value: '2026-10-20' } });

    expect(screen.getAllByText('R$ 833,33')).toHaveLength(2);
    expect(screen.getByText('R$ 833,34')).toBeInTheDocument();
    expect(screen.getByText('20/12/2026')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Adicionar parcelas' }));
    expect(finance.savePaymentPlan).not.toHaveBeenCalled();
    expect(screen.getAllByDisplayValue('833,33')).toHaveLength(2);
    expect(screen.getByDisplayValue('833,34')).toBeInTheDocument();
    expect(screen.getByText('Restante a combinar').parentElement).toHaveTextContent('R$ 0,00');

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(finance.savePaymentPlanDraft).toHaveBeenCalledWith(
      'project-1', expect.arrayContaining([
        expect.objectContaining({
          kind: 'installment', installmentNumber: 1, installmentCount: 3,
          amountCents: 83333, dueDate: '2026-10-20', groupLabel: 'Restante',
        }),
      ]),
    ));
    expect(finance.savePaymentPlan).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('desconta uma entrada existente e parcela somente o restante', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true,
      environment: 'sandbox',
      project: { id: 'project-1', name: 'Coliseu CRM', value_cents: 1_000_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1', name: 'Entrada',
        description: '', amount_cents: 200_000, due_date: null, paid_at: null, status: 'draft',
        position: 0, notes: '', receipt_url: '', kind: 'stage', installment_group_id: null,
        installment_number: null, installment_count: null, group_label: '', asaas_payment_id: null,
        external_reference: null, payment_url: '', bank_slip_url: '', pix_payload: '',
        billing_type: 'UNDEFINED', provider_status: null, sync_status: 'local', sync_error: null,
        payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [],
      paymentPlanDraft: null,
    });

    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Coliseu CRM', value_cents: 1_000_000 }}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByRole('button', { name: /Parcelar restante/ }))
      .toHaveTextContent('R$ 8.000,00');
    fireEvent.click(screen.getByRole('button', { name: /Parcelar restante/ }));
    fireEvent.change(screen.getByLabelText('Quantidade de parcelas'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Primeiro vencimento'), { target: { value: '2026-10-20' } });

    expect(within(screen.getByRole('list')).getAllByText('R$ 2.000,00')).toHaveLength(4);
    expect(screen.getByText('20/01/2027')).toBeInTheDocument();
  });

  it('ativa um plano parcial e deixa o restante para combinar depois', async () => {
    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Ricardo Fogões', value_cents: 100_000 }}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar etapa' }));
    fireEvent.change(screen.getByLabelText('Nome da etapa 1'), { target: { value: 'Entrada' } });
    fireEvent.change(screen.getByLabelText('Valor da etapa 1'), { target: { value: '200,00' } });

    expect(screen.getByText('Restante a combinar').parentElement).toHaveTextContent('R$ 800,00');
    expect(screen.getByRole('button', { name: 'Salvar e ativar' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e ativar' }));

    await waitFor(() => expect(finance.savePaymentPlan).toHaveBeenCalledWith('project-1', {
      status: 'active',
      payments: [expect.objectContaining({
        name: 'Entrada',
        amountCents: 20_000,
        dueDate: null,
      })],
    }));
  });

  it('permite criar uma etapa já paga e envia a baixa junto com o plano', async () => {
    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'GS Refrigeração', value_cents: 100_000 }}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar etapa' }));
    fireEvent.change(screen.getByLabelText('Nome da etapa 1'), { target: { value: 'Bônus' } });
    fireEvent.change(screen.getByLabelText('Valor da etapa 1'), { target: { value: '300,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar etapa 1 como já paga' }));

    expect(screen.getByRole('button', { name: 'Desmarcar etapa 1 como já paga' }))
      .toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e ativar' }));

    await waitFor(() => expect(finance.savePaymentPlan).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        payments: [expect.objectContaining({
          name: 'Bônus', amountCents: 30_000, paid: true,
        })],
      }),
    ));
  });

  it('trava uma etapa paga existente e permite adicionar a próxima pelo mesmo plano', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true,
      environment: 'sandbox',
      project: { id: 'project-1', name: 'GS Refrigeração', value_cents: 100_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1', name: 'Bônus',
        description: '', amount_cents: 30_000, due_date: null, paid_at: '2026-11-11T12:00:00.000Z',
        status: 'paid', position: 0, notes: '', receipt_url: '', kind: 'stage',
        installment_group_id: null, installment_number: null, installment_count: null,
        group_label: '', asaas_payment_id: null, external_reference: null, payment_url: '',
        bank_slip_url: '', pix_payload: '', billing_type: 'UNDEFINED', provider_status: null,
        sync_status: 'local', sync_error: null, payment_date: '2026-11-11', provider_event_at: null,
      }],
      subscriptionPayments: [],
      paymentPlanDraft: null,
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'GS Refrigeração', value_cents: 100_000 }}
      appendStage
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByLabelText('Nome da etapa 1')).toBeDisabled();
    expect(screen.getByLabelText('Valor da etapa 1')).toBeDisabled();
    expect(screen.getByLabelText('Vencimento da etapa 1')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'etapa 1 paga' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remover etapa 1' })).toBeDisabled();
    expect(screen.getByLabelText('Nome da etapa 2')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Marcar etapa 2 como já paga' })).toBeEnabled();
  });

  it('preserva entrada parcial existente ao adicionar outra etapa', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true,
      environment: 'sandbox',
      project: { id: 'project-1', name: 'Ricardo Fogões', value_cents: 100_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1', name: 'Entrada',
        description: '', amount_cents: 20_000, due_date: null, paid_at: null, status: 'pending',
        position: 0, notes: '', receipt_url: '', kind: 'stage', installment_group_id: null,
        installment_number: null, installment_count: null, group_label: '', asaas_payment_id: null,
        external_reference: null, payment_url: '', bank_slip_url: '', pix_payload: '',
        billing_type: 'UNDEFINED', provider_status: null, sync_status: 'local',
        sync_error: null, payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [],
      paymentPlanDraft: null,
    });

    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Ricardo Fogões', value_cents: 100_000 }}
        appendStage
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByLabelText('Nome da etapa 1')).toHaveValue('Entrada');
    expect(screen.getByLabelText('Valor da etapa 1')).toHaveValue('200,00');
    expect(screen.getByLabelText('Nome da etapa 2')).toHaveValue('Etapa 2');
    expect(screen.getByLabelText('Valor da etapa 2')).toHaveValue('');
    expect(screen.getByText('Restante a combinar').parentElement).toHaveTextContent('R$ 800,00');
  });

  it('permite corrigir entrada com falha antes de criar a cobrança no Asaas', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true,
      environment: 'sandbox',
      project: { id: 'project-1', name: 'Ricardo Fogões', value_cents: 100_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1', name: 'Entrada',
        description: '', amount_cents: 10_000, due_date: null, paid_at: null, status: 'pending',
        position: 0, notes: '', receipt_url: '', kind: 'stage', installment_group_id: null,
        installment_number: null, installment_count: null, group_label: '', asaas_payment_id: null,
        external_reference: null, payment_url: '', bank_slip_url: '', pix_payload: '',
        billing_type: 'UNDEFINED', provider_status: null, sync_status: 'failed',
        sync_error: 'CPF/CNPJ ausente', payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [],
      paymentPlanDraft: null,
    });

    render(
      <ProjectPaymentPlanDrawer
        project={{ id: 'project-1', name: 'Ricardo Fogões', value_cents: 100_000 }}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const amount = await screen.findByLabelText('Valor da etapa 1');
    expect(screen.getByLabelText('Nome da etapa 1')).not.toBeDisabled();
    expect(amount).not.toBeDisabled();
    expect(screen.getByLabelText('Vencimento da etapa 1')).not.toBeDisabled();
    expect(screen.getByText('Falha anterior: revise e salve para tentar novamente')).toBeInTheDocument();

    fireEvent.change(amount, { target: { value: '200,00' } });
    fireEvent.change(screen.getByLabelText('Vencimento da etapa 1'), { target: { value: '2026-09-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e ativar' }));

    await waitFor(() => expect(finance.savePaymentPlan).toHaveBeenCalledWith('project-1', expect.objectContaining({
      payments: [expect.objectContaining({
        id: '11111111-1111-4111-8111-111111111111',
        amountCents: 20_000,
        dueDate: '2026-09-30',
      })],
    })));
  });

  it('sugere o saldo do contrato ao corrigir uma cobrança cancelada', async () => {
    const correctionId = '11111111-1111-4111-8111-111111111111';
    const base = {
      project_id: 'project-1', description: '', paid_at: null, status: 'pending' as const,
      notes: '', receipt_url: '', kind: 'stage' as const, installment_group_id: null,
      installment_number: null, installment_count: null, group_label: '',
      asaas_payment_id: null, external_reference: null, payment_url: '', bank_slip_url: '',
      pix_payload: '', billing_type: 'UNDEFINED' as const, sync_error: null,
      payment_date: null, provider_event_at: null,
    };
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'production',
      project: { id: 'project-1', name: 'Ecoluz', value_cents: 70_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [
        {
          ...base, id: correctionId, name: 'Pagamento do projeto', amount_cents: 70_000,
          due_date: null, position: 0, provider_status: 'CORRECTION_REQUIRED', sync_status: 'local',
        },
        {
          ...base, id: '22222222-2222-4222-8222-222222222222', name: 'Etapa 2',
          amount_cents: 35_000, due_date: null, position: 1, provider_status: null,
          sync_status: 'local',
        },
      ],
      subscriptionPayments: [], paymentPlanDraft: null,
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'Ecoluz', value_cents: 70_000 }}
      correctionPaymentId={correctionId}
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByText('Cobrança anterior cancelada.')).toBeInTheDocument();
    expect(screen.getByLabelText('Valor da etapa 1')).toHaveValue('350,00');
    expect(screen.getByLabelText('Valor da etapa 2')).toHaveValue('350,00');
    expect(screen.getByLabelText('Vencimento da etapa 1')).toHaveValue('');
    expect(screen.getByText('Restante a combinar').parentElement).toHaveTextContent('R$ 0,00');
  });

  it('divide em duas etapas depois que a cobrança única foi cancelada', async () => {
    const correctionId = '11111111-1111-4111-8111-111111111111';
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'sandbox',
      project: { id: 'project-1', name: 'Ecoluz', value_cents: 70_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: correctionId, project_id: 'project-1', name: 'Pagamento do projeto',
        description: '', amount_cents: 70_000, due_date: null, paid_at: null,
        status: 'pending', position: 0, notes: '', receipt_url: '', kind: 'stage',
        installment_group_id: null, installment_number: null, installment_count: null,
        group_label: '', asaas_payment_id: null, external_reference: null, payment_url: '',
        bank_slip_url: '', pix_payload: '', billing_type: 'UNDEFINED',
        provider_status: 'CORRECTION_REQUIRED', sync_status: 'local', sync_error: null,
        payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [], paymentPlanDraft: null,
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'Ecoluz', value_cents: 70_000 }}
      correctionPaymentId={correctionId} appendStage
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByLabelText('Valor da etapa 1')).toHaveValue('350,00');
    expect(screen.getByLabelText('Valor da etapa 2')).toHaveValue('350,00');
    expect(screen.getByText('Restante a combinar').parentElement).toHaveTextContent('R$ 0,00');
  });

  it('permite ajustar valor e vencimento sincronizados sem liberar estrutura ou exclusão', async () => {
    const synced = (id: string, name: string, amount: number, dueDate: string, position: number) => ({
      id, project_id: 'project-1', name, description: '', amount_cents: amount,
      due_date: dueDate, paid_at: null, status: 'pending' as const, position, notes: '', receipt_url: '',
      kind: 'stage' as const, installment_group_id: null, installment_number: null,
      installment_count: null, group_label: '', asaas_payment_id: `pay-${position}`,
      external_reference: `project-payment:${id}`, payment_url: '', bank_slip_url: '', pix_payload: '',
      billing_type: 'PIX' as const, provider_status: 'PENDING', sync_status: 'synced' as const,
      sync_error: null, payment_date: null, provider_event_at: null,
    });
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'sandbox',
      project: { id: 'project-1', name: 'Projeto', value_cents: 200_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [
        synced('11111111-1111-4111-8111-111111111111', 'Entrada', 100_000, '2026-10-20', 0),
        synced('22222222-2222-4222-8222-222222222222', 'Final', 100_000, '2026-11-20', 1),
      ],
      subscriptionPayments: [],
      paymentPlanDraft: null,
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'Projeto', value_cents: 200_000 }}
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    const firstAmount = await screen.findByLabelText('Valor da etapa 1');
    expect(firstAmount).not.toBeDisabled();
    expect(screen.getByLabelText('Nome da etapa 1')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remover etapa 1' })).toBeDisabled();
    fireEvent.change(firstAmount, { target: { value: '1100,00' } });
    fireEvent.change(screen.getByLabelText('Valor da etapa 2'), { target: { value: '900,00' } });
    fireEvent.change(screen.getByLabelText('Vencimento da etapa 1'), { target: { value: '2026-10-21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e ativar' }));

    await waitFor(() => expect(finance.savePaymentPlan).toHaveBeenCalledWith('project-1', expect.objectContaining({
      payments: expect.arrayContaining([
        expect.objectContaining({ id: '11111111-1111-4111-8111-111111111111', amountCents: 110_000, dueDate: '2026-10-21' }),
        expect.objectContaining({ id: '22222222-2222-4222-8222-222222222222', amountCents: 90_000 }),
      ]),
    })));
  });

  it('restaura uma versão em rascunho sem substituir o plano ativo', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'sandbox',
      project: {
        id: 'project-1', name: 'Projeto', value_cents: 200_000,
        financial_plan_status: 'active',
      } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1',
        name: 'Plano ativo', description: '', amount_cents: 200_000, due_date: null,
        paid_at: null, status: 'pending', position: 0, notes: '', receipt_url: '',
        kind: 'stage', installment_group_id: null, installment_number: null,
        installment_count: null, group_label: '', asaas_payment_id: null,
        external_reference: null, payment_url: '', bank_slip_url: '', pix_payload: '',
        billing_type: 'UNDEFINED', provider_status: null, sync_status: 'local',
        sync_error: null, payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [],
      paymentPlanDraft: {
        updatedAt: '2026-09-09T12:00:00.000Z',
        payments: [{
          id: '11111111-1111-4111-8111-111111111111', name: 'Plano editado',
          description: '', amountCents: 200_000, dueDate: null, kind: 'stage',
          installmentGroupId: null, installmentNumber: null, installmentCount: null,
          groupLabel: '',
        }],
      },
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'Projeto', value_cents: 200_000 }}
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByDisplayValue('Plano editado')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Plano ativo')).toBeNull();
    expect(screen.getByText('Rascunho salvo')).toBeInTheDocument();
    expect(finance.savePaymentPlan).not.toHaveBeenCalled();
  });

  it('avisa quando o plano ativa mas uma cobrança datada não pode ser gerada', async () => {
    vi.mocked(finance.savePaymentPlan).mockResolvedValue({
      ok: true, queuedCount: 0, billingIssues: ['cpf-cnpj-obrigatorio'],
    });
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue({
      configured: true, environment: 'sandbox',
      project: { id: 'project-1', name: 'Projeto', value_cents: 200_000 } as finance.ProjectFinance['project'],
      subscription: null,
      projectPayments: [{
        id: '11111111-1111-4111-8111-111111111111', project_id: 'project-1',
        name: 'Parcela', description: '', amount_cents: 200_000, due_date: '2026-10-10',
        paid_at: null, status: 'pending', position: 0, notes: '', receipt_url: '',
        kind: 'installment', installment_group_id: '22222222-2222-4222-8222-222222222222',
        installment_number: 1, installment_count: 1, group_label: 'Plano',
        asaas_payment_id: null, external_reference: null, payment_url: '', bank_slip_url: '',
        pix_payload: '', billing_type: 'UNDEFINED', provider_status: null,
        sync_status: 'local', sync_error: null, payment_date: null, provider_event_at: null,
      }],
      subscriptionPayments: [], paymentPlanDraft: null,
    });

    render(<ProjectPaymentPlanDrawer
      project={{ id: 'project-1', name: 'Projeto', value_cents: 200_000 }}
      onBack={vi.fn()} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Salvar e ativar' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(
      'error', expect.stringContaining('CPF/CNPJ do cliente ausente'),
    ));
  });
});
