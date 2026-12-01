import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CollectionActions } from './CollectionActions';
import type { CollectionEntry } from './collectionsService';

const entry = (over: Partial<CollectionEntry> = {}): CollectionEntry => ({
  clientId: 'c1', clientName: 'Bruna', whatsapp: '5511988887777', bucket: 'hoje', days: 0, dueDate: '2026-12-01',
  stage: 'd0', openedAt: null, sentAt: null, sentVia: null, totalCents: 10000, items: [], months: [],
  needsLink: false, requiresInvoice: false, invoiceCount: 0, message: 'Olá, Bruna!',
  email: 'bruna@example.com', emailSubject: 'Lembrete', emailBody: 'Olá', ...over,
});
const handlers = () => ({ onOpenWhatsapp: vi.fn(), onCopy: vi.fn(), onGenerateLink: vi.fn(), onConfirm: vi.fn(), onCompose: vi.fn(), onInvoice: vi.fn(), onEmail: vi.fn(), onEmailSent: vi.fn() });

describe('ações da cobrança', () => {
  it('principal é Abrir no WhatsApp com o texto; copiar é ícone e gerar link só aparece se faltar link', () => {
    const h = handlers();
    render(<CollectionActions entry={entry()} busy={false} handlers={h} />);
    const open = screen.getByRole('link', { name: /Abrir no WhatsApp/ });
    expect(open).toHaveAttribute('href', 'https://wa.me/5511988887777?text=Ol%C3%A1%2C%20Bruna!');
    fireEvent.click(open);
    expect(h.onOpenWhatsapp).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Copiar mensagem para Bruna' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Gerar link/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Montar cobrança para Bruna' }));
    expect(h.onCompose).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'c1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nota fiscal da cobrança de Bruna' }));
    expect(h.onInvoice).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar Bruna por e-mail' }));
    expect(h.onEmail).toHaveBeenCalled();
  });

  it('cliente que exige nota sem nota anexada fica em destaque', () => {
    const { rerender } = render(<CollectionActions entry={entry({ requiresInvoice: true })} busy={false} handlers={handlers()} />);
    const button = screen.getByRole('button', { name: 'Nota fiscal da cobrança de Bruna' });
    expect(button).toHaveClass('collection-invoice--due');
    expect(button).toHaveAttribute('title', 'Cliente exige nota fiscal: anexar');
    rerender(<CollectionActions entry={entry({ requiresInvoice: true, invoiceCount: 1 })} busy={false} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: 'Nota fiscal da cobrança de Bruna' })).not.toHaveClass('collection-invoice--due');
  });

  it('depois do clique sem confirmação do Evolution, pergunta se enviou', () => {
    const h = handlers();
    render(<CollectionActions entry={entry({ openedAt: '2026-12-01 10:00', needsLink: true })} busy={false} handlers={h} />);
    expect(screen.queryByRole('link', { name: /Abrir no WhatsApp/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Não enviei' }));
    expect(h.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'c1' }), false);
    fireEvent.click(screen.getByRole('button', { name: 'Enviei' }));
    expect(h.onConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: 'c1' }), true);
    expect(screen.getByRole('button', { name: 'Gerar link de pagamento para Bruna' })).toBeInTheDocument();
  });
});
