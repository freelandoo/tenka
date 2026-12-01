import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MessagePanel } from './MessagePanel';
import type { CollectionEntry } from './collectionsService';

const toast = vi.fn();
vi.mock('../panel/ToastContext', () => ({ useToast: () => ({ toast }) }));

const entry: CollectionEntry = {
  clientId: 'c1', clientName: 'Bruna', whatsapp: '5511988887777', bucket: 'hoje', days: 0, dueDate: '2026-12-01',
  stage: 'd0', openedAt: null, sentAt: null, sentVia: null, totalCents: 10000, items: [], months: [],
  needsLink: false, requiresInvoice: false, invoiceCount: 0, message: 'Olá, Bruna! Hoje é o dia do pagamento.',
  email: 'bruna@example.com', emailSubject: 'Lembrete de pagamento · Dezembro/2026 · R$ 100,00', emailBody: 'Olá, Bruna!',
};
const handlers = () => ({ onOpenWhatsapp: vi.fn(), onCopy: vi.fn(), onGenerateLink: vi.fn(), onConfirm: vi.fn(),
  onCompose: vi.fn(), onInvoice: vi.fn(), onEmailSent: vi.fn() });

describe('mensagem no drawer do cliente', () => {
  it('WhatsApp: mostra o texto, copia e abre pelo wa.me', () => {
    const h = handlers();
    render(<MessagePanel entry={entry} busy={false} handlers={h} />);
    expect(screen.getByText('Olá, Bruna! Hoje é o dia do pagamento.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Copiar mensagem/ }));
    expect(h.onCopy).toHaveBeenCalledWith(entry);
    expect(screen.getByRole('link', { name: /Abrir no WhatsApp/ })).toHaveAttribute('href', expect.stringContaining('wa.me/5511988887777'));
  });

  it('E-mail: destinatário e assunto para copiar; "Enviei por e-mail" registra', () => {
    const h = handlers();
    render(<MessagePanel entry={entry} busy={false} handlers={h} />);
    fireEvent.click(screen.getByRole('tab', { name: /E-mail/ }));
    expect(screen.getByText('bruna@example.com')).toBeInTheDocument();
    expect(screen.getByText(entry.emailSubject)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Enviei por e-mail/ }));
    expect(h.onEmailSent).toHaveBeenCalledWith(entry);
  });
});
