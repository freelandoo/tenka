import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TenkaHero from './TenkaHero';

describe('TenkaHero em largura de celular', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width') || query.includes('prefers-reduced-motion'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('processa dois toques rápidos em voltar passando por Innovation Week antes de Tech', async () => {
    const divisions: string[] = [];
    const { container } = render(
      <MemoryRouter>
        <TenkaHero onActiveSlideChange={(slide) => divisions.push(slide.navLabel)} />
      </MemoryRouter>,
    );
    const previous = await screen.findByRole('button', { name: 'Divisão anterior' }, { timeout: 3500 });
    fireEvent.click(previous);
    fireEvent.click(previous);

    await waitFor(() => expect(divisions).toEqual(['Games', 'Innovation Week', 'Tech']), {
      timeout: 3500,
    });
    expect(container.querySelector('[data-hero-role="center"] a')).toHaveAttribute('href', '/tech');
    expect(container.querySelector('[data-hero-role="previous"] button')).toHaveAccessibleName('Ver divisão Studios');
    expect(container.querySelector('[data-hero-role="next"] button')).toHaveAccessibleName('Ver divisão Innovation Week');
    await waitFor(() => {
      const liveCards = container.querySelectorAll('[data-hero-preview="live"]');
      expect(liveCards).toHaveLength(1);
      expect(liveCards[0]).toHaveAttribute('data-hero-role', 'center');
      expect(liveCards[0]?.querySelector('.th-live-opening')).toBeInTheDocument();
    });
    expect(container.querySelector('[data-games-preview], iframe')).toBeNull();
  }, 9000);

  it('pula direto para Tech ao selecionar seu indicador a partir de Games', async () => {
    const divisions: string[] = [];
    render(
      <MemoryRouter>
        <TenkaHero onActiveSlideChange={(slide) => divisions.push(slide.navLabel)} />
      </MemoryRouter>,
    );
    const indicators = await screen.findAllByRole('button', { name: 'Ir para Tech' }, { timeout: 3500 });
    fireEvent.click(indicators.at(-1)!);
    await waitFor(() => expect(divisions).toEqual(['Games', 'Tech']), { timeout: 3500 });
  }, 9000);
});
