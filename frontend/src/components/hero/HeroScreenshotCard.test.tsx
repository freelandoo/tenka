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

  it.each([
    { slide: DEFAULT_HERO_SLIDES[1], title: 'IDEIAS QUE', image: '/images/studios/hero-maquete-800.webp' },
    { slide: DEFAULT_HERO_SLIDES[2], title: 'TECNOLOGIA', image: '/portfolio/works/v/gs.webp' },
  ])('monta a abertura ao vivo apenas no centro para $slide.navLabel', async ({ slide, title, image }) => {
    const { container, rerender } = render(card({ slide, role: 'next' }));
    expect(container.querySelector('.th-live-opening, iframe')).toBeNull();
    expect(container.querySelector('picture source')).toHaveAttribute('srcset', image);

    rerender(card({ slide }));
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir ' + slide.navLabel })).toHaveAttribute('href', slide.ctaHref);
    expect(container.querySelector('iframe')).toBeNull();

    rerender(card({ slide, live: false }));
    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });

  it('mostra a Innovation Week depois de o modo de prévia sinalizar que abriu', () => {
    const slide = DEFAULT_HERO_SLIDES[3];
    const { container, rerender } = render(card({ slide }));
    const frame = container.querySelector('iframe')!;
    expect(frame).toHaveAttribute('src', '/innovation-week?showroom=1');
    expect(frame).toHaveClass('opacity-0');
    fireEvent.load(frame);
    expect(frame).toHaveClass('opacity-0');

    const opening = document.implementation.createHTMLDocument();
    opening.documentElement.dataset.tenkaShowroom = 'ready';
    Object.defineProperty(frame, 'contentDocument', { value: opening });
    fireEvent.load(frame);
    expect(frame).toHaveClass('opacity-100');
    expect(screen.getByRole('link', { name: 'Abrir Innovation Week' })).toHaveAttribute('href', '/innovation-week');

    rerender(card({ slide, role: 'previous' }));
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('img', { name: slide.imageAlt })).toBeInTheDocument();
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
