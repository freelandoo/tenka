import type { ReactNode } from 'react';
import { ShowroomBackdrop } from '../components/showroom/ShowroomHero';
import { HERO_BACKDROP } from '../works';
import '../components/showroom/hubs.css';
import './multimedia.css';

interface OpeningProps {
  onExplore?: () => void;
  children?: ReactNode;
}

export function StudiosOpening({ onExplore, children }: OpeningProps) {
  const Title = onExplore ? 'h1' : 'p';
  return (
    <section
      id={onExplore ? 'inicio' : undefined}
      className={onExplore ? 'ts-hero sr-hub-hero' : 'ts-hero'}
      aria-labelledby={onExplore ? 'studios-title' : undefined}
    >
      <ShowroomBackdrop
        {...HERO_BACKDROP.studios}
        previewVideo={onExplore ? undefined : '/portfolio/works/v/innovation.mp4'}
      />
      <div className="ts-hero-shade" aria-hidden="true" />
      <div className="ts-hero-grid" aria-hidden="true" />
      <div className="ts-light ts-light--one" aria-hidden="true" />
      <div className="ts-light ts-light--two" aria-hidden="true" />
      <div className="ts-hero-copy">
        <p className="ts-eyebrow ts-mono"><span /> VISUALIZAÇÃO <b>•</b> DESIGN <b>•</b> MOVIMENTO</p>
        <Title id={onExplore ? 'studios-title' : undefined} className="ts-hero-title">
          <span>IDEIAS QUE</span>
          <span>GANHAM</span>
          <span>PRESENÇA<span className="ts-terminal" aria-hidden="true" /></span>
          <span className="sr-only"> — maquetes 3D, animação 3D, mockup de produto e identidade visual</span>
        </Title>
        <p className="ts-hero-summary">Maquetes 3D, animações 3D, mockup digital de produtos, identidade visual e branding: construímos imagens, formas e sistemas visuais para tornar o que ainda é ideia impossível de ignorar.</p>
        {onExplore && (
          <button className="ts-primary-button ts-mono" type="button" onClick={onExplore}>
            VER PROJETOS <span>↘</span>
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

export default function StudiosPreview() {
  return (
    <div className="ts-root th-live-opening" aria-hidden="true">
      <img className="th-live-opening-logo" src="/images/brand/tenka-studios.svg" alt="" />
      <StudiosOpening />
    </div>
  );
}
