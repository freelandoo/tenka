import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { Observer } from 'gsap/Observer';
import { useHeroSlides } from '../../hooks/useHeroSlides';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useViewport } from '../../hooks/useViewport';
import { getCardRole, getRoleVars, toTweenVars } from '../../utils/heroRoles';
import { darkenHex } from '../../utils/color';
import HeroHeader from './HeroHeader';
import HeroShowroom from './HeroShowroom';
import HeroContent from './HeroContent';
import HeroNavigation from './HeroNavigation';
import HeroProgress from './HeroProgress';
import MobileMenu from './MobileMenu';
import HeroEnvironment from './HeroEnvironment';
import type { TenkaHeroSlide } from '../../types/hero';
import './home-hero.css';

gsap.registerPlugin(useGSAP, Observer);

const AUTOPLAY_DELAY = 7000;
const TRANSITION_DURATION = 0.52;
const TRANSITION_EASE = 'power3.inOut';

const GRAIN_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`;
const GRAIN_URL = `url("data:image/svg+xml,${encodeURIComponent(GRAIN_SVG)}")`;

type Navigation = 'next' | 'previous' | number;

interface TenkaHeroProps {
  /** Avisa a página quando o card ativo muda (a seção de baixo pega a cor dele). */
  onActiveSlideChange?: (slide: TenkaHeroSlide) => void;
}

export default function TenkaHero({ onActiveSlideChange }: TenkaHeroProps = {}) {
  const { slides: storedSlides, status } = useHeroSlides();

  const slides = useMemo(
    () =>
      storedSlides
        .filter((slide) => slide.isActive)
        .sort((a, b) => a.order - b.order),
    [storedSlides],
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isMobile = useViewport(768);
  const prefersReducedMotion = useReducedMotion();

  const [isHeroOnScreen, setIsHeroOnScreen] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(() => !document.hidden);

  const containerRef = useRef<HTMLElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const progressTweenRef = useRef<gsap.core.Tween | null>(null);
  const isAnimatingRef = useRef(false);
  const activeIndexRef = useRef(0);
  const isMobileRef = useRef(isMobile);
  const reducedMotionRef = useRef(prefersReducedMotion);
  const hoverPausedRef = useRef(false);
  const manuallyNavigatedRef = useRef(false);
  const pendingNavigationRef = useRef<Navigation[]>([]);
  const navigateRef = useRef<(navigation: Navigation, userInitiated?: boolean) => void>(() => {});
  const hasEnteredRef = useRef(false);

  isMobileRef.current = isMobile;
  reducedMotionRef.current = prefersReducedMotion;

  const total = slides.length;
  const activeSlide = slides[activeIndex] ?? slides[0];
  const q = gsap.utils.selector(containerRef);

  useEffect(() => {
    if (activeSlide) onActiveSlideChange?.(activeSlide);
    // só a troca de card importa; a função muda de identidade a cada render do pai
  }, [activeSlide?.id]);

  // Keep the active index valid if the admin deactivates slides.
  useEffect(() => {
    if (total > 0 && activeIndex >= total) {
      setActiveIndex(0);
      activeIndexRef.current = 0;
    }
  }, [total, activeIndex]);

  // Hero fora da tela (o visitante rolou para o conteúdo abaixo): nada de
  // autoplay nem de preview rodando atrás das costas dele.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.12;
        setIsHeroOnScreen(visible);
        if (!visible) progressTweenRef.current?.pause();
        else if (!hoverPausedRef.current && !document.hidden) {
          progressTweenRef.current?.resume();
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [status]);

  const registerCard = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  }, []);

  const { contextSafe } = useGSAP(
    () => {
      if (total === 0 || !containerRef.current) return;

      // Place every card in its showroom slot before paint.
      slides.forEach((slide, index) => {
        const el = cardRefs.current.get(slide.id);
        if (!el) return;
        const role = getCardRole(index, activeIndexRef.current, total);
        gsap.set(el, toTweenVars(getRoleVars(role, isMobile)));
        gsap.set(el, { zIndex: getRoleVars(role, isMobile).zIndex });
      });

      const current = slides[activeIndexRef.current] ?? slides[0];
      gsap.set(containerRef.current, { backgroundColor: current.backgroundColor });
      gsap.set(q('[data-hero-shade]'), { color: darkenHex(current.backgroundColor) });

      if (!hasEnteredRef.current) {
        hasEnteredRef.current = true;
        playEntrance();
      }
    },
    { scope: containerRef, dependencies: [total, isMobile, status] },
  );

  /* ------------------------------------------------------------------ */
  /* Autoplay                                                            */
  /* ------------------------------------------------------------------ */

  const startAutoplay = contextSafe(() => {
    progressTweenRef.current?.kill();
    const bar = q('[data-hero-progressbar]')[0];
    if (!bar) return;
    if (reducedMotionRef.current || manuallyNavigatedRef.current || total < 2) {
      gsap.set(bar, { scaleX: 0 });
      return;
    }
    progressTweenRef.current = gsap.fromTo(
      bar,
      { scaleX: 0 },
      {
        scaleX: 1,
        duration: AUTOPLAY_DELAY / 1000,
        ease: 'none',
        onComplete: () => navigateRef.current('next'),
      },
    );
    if (hoverPausedRef.current || document.hidden || !isHeroOnScreen) {
      progressTweenRef.current.pause();
    }
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      setIsTabVisible(!document.hidden);
      if (document.hidden) progressTweenRef.current?.pause();
      else if (isHeroOnScreen && !hoverPausedRef.current) progressTweenRef.current?.resume();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [isHeroOnScreen]);

  /* ------------------------------------------------------------------ */
  /* Entrance                                                            */
  /* ------------------------------------------------------------------ */

  const playEntrance = contextSafe(() => {
    if (reducedMotionRef.current) {
      const tl = gsap.timeline({ onComplete: startAutoplay });
      timelineRef.current = tl;
      tl.fromTo(
        containerRef.current,
        { autoAlpha: 0 },
        { autoAlpha: 1, duration: 0.4, ease: 'none' },
      );
      return;
    }

    const current = activeIndexRef.current;
    const centerEl = cardRefs.current.get(slides[current]?.id ?? '');
    const prevEl = cardRefs.current.get(slides[(current - 1 + total) % total]?.id ?? '');
    const nextEl = cardRefs.current.get(slides[(current + 1) % total]?.id ?? '');

    const tl = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: startAutoplay,
    });
    timelineRef.current = tl;

    tl.from(q('[data-hero-logo]'), { y: -28, autoAlpha: 0, duration: 0.7 }, 0.05);

    if (centerEl) {
      tl.from(centerEl, { scale: 0.86, autoAlpha: 0, duration: 1 }, 0.15);
    }
    if (prevEl && prevEl !== centerEl) {
      tl.from(prevEl, { x: -320, autoAlpha: 0, duration: 0.9 }, 0.3);
    }
    if (nextEl && nextEl !== centerEl && nextEl !== prevEl) {
      tl.from(nextEl, { x: 320, autoAlpha: 0, duration: 0.9 }, 0.3);
    }

    tl.from(
      q('[data-hero-eyebrow], [data-hero-headline], [data-hero-description]'),
      { y: 26, autoAlpha: 0, duration: 0.6, stagger: 0.08 },
      0.5,
    ).from(
        q('[data-hero-arrows], [data-hero-counter]'),
        { y: 16, autoAlpha: 0, duration: 0.5 },
        0.62,
      )
      .from(
        q('[data-hero-indicator]'),
        { x: 18, autoAlpha: 0, duration: 0.5, stagger: 0.06 },
        0.68,
      );
  });

  /* ------------------------------------------------------------------ */
  /* Navigation + transition choreography                                */
  /* ------------------------------------------------------------------ */

  const runTransition = (from: number, to: number) => {
    const toSlide = slides[to];
    if (!toSlide) return;

    timelineRef.current?.kill();
    gsap.set(containerRef.current, { autoAlpha: 1 });
    gsap.set(q('[data-hero-logo], [data-hero-indicator], [data-hero-arrows], [data-hero-counter]'), {
      clearProps: 'opacity,visibility,transform',
    });
    progressTweenRef.current?.kill();
    gsap.set(q('[data-hero-progressbar]'), { scaleX: 0 });
    isAnimatingRef.current = true;
    setIsAnimating(true);

    const mobile = isMobileRef.current;
    const reduce = reducedMotionRef.current;
    const copy = q('[data-hero-eyebrow], [data-hero-headline], [data-hero-description], [data-hero-counter-current]');
    gsap.set(copy, { y: 0 });
    const timeline = gsap.timeline({
      defaults: { duration: TRANSITION_DURATION, ease: TRANSITION_EASE },
      onComplete: () => {
        isAnimatingRef.current = false;
        const pending = pendingNavigationRef.current.shift();
        if (pending !== undefined) navigateRef.current(pending, true);
        else {
          setIsAnimating(false);
          startAutoplay();
        }
      },
    });
    timelineRef.current = timeline;

    // Calculate the destination for every card, including the one that was
    // behind both neighbors. The same roles drive the links and visual slots.
    slides.forEach((slide, index) => {
      const element = cardRefs.current.get(slide.id);
      if (!element) return;
      gsap.set(element, { clearProps: 'visibility' });
      const oldRole = getCardRole(index, from, total);
      const newRole = getCardRole(index, to, total);
      const vars = getRoleVars(newRole, mobile);
      if (!reduce && newRole === 'center') gsap.set(element, { zIndex: vars.zIndex });
      const position = reduce
        ? { ...toTweenVars(vars), rotationY: 0, rotationZ: 0, filter: 'none' }
        : toTweenVars(vars);
      if (reduce || (oldRole === 'hidden' && newRole === 'hidden')) {
        timeline.set(element, position, 0.12);
      } else {
        timeline.to(element, position, 0);
      }
      timeline.set(element, { zIndex: vars.zIndex }, reduce ? 0.12 : TRANSITION_DURATION);
    });

    const swapAt = reduce ? 0.12 : 0.24;
    timeline
      .to(containerRef.current, { backgroundColor: toSlide.backgroundColor, duration: reduce ? 0.24 : TRANSITION_DURATION }, 0)
      .to(q('[data-hero-shade]'), { color: darkenHex(toSlide.backgroundColor), duration: reduce ? 0.24 : TRANSITION_DURATION }, 0)
      .to(copy, { autoAlpha: 0, duration: swapAt }, 0)
      .call(() => {
        activeIndexRef.current = to;
        setActiveIndex(to);
      }, [], swapAt)
      .to(copy, { autoAlpha: 1, duration: reduce ? 0.12 : 0.26 }, swapAt);
  };

  const navigate = contextSafe((navigation: Navigation, userInitiated = false) => {
    if (total < 2) return;
    if (isAnimatingRef.current) {
      if (userInitiated) pendingNavigationRef.current.push(navigation);
      return;
    }

    if (userInitiated) manuallyNavigatedRef.current = true;
    const from = activeIndexRef.current;
    const to = typeof navigation === 'number'
      ? navigation
      : (from + (navigation === 'next' ? 1 : -1) + total) % total;
    if (to < 0 || to >= total || to === from) {
      // A queued direct selection can become the current slide by the time it runs.
      const pending = pendingNavigationRef.current.shift();
      if (pending !== undefined) navigateRef.current(pending, true);
      else {
        setIsAnimating(false);
        startAutoplay();
      }
      return;
    }
    runTransition(from, to);
  });
  navigateRef.current = navigate;

  /* ------------------------------------------------------------------ */
  /* Gestures: wheel, touch swipe, pointer drag                          */
  /* ------------------------------------------------------------------ */

  useGSAP(
    () => {
      if (!containerRef.current || total < 2) return;

      // A roda do mouse NÃO troca mais de divisão.
      //
      // O observer de `wheel` rodava com `preventDefault: true`: o hero ocupa a
      // tela inteira, então o cursor está sempre sobre ele e a rolagem vertical
      // era engolida pelo carrossel. Com a home ganhando conteúdo abaixo do
      // hero (posicionamento, divisões, prova, conversão), isso tornaria a
      // página inteira inalcançável pela rolagem. A troca de divisão continua
      // disponível por seta, teclado, indicador, toque e autoplay.
      const gestureObserver = Observer.create({
        target: containerRef.current,
        type: 'touch,pointer',
        tolerance: 24,
        lockAxis: true,
        onLeft: () => navigateRef.current('next', true),
        onRight: () => navigateRef.current('previous', true),
      });

      return () => {
        gestureObserver.kill();
      };
    },
    { scope: containerRef, dependencies: [total] },
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isMenuOpen) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        navigateRef.current('next', true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        navigateRef.current('previous', true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMenuOpen]);

  /* ------------------------------------------------------------------ */
  /* Render                                                              */
  /* ------------------------------------------------------------------ */

  if (status === 'loading' || !activeSlide) {
    return (
      <section
        aria-label="Carregando"
        className="relative min-h-[100svh] w-full"
        style={{ backgroundColor: '#E94B0C' }}
      />
    );
  }

  return (
    <section
      ref={containerRef}
      aria-label="Divisões da TENKA"
      data-division={activeSlide.division}
      className="tenka-home relative min-h-[100dvh] w-full select-none overflow-hidden text-white"
      style={{ backgroundColor: slides[0].backgroundColor }}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse') return;
        hoverPausedRef.current = true;
        progressTweenRef.current?.pause();
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') return;
        hoverPausedRef.current = false;
        if (isHeroOnScreen && !document.hidden) progressTweenRef.current?.resume();
      }}
    >
      <HeroEnvironment slide={activeSlide} />

      {/* Grain texture */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[5] opacity-[0.06]"
        style={{ backgroundImage: GRAIN_URL, backgroundSize: '160px 160px' }}
      />

      <HeroHeader
        slides={slides}
        activeIndex={activeIndex}
        onSelectDivision={(index) => navigateRef.current(index, true)}
        onOpenMenu={() => setIsMenuOpen(true)}
      />

      <HeroShowroom
        slides={slides}
        activeIndex={activeIndex}
        isAnimating={isAnimating}
        live={isHeroOnScreen && isTabVisible && !isAnimating}
        registerCard={registerCard}
        onCardClick={(index) => navigateRef.current(index, true)}
      />

      <HeroContent
        slide={activeSlide}
        index={activeIndex}
        total={total}
        onPrevious={() => navigateRef.current('previous', true)}
        onNext={() => navigateRef.current('next', true)}
      />

      <HeroNavigation
        slides={slides}
        activeIndex={activeIndex}
        accentColor={activeSlide.accentColor}
        onSelect={(index) => navigateRef.current(index, true)}
      />

      {/* Aviso de que a página continua abaixo. O hero ocupa a tela inteira e
          parece um app de uma só tela — sem esta pista, o conteúdo de
          posicionamento, prova e conversão passa batido. Só no desktop: no
          celular a rolagem é reflexo, e aqui embaixo o espaço é da copy. */}
      <a
        href="#posicionamento"
        data-hero-fade
        className="absolute bottom-10 right-6 z-[60] hidden items-center gap-3 text-[10px] font-bold uppercase tracking-[0.28em] text-white/55 transition-colors hover:text-white md:flex"
      >
        Role para ver
        <span aria-hidden="true" className="th-home-scroll-hint block h-7 w-px bg-white/40" />
      </a>

      <HeroProgress />

      {/* Screen-reader announcement of the current division */}
      <p aria-live="polite" className="sr-only">
        {`Divisão ativa: ${activeSlide.navLabel}`}
      </p>

      {isMenuOpen && (
        <MobileMenu
          slides={slides}
          accentColor={activeSlide.accentColor}
          onClose={() => setIsMenuOpen(false)}
        />
      )}
    </section>
  );
}
