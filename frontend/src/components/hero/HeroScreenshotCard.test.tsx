import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import HeroScreenshotCard from './HeroScreenshotCard';
import { DEFAULT_HERO_SLIDES } from '../../data/defaultHeroSlides';

const games = DEFAULT_HERO_SLIDES[0];

function card({ slide = games, role = 'center', live = true }:
  Partial<Pick<React.ComponentProps<typeof HeroScreenshotCard>, 'slide' | 'role' | 'live'>> = {}) {
  return (
    <MemoryRouter>
      <HeroScreenshotCard slide={slide} role={role} live={live} disabled={false} registerRef={() => {}} />
    </MemoryRouter>
  );
}

describe('HeroScreenshotCard', () => {
  it('reusa a abertura de Games no centro e desmonta ao sair dele', async () => {
    const { container, rerender } = render(card());
    expect(screen.getByRole('img', { name: games.imageAlt })).toHaveAttribute('fetchpriority', 'high');
    await waitFor(() => expect(container.querySelector('[data-games-preview]')).toBeInTheDocument());
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('link', { name: 'Abrir Games' })).toHaveAttribute('href', '/games');

    rerender(card({ role: 'previous' }));
    expect(container.querySelector('[data-games-preview]')).toBeNull();

    rerender(card({ live: false }));
    expect(container.querySelector('[data-games-preview]')).toBeNull();
  });

  it('mostra Studios com imagem responsiva mesmo no centro', () => {
    const slide = DEFAULT_HERO_SLIDES[1];
    const { container } = render(card({ slide }));
    expect(container.querySelector('[data-games-preview], iframe')).toBeNull();
    expect(container.querySelector('picture source')).toHaveAttribute(
      'srcset', '/images/studios/hero-maquete-800.webp',
    );
  });

  it('preserva a imagem personalizada e usa o padrão se ela falhar', () => {
    const slide = { ...games, imageUrl: '/imagem-personalizada.webp' };
    render(card({ slide, live: false }));
    const image = () => screen.getByRole('img', { name: slide.imageAlt });
    expect(image()).toHaveAttribute('src', slide.imageUrl);
    fireEvent.error(image());
    expect(image()).toHaveAttribute('src', '/portfolio/works/games/mm-jetpack-floresta.webp');
  });
});
