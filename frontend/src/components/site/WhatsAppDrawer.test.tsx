import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import WhatsAppDrawer from './WhatsAppDrawer';

const dock = () => document.querySelector('.wa-dock')!;

describe('gaveta de WhatsApp', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('abre sozinha no primeiro scroll e não reabre na mesma sessão', () => {
    const { unmount } = render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    expect(dock().classList.contains('is-open')).toBe(false);
    act(() => {
      Object.defineProperty(window, 'scrollY', { value: 400, configurable: true });
      window.dispatchEvent(new Event('scroll'));
    });
    expect(dock().classList.contains('is-open')).toBe(true);
    unmount();

    render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(dock().classList.contains('is-open')).toBe(false);
  });

  it('espera a resposta do aviso de cookies para abrir sozinha', () => {
    const raiz = document.documentElement.style;
    raiz.setProperty('--consent-h', '170px');
    render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    Object.defineProperty(window, 'scrollY', { value: 400, configurable: true });
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(dock().classList.contains('is-open')).toBe(false);
    raiz.removeProperty('--consent-h');
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(dock().classList.contains('is-open')).toBe(true);
  });

  it('não pede dado nenhum: o caminho é direto para o WhatsApp', () => {
    const { container } = render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    fireEvent.click(screen.getByRole('button', { name: /^conversar no whatsapp/i }));
    expect(container.querySelector('input')).toBeNull();
    const cta = screen.getByRole('link', { name: /chamar no whatsapp/i });
    expect(cta.getAttribute('href')).toContain('wa.me/');
    expect(cta.getAttribute('target')).toBe('_blank');
    // a conversa já chega com a página de origem
    expect(decodeURIComponent(cta.getAttribute('href')!)).toMatch(/\[P00/);
  });

  it('quem já chamou não vê a gaveta abrir sozinha de novo', () => {
    const { unmount } = render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    fireEvent.click(screen.getByRole('button', { name: /^conversar no whatsapp/i }));
    fireEvent.click(screen.getByRole('link', { name: /chamar no whatsapp/i }));
    expect(window.localStorage.getItem('tenka.wa-drawer.sent')).toBe('1');
    unmount();

    window.sessionStorage.clear();
    render(<WhatsAppDrawer source="site_precos" path="/precos" />);
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(dock().classList.contains('is-open')).toBe(false);
  });
});
