import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../seo/routes';
import { trackContactClick } from '../../lib/analytics';
import { useSeo } from '../../seo/useSeo';
import SiteFooter from './SiteFooter';
import { ShowroomBackdrop, ShowroomStage } from '../showroom/ShowroomHero';
import type { Work } from '../../works';
import '../showroom/shell-hero.css';

/**
 * Casca das páginas institucionais (/sobre, /projetos, /contato).
 *
 * As três divisões têm cada uma a sua própria experiência e o seu próprio
 * header; estas não precisam de identidade separada — precisam carregar, ter
 * cabeçalho correto e linkar para onde a conversão acontece. Um layout só.
 */

const DIVISION_LINKS = [
  { to: '/games', label: 'Games', accent: '#FF6A0A' },
  { to: '/studios', label: 'Studios', accent: '#D9232E' },
  { to: '/tech', label: 'Tech', accent: '#00B8B3' },
];


interface SiteShellProps {
  /** Caminho no manifesto de SEO — define head, H1 e intro da página. */
  path: string;
  accent: string;
  /** Trilha, renderizada acima do título. Só as páginas de serviço usam. */
  breadcrumb?: ReactNode;
  /** Vitrine de trabalhos reais no hero (páginas de serviço, frente H4). */
  works?: Work[];
  children?: ReactNode;
}

export default function SiteShell({
  path,
  accent,
  breadcrumb,
  works,
  children,
}: SiteShellProps) {
  const route = ROUTES.find((item) => item.path === path);
  useSeo(path);

  if (!route) return null;

  return (
    <div className="min-h-[100dvh] bg-[#08090b] font-sans text-white">
      <header className="sticky top-0 z-50 border-b border-white/10 bg-[#08090b]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-5 py-4 sm:px-8">
          <Link to="/" aria-label="TENKA Group — página inicial" className="flex items-center">
            {/* width/height explícitos: sem eles o navegador não reserva o
                espaço do logo e o header salta quando o SVG chega. */}
            <img
              src="/images/brand/tenka-group.svg"
              alt=""
              width={120}
              height={28}
              className="h-7 w-auto"
            />
          </Link>
          <nav aria-label="Divisões" className="hidden items-center gap-7 sm:flex">
            {DIVISION_LINKS.map((division) => (
              <Link
                key={division.to}
                to={division.to}
                className="text-[11px] font-bold uppercase tracking-[0.26em] text-white/60 transition-colors hover:text-white"
              >
                {division.label}
              </Link>
            ))}
          </nav>
          <Link
            to="/contato"
            onClick={() => trackContactClick('page', 'header')}
            className="rounded-full px-4 py-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#08090b] transition-opacity hover:opacity-85"
            style={{ backgroundColor: accent }}
          >
            Contar minha ideia
          </Link>
        </div>
      </header>

      {works && works.length > 0 && (
        <section className="sh-hero" aria-labelledby="page-title">
          <ShowroomBackdrop poster={works[0].poster} video={works[0].video} />
          <div className="sh-hero__inner">
            <div className="sh-hero__copy">
              {breadcrumb}
              <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.35em]" style={{ color: accent }}>
                TENKA GROUP
              </p>
              <h1
                id="page-title"
                className="mt-4 font-display uppercase leading-[1.08]"
                style={{ fontSize: 'clamp(32px, 4.6vw, 62px)', letterSpacing: '-0.03em' }}
              >
                {route.h1}
              </h1>
              <p className="mt-6 max-w-xl text-[15px] leading-[1.7] text-white/75">{route.intro}</p>
            </div>
            <div className="sh-hero__stage">
              <ShowroomStage works={works} accent={accent} />
            </div>
          </div>
        </section>
      )}

      <main className="mx-auto max-w-6xl px-5 pb-24 pt-14 sm:px-8 sm:pt-20">
        {!works?.length && (
          <>
            {breadcrumb}
            <p
              className="mt-1 text-[11px] font-bold uppercase tracking-[0.35em]"
              style={{ color: accent }}
            >
              TENKA GROUP
            </p>
            <h1
              className="mt-4 max-w-4xl font-display uppercase leading-[1.08]"
              style={{ fontSize: 'clamp(34px, 6vw, 68px)', letterSpacing: '-0.03em' }}
            >
              {route.h1}
            </h1>
            <p className="mt-6 max-w-2xl text-[15px] leading-[1.7] text-white/70">
              {route.intro}
            </p>
          </>
        )}

        {children}
      </main>

      <SiteFooter path={path} />
    </div>
  );
}

/** Seção com título — usada pelas páginas institucionais. */
export function ShellSection({
  title,
  accent,
  children,
}: {
  title: string;
  accent: string;
  children: ReactNode;
}) {
  return (
    <section className="mt-16 border-t border-white/10 pt-10">
      <h2
        className="font-display text-[22px] uppercase leading-none"
        style={{ letterSpacing: '-0.02em', color: accent }}
      >
        {title}
      </h2>
      <div className="mt-6">{children}</div>
    </section>
  );
}
