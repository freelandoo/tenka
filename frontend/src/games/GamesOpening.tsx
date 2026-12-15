import type { ReactNode } from 'react';
import { ShowroomBackdrop } from '../components/showroom/ShowroomHero';
import { HERO_BACKDROP } from '../works';
import '../components/showroom/hubs.css';
import './games.css';

const EMBERS = Array.from({ length: 18 }, (_, index) => ({
  id: index,
  left: `${8 + ((index * 47) % 88)}%`,
  delay: `${-((index * 0.73) % 8)}s`,
  duration: `${5.5 + (index % 6) * 0.8}s`,
  scale: 0.55 + (index % 4) * 0.22,
}));

interface GamesOpeningProps {
  onExplore?: () => void;
  children?: ReactNode;
}

export function GamesOpening({ onExplore, children }: GamesOpeningProps) {
  const Title = onExplore ? 'h1' : 'p';

  return (
    <section
      id={onExplore ? 'inicio' : undefined}
      className={onExplore ? 'tg-hero sr-hub-hero' : 'tg-hero'}
      aria-labelledby={onExplore ? 'games-title' : undefined}
    >
      {onExplore && <ShowroomBackdrop {...HERO_BACKDROP.games} />}
      <div className="tg-hero-shade" aria-hidden="true" />
      <div className="tg-orbit-layer" aria-hidden="true">
        <span className="tg-orbit tg-orbit--one" />
        <span className="tg-orbit tg-orbit--two" />
        <span className="tg-orbit tg-orbit--three" />
      </div>
      <div className="tg-embers" aria-hidden="true">
        {EMBERS.map((ember) => (
          <i
            key={ember.id}
            style={{
              left: ember.left,
              animationDelay: ember.delay,
              animationDuration: ember.duration,
              transform: `scale(${ember.scale})`,
            }}
          />
        ))}
      </div>

      <div className="tg-hero-copy">
        <p className="tg-eyebrow tg-mono">
          <span /> JOGOS <b>•</b> UNIVERSOS <b>•</b> EXPERIÊNCIAS
        </p>
        <Title id={onExplore ? 'games-title' : undefined} className="tg-hero-title">
          <span>MUNDOS FEITOS</span>
          <span>PARA SEREM</span>
          <span>VIVIDOS<span className="tg-terminal" aria-hidden="true" /></span>
          <span className="sr-only"> — jogos, experiências e treinamentos em realidade virtual para empresas</span>
        </Title>
        <div className="tg-hero-meta">
          <div>
            <b className="tg-mono">[ MISSÃO ]</b>
            <p>JOGOS, ATIVAÇÕES E TREINAMENTOS<br />EM REALIDADE VIRTUAL.</p>
          </div>
        </div>
        {onExplore && (
          <button type="button" className="tg-primary-button tg-mono" onClick={onExplore}>
            EXPLORAR PROJETOS <span aria-hidden="true">↘</span>
          </button>
        )}
      </div>

      {children}
    </section>
  );
}

export default function GamesPreview() {
  return (
    <div className="tg-root tg-preview" data-games-preview aria-hidden="true">
      <img className="tg-preview-logo" src="/images/brand/tenka-games.svg" alt="" />
      <GamesOpening />
    </div>
  );
}
