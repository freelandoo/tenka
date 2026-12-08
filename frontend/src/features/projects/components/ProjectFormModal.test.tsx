import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProjectFormModal } from './ProjectFormModal';
import * as clientsService from '../../clients/clientsService';
import * as projectsService from '../services/projectsService';
import * as finance from '../../finance/financeService';
import type { BoardProject } from '../services/projectsService';
import { formatCurrencyFromCents } from '../../panel/format';
import type { ClientWithTotals } from '../../../lib/supabase/database.types';

vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 'admin-1', role: 'admin' } }),
}));
vi.mock('../../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../../clients/clientsService', () => ({
  fetchClients: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
}));
vi.mock('../services/projectsService', () => ({
  createProject: vi.fn(),
  updateProject: vi.fn(),
  addAssignee: vi.fn(),
  removeAssignee: vi.fn(),
  setProjectLead: vi.fn(),
}));
vi.mock('../../finance/financeService', () => ({
  fetchProjectFinance: vi.fn(),
  saveSubscription: vi.fn(),
  clearSubscription: vi.fn(),
  configureProjectRecurringBilling: vi.fn(),
}));

const existingClient = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Cliente sem contato',
  phone: '',
  email: '',
  notes: '',
  cpf_cnpj: '',
  asaas_customer_id: null,
  created_by: null,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  archived_at: null,
  project_count: 1,
  total_value_cents: 0,
  active_fee_cents: 0,
  fee_count: 0,
  active_fee_count: 0,
  due_day: null,
} satisfies ClientWithTotals;

function makeProject(over: Partial<BoardProject> = {}): BoardProject {
  return {
    id: 'project-1',
    name: 'Projeto com mensalidade',
    description: '',
    value_cents: 0,
    monthly_fee_cents: 30_000,
    subscription_active: true,
    client_id: existingClient.id,
    client_name: existingClient.name,
    client_phone: '(11) 99999-8888',
    client_email: 'cliente@exemplo.com',
    due_day: 10,
    company: 'tenka',
    due_date: '2026-10-15',
    status: 'em_andamento',
    color_key: 'amarelo',
    position: 0,
    finalized_at: null,
    created_by: 'admin-1',
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    archived_at: null,
    assignees: [],
    ...over,
  } as BoardProject;
}

function financeDetail(over: Record<string, unknown> = {}) {
  return {
    configured: true,
    environment: 'sandbox',
    project: { cpf_cnpj: '12345678909' },
    subscription: {
      amount_cents: 30_000, due_day: 10, status: 'active',
      billing_type: 'PIX',
      asaas_subscription_id: 'sub-1',
    },
    projectPayments: [],
    subscriptionPayments: [],
    ...over,
  } as unknown as finance.ProjectFinance;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(clientsService.fetchClients).mockResolvedValue([existingClient]);
  vi.mocked(clientsService.updateClient).mockResolvedValue(undefined);
  vi.mocked(projectsService.createProject).mockResolvedValue('project-1');
  vi.mocked(projectsService.updateProject).mockResolvedValue(undefined);
  vi.mocked(finance.fetchProjectFinance).mockResolvedValue(financeDetail());
  vi.mocked(finance.saveSubscription).mockResolvedValue(undefined as never);
  vi.mocked(finance.clearSubscription).mockResolvedValue({ cleared: true, queued: false });
  vi.mocked(finance.configureProjectRecurringBilling).mockResolvedValue({
    billing: { dueDay: 10, billingType: 'CREDIT_CARD' },
    rebasedServiceCount: 0,
  });
});

describe('ProjectFormModal — contato do cliente', () => {
  it('impede criar mensalidade sem dizer ao cliente o que será cobrado', async () => {
    render(<ProjectFormModal project={null} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Nome do cliente *'), { target: { value: 'Cliente novo' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'novo@exemplo.com' } });
    fireEvent.change(screen.getByLabelText('Nome do projeto *'), { target: { value: 'Site novo' } });
    fireEvent.change(screen.getByLabelText('Data de entrega *'), { target: { value: '2026-12-15' } });
    fireEvent.change(screen.getByLabelText('Valor mensal (R$)'), { target: { value: '150,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar projeto' }));
    expect(await screen.findByText('Descreva o que será cobrado nesta mensalidade.')).toBeInTheDocument();
    expect(projectsService.createProject).not.toHaveBeenCalled();
  });

  it('envia cliente novo junto do projeto para criação transacional no backend', async () => {
    const user = userEvent.setup();
    render(<ProjectFormModal project={null} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.type(screen.getByLabelText('Nome do cliente *'), 'Cliente novo');
    await user.type(screen.getByLabelText('Telefone'), '5511999998888');
    await user.type(screen.getByLabelText('E-mail'), 'novo@exemplo.com');
    await user.type(screen.getByLabelText('CPF/CNPJ (opcional)'), '12345678909');
    await user.type(screen.getByLabelText('Nome do projeto *'), 'Projeto transacional');
    await user.type(screen.getByLabelText('Data de entrega *'), '2026-12-15');
    await user.click(screen.getByRole('button', { name: 'Criar projeto' }));

    await waitFor(() => expect(projectsService.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: null,
        clientName: 'Cliente novo',
        clientEmail: 'novo@exemplo.com',
      }),
    ));
    expect(clientsService.createClient).not.toHaveBeenCalled();
  });

  it('permite preencher telefone e e-mail de cliente existente e os envia com o projeto', async () => {
    const user = userEvent.setup();
    render(
      <ProjectFormModal
        project={null}
        profiles={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await user.selectOptions(await screen.findByLabelText('Cadastro'), existingClient.id);
    const phone = screen.getByLabelText('Telefone');
    const email = screen.getByLabelText('E-mail');
    const cpfCnpj = screen.getByLabelText('CPF/CNPJ (opcional)');
    expect(phone).not.toHaveAttribute('readonly');
    expect(email).not.toHaveAttribute('readonly');
    expect(cpfCnpj).not.toHaveAttribute('readonly');
    expect(screen.queryByText('Assinatura ativa')).not.toBeInTheDocument();
    const subscriptionHeading = screen.getByText('Mensalidade do projeto');
    expect(subscriptionHeading.closest('fieldset')).toBeNull();
    expect(subscriptionHeading.closest('section')).toHaveClass('project-form__finance');
    expect(screen.queryByLabelText('Primeiro/próximo vencimento')).toBeNull();
    expect(screen.queryByLabelText('Forma de pagamento')).toBeNull();

    await user.type(phone, '5511999998888');
    await user.type(email, 'Cliente@EXEMPLO.COM ');
    await user.type(cpfCnpj, '12345678909');
    expect(phone).toHaveValue('+55 (11) 99999-8888');
    expect(email).toHaveValue('cliente@exemplo.com');
    expect(cpfCnpj).toHaveValue('123.456.789-09');
    await user.type(screen.getByLabelText('Nome do projeto *'), 'Projeto com contato');
    await user.type(screen.getByLabelText('Data de entrega *'), '2026-10-15');
    await user.type(screen.getByLabelText('Valor mensal (R$)'), '299,90');
    fireEvent.change(screen.getByLabelText('Descrição da mensalidade'), { target: { value: 'Hospedagem mensal' } });
    await user.click(screen.getByRole('button', { name: 'Criar projeto' }));

    await waitFor(() =>
      expect(projectsService.createProject).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: existingClient.id,
          clientPhone: '+55 (11) 99999-8888',
          clientEmail: 'cliente@exemplo.com',
          clientCpfCnpj: '123.456.789-09',
          monthlyFeeCents: 29_990,
          subscriptionActive: false,
        }),
      ),
    );
    expect(clientsService.updateClient).not.toHaveBeenCalled();
  });

  it('contrata a hospedagem sem ativar cobrança na criação', async () => {
    const user = userEvent.setup();
    render(<ProjectFormModal project={null} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />);
    await user.selectOptions(await screen.findByLabelText('Cadastro'), existingClient.id);
    await user.type(screen.getByLabelText('Telefone'), '5511999998888');
    await user.type(screen.getByLabelText('E-mail'), 'cliente@exemplo.com');
    await user.type(screen.getByLabelText('CPF/CNPJ (opcional)'), '12345678909');
    await user.type(screen.getByLabelText('Nome do projeto *'), 'Projeto ativo');
    await user.type(screen.getByLabelText('Data de entrega *'), '2026-11-15');
    await user.type(screen.getByLabelText('Valor mensal (R$)'), '59,90');
    fireEvent.change(screen.getByLabelText('Descrição da mensalidade'), { target: { value: 'Hospedagem mensal' } });
    expect(screen.getByText(/não será cobrada agora/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Criar projeto' }));
    await waitFor(() => expect(projectsService.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionActive: false, monthlyFeeCents: 5990, dueDay: null }),
    ));
  });
});

describe('ProjectFormModal — mensalidade simplificada', () => {
  // O cadastro central é a fonte do contato: o formulário recarrega telefone e
  // e-mail do cliente escolhido, então o fixture precisa tê-los preenchidos.
  beforeEach(() => {
    vi.mocked(clientsService.fetchClients).mockResolvedValue([
      { ...existingClient, phone: '(11) 99999-8888', email: 'cliente@exemplo.com' },
    ]);
  });

  it('preserva uma mensalidade ativa ao editar valor e dia, sem expor controle de ativação', async () => {
    const user = userEvent.setup();

    render(
      <ProjectFormModal project={makeProject()} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );

    const fee = await screen.findByLabelText('Valor mensal (R$)');
    await waitFor(() => expect(fee).toHaveValue(formatCurrencyFromCents(30_000)));
    expect(screen.queryByRole('checkbox', { name: /Assinatura ativa/i })).toBeNull();
    expect(screen.getByText(/mensalidade já está ativa/i)).toBeInTheDocument();
    await user.clear(fee);
    await user.type(fee, '350,00');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(finance.saveSubscription).toHaveBeenCalledWith('project-1',
      expect.objectContaining({ amountCents: 35_000, activate: true, applyToCurrentPayment: false })));
  });

  it('mantém uma mensalidade ainda inativa e orienta a ativação pelo Financeiro', async () => {
    const user = userEvent.setup();
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue(financeDetail({
      subscription: {
        amount_cents: 30_000, due_day: 10, status: 'draft', asaas_subscription_id: null,
      },
    }));

    render(
      <ProjectFormModal project={makeProject()} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );

    const fee = await screen.findByLabelText('Valor mensal (R$)');
    await waitFor(() => expect(fee).toHaveValue(formatCurrencyFromCents(30_000)));
    expect(screen.getByText(/Para começar a cobrar, acesse Financeiro/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(projectsService.updateProject).toHaveBeenCalled());
    expect(finance.saveSubscription).not.toHaveBeenCalled();
  });

  it('salva projeto e hospedagem pré-entrega na mesma chamada', async () => {
    const user = userEvent.setup();
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue(financeDetail({
      subscription: {
        amount_cents: 30_000, due_day: 10, status: 'inactive',
        billing_type: 'PIX',
        asaas_subscription_id: null, hosting_status: 'pending_delivery',
        delivery_triggered_at: null,
      },
    }));
    render(
      <ProjectFormModal project={makeProject({ subscription_active: false })} profiles={[]}
        onClose={vi.fn()} onSaved={vi.fn()} />,
    );

    const fee = await screen.findByLabelText('Valor mensal (R$)');
    await waitFor(() => expect(fee).toHaveValue(formatCurrencyFromCents(30_000)));
    const dueDay = screen.getByLabelText('Dia do vencimento');
    expect(dueDay).toHaveValue(10);
    await user.clear(fee);
    await user.type(fee, '350,00');
    await user.clear(dueDay);
    await user.type(dueDay, '9');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(projectsService.updateProject).toHaveBeenCalledWith(
      'project-1', expect.objectContaining({ monthly_fee_cents: 35_000, due_day: 9 }),
    ));
    expect(finance.saveSubscription).not.toHaveBeenCalled();
    expect(finance.configureProjectRecurringBilling).toHaveBeenCalledWith('project-1', {
      dueDay: 9,
      billingType: 'PIX',
    });
  });

  it('foca e salva a descrição própria da mensalidade existente', async () => {
    vi.mocked(finance.fetchProjectFinance).mockResolvedValue(financeDetail({
      subscription: {
        amount_cents: 30_000, due_day: 10, billing_type: 'PIX', status: 'inactive',
        service_name: '', asaas_subscription_id: null, hosting_status: 'pending_delivery',
        delivery_triggered_at: null,
      },
    }));
    render(<ProjectFormModal project={makeProject({ subscription_active: false })}
      profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} focusMonthlyDescription />);
    const description = await screen.findByLabelText('Descrição da mensalidade');
    await waitFor(() => expect(description).toHaveFocus());
    fireEvent.change(description, { target: { value: 'Hospedagem e manutenção do site' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(projectsService.updateProject).toHaveBeenCalledWith(
      'project-1', expect.objectContaining({ monthly_description: 'Hospedagem e manutenção do site' }),
    ));
  });

  it('aceita valor zero e remove a mensalidade em vez de deixar a recorrência cobrando', async () => {
    const user = userEvent.setup();
    render(
      <ProjectFormModal project={makeProject()} profiles={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );

    const fee = await screen.findByLabelText('Valor mensal (R$)');
    await waitFor(() => expect(fee).toHaveValue(formatCurrencyFromCents(30_000)));
    await user.clear(fee);
    await user.type(fee, '0');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(finance.clearSubscription).toHaveBeenCalledWith('project-1'));
    expect(finance.saveSubscription).not.toHaveBeenCalled();
  });
});
