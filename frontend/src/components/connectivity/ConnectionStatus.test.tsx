import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ConnectionStatus } from './ConnectionStatus';
import { ApiError } from '../../lib/api/client';
import { reportTransport } from '../../lib/api/transport';
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true); vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible'); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('preserves the same form through failure, readiness recovery, and dismiss', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ready', db: true, state: 'ready' }), { status: 200 })));
  render(<><ConnectionStatus active /><input aria-label="Rascunho" defaultValue="fictício" /></>);
  const input = screen.getByLabelText('Rascunho'); fireEvent.change(input, { target: { value: 'preservado' } });
  act(() => reportTransport({ type: 'failure', error: new ApiError(0, 'timeout', undefined, { outcomeUnknown: true }) }));
  expect(screen.getByRole('status')).toHaveTextContent('confira o estado');
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByRole('status')).toHaveTextContent('Serviço disponível novamente');
  expect(screen.getByLabelText('Rascunho')).toBe(input); expect(input).toHaveValue('preservado');
  fireEvent.click(screen.getByRole('button', { name: 'Dispensar aviso de conexão' }));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
it('cancellation creates no notice and logout removes an active one', () => {
  const view = render(<ConnectionStatus active />);
  act(() => reportTransport({ type: 'failure', error: new ApiError(0, 'cancelled') }));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  act(() => reportTransport({ type: 'failure', error: new ApiError(503, 'service-unavailable') }));
  expect(screen.getByRole('status')).toBeInTheDocument();
  view.rerender(<ConnectionStatus active={false} />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
