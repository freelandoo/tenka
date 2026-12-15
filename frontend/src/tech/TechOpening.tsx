import type { ReactNode } from 'react';
import { ShowroomBackdrop } from '../components/showroom/ShowroomHero';
import { HERO_BACKDROP } from '../works';
import '../components/showroom/hubs.css';
import './tech.css';

interface OpeningProps {
  onExplore?: () => void;
  children?: ReactNode;
}

export function TechOpening({ onExplore, children }: OpeningProps) {
  const Title = onExplore ? 'h1' : 'p';
  return (
    <section
      id={onExplore ? 'inicio' : undefined}
      className={onExplore ? 'tt-hero sr-hub-hero' : 'tt-hero'}
      aria-labelledby={onExplore ? 'tech-title' : undefined}
    >
      <ShowroomBackdrop
        {...HERO_BACKDROP.tech}
        previewVideo={onExplore ? undefined : '/portfolio/works/v/gs.mp4'}
      />
      <div className="tt-hero-copy">
        <p className="tt-eyebrow tt-mono"><i /> ENGENHARIA DIGITAL / SISTEMAS VIVOS</p>
        {/* O slogan segue sendo o display. A linha `sr-only` entra no texto
            do H1 para que a página tenha um cabeçalho com a palavra-chave —
            ela é lida por leitor de tela e pelo crawler, e o mesmo conteúdo
            aparece visível no parágrafo abaixo e na seção de serviços. */}
        <Title id={onExplore ? 'tech-title' : undefined} className="tt-hero-title">
          <span>TECNOLOGIA</span><span>QUE TOMA</span><span>FORMA<b>.</b></span>
          <span className="sr-only"> — sites, sistemas sob medida, aplicativos e automações com IA</span>
        </Title>
        <p className="tt-hero-summary">Sites, sistemas sob medida, aplicativos e automações com IA: projetamos o ambiente digital inteiro — da primeira tela aos fluxos que mantêm o negócio operando.</p>
        {onExplore && (
          <div className="tt-hero-actions">
            <button className="tt-button tt-mono" type="button" onClick={onExplore}>CONHECER SOLUÇÕES <span>↘</span></button>
            <p className="tt-mono">SITES <b>·</b> SAAS <b>·</b> AUTOMAÇÕES <b>·</b> APLICATIVOS</p>
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

export default function TechPreview() {
  return (
    <div className="tt-root th-live-opening" aria-hidden="true">
      <img className="th-live-opening-logo" src="/images/brand/tenka-tech.svg" alt="" />
      <TechOpening />
    </div>
  );
}
