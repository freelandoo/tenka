import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { CostList } from './CostList';

const createCost = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('./clientsService', () => ({ createCost, sumActiveCosts: () => 0 }));

it('preserva o lançamento ao atualizar clientes e mantém o contexto para o próximo custo', async () => {
  const changed = vi.fn();
  const list = () => <CostList costs={[]} projectId={null} onChanged={changed}
    clients={[{ id: 'c1', name: 'Estúdio' }]} defaultClientId="c1" defaultIncurredOn="2026-12-12" />;
  const view = render(list());
  fireEvent.click(screen.getByText('Lançar custo'));
  const description = screen.getByLabelText('Descrição');
  const amount = screen.getByLabelText('Valor');
  const kind = screen.getByLabelText('Recorrência');
  fireEvent.change(description, { target: { value: 'Licença' } });
  fireEvent.change(amount, { target: { value: '35,90' } });
  fireEvent.change(kind, { target: { value: 'mensal' } });
  view.rerender(list());
  expect(description).toHaveValue('Licença');
  expect(amount).toHaveValue('35,90');
  fireEvent.click(screen.getByText('Registrar custo'));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(createCost).toHaveBeenCalledWith(expect.objectContaining({
    description: 'Licença', clientId: 'c1', kind: 'mensal', amountCents: 3590, incurredOn: '2026-12-12',
  }));
  expect(description).toHaveValue('');
  expect(amount).toHaveValue('');
  expect(kind).toHaveValue('mensal');
  expect(screen.getByDisplayValue('Estúdio')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Cancelar'));
  expect(screen.queryByRole('dialog')).toBeNull();
});
