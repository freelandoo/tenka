import { Suspense, lazy, useState, type ComponentType } from 'react';
import type { TenkaHeroSlide } from '../../types/hero';
import type { CardRole } from '../../utils/heroRoles';
import { isRenderableImageUrl } from '../../utils/imageValidation';
import { HERO_BACKDROP } from '../../works';
import SmartLink from '../SmartLink';

// Se o módulo da prévia falhar, a imagem e o link continuam disponíveis.
const GamesPreview = lazy<ComponentType>(() =>
  import('../../games/GamesOpening').catch(() => ({ default: () => null })),
);

const posters = {
  games: { desktop: HERO_BACKDROP.games.poster, mobile: null },
  multimidia: {
    desktop: '/images/studios/hero-maquete-1600.webp',
    mobile: '/images/studios/hero-maquete-800.webp',
  },
  desenvolvimento: { desktop: HERO_BACKDROP.tech.poster, mobile: '/portfolio/works/v/gs.webp' },
  innovation: { desktop: HERO_BACKDROP.studios.poster, mobile: '/portfolio/works/v/innovation.webp' },
};

interface HeroScreenshotCardProps {
  slide: TenkaHeroSlide;
  role: CardRole;
  disabled: boolean;
  live: boolean;
  registerRef: (el: HTMLDivElement | null) => void;
  onActivate?: () => void;
}

export default function HeroScreenshotCard({
  slide,
  role,
  disabled,
  live,
  registerRef,
  onActivate,
}: HeroScreenshotCardProps) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const { desktop, mobile } = posters[slide.division];
  const customImage = isRenderableImageUrl(slide.imageUrl) ? slide.imageUrl : null;
  const useCustom = customImage !== null && !failedImages.includes(customImage);
  const source = useCustom ? customImage : desktop;
  const showImage = role !== 'hidden' && !failedImages.includes(source);
  const showLive = live && role === 'center' && slide.division === 'games';

  return (
    <div
      ref={registerRef}
      data-hero-card
      data-hero-role={role}
      data-hero-preview={showLive ? 'live' : 'off'}
      inert={role === 'hidden'}
      className="th-card pointer-events-auto absolute opacity-0"
      style={{ transformStyle: 'preserve-3d' }}
    >
      <div className="th-card-shell relative flex h-full w-full flex-col overflow-hidden">
        {/* Browser top bar */}
        <div className="th-card-chrome flex shrink-0 items-center gap-3 border-b px-4">
          <div className="flex shrink-0 gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          </div>
          <div className="flex h-5 max-w-[60%] flex-1 items-center rounded bg-white/[0.07] px-3">
            <span className="truncate text-[10px] font-medium tracking-wide text-white/45">
              tenkagroup.com.br{slide.ctaHref}
            </span>
          </div>
        </div>

        <div className="relative min-h-0 flex-1" style={{ backgroundColor: slide.placeholderColor }}>
          {showImage && (
            <picture key={source}>
              {!useCustom && mobile && <source media="(max-width: 767px)" srcSet={mobile} />}
              <img
                src={source}
                alt={slide.imageAlt}
                loading={role === 'center' ? 'eager' : 'lazy'}
                fetchPriority={role === 'center' ? 'high' : 'low'}
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover"
                draggable={false}
                onError={() => setFailedImages((urls) => [...urls, source])}
              />
            </picture>
          )}
          {showLive && (
            <Suspense fallback={null}>
              <GamesPreview />
            </Suspense>
          )}

          {/* Division label */}
          <span className="absolute bottom-3 left-3 z-10 rounded bg-black/30 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.24em] text-white/60">
            {slide.navLabel}
          </span>
        </div>

        {/* Subtle glass reflection */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(115deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.05) 22%, rgba(255,255,255,0) 46%)',
          }}
        />
      </div>

      {/* Background cards act as buttons that bring their division forward;
          the center card is a link to the division destination. */}
      {onActivate ? (
        <button
          type="button"
          onClick={onActivate}
          disabled={disabled}
          aria-label={`Ver divisão ${slide.navLabel}`}
          className="absolute inset-0 z-10 h-full w-full cursor-pointer rounded-lg"
        />
      ) : (
        <SmartLink
          to={slide.ctaHref}
          aria-label={`Abrir ${slide.navLabel}`}
          className="absolute inset-0 z-10 block h-full w-full cursor-pointer rounded-lg"
        />
      )}
    </div>
  );
}
