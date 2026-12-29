import type { ReactNode } from 'react';
import Elo from '../Elo';

/** Abertura das páginas internas: trilha, título, texto e uma mídia opcional ao lado. */
export function Topo({ trilha = [], titulo, texto, acoes, midia }: {
  trilha?: { para: string; nome: string }[];
  titulo: string;
  texto?: ReactNode;
  acoes?: ReactNode;
  midia?: ReactNode;
}) {
  return (
    <section className="nt-topo" data-midia={!!midia}>
      <div>
        <nav aria-label="Trilha" className="nt-trilha">
          {[{ para: '/', nome: 'Início' }, ...trilha].map((t) => <Elo key={t.para} para={t.para}>{t.nome}</Elo>)}
        </nav>
        <h1>{titulo}</h1>
        {texto && <p>{texto}</p>}
        {acoes && <div className="nv-acoes">{acoes}</div>}
      </div>
      {midia}
    </section>
  );
}

/** Título de um lado, conteúdo do outro: o corpo de leitura das páginas internas. */
export function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="nt-secao nt-bloco">
      <h2>{titulo}</h2>
      <div>{children}</div>
    </section>
  );
}

export function Itens({ itens }: { itens: { title: string; body: string }[] }) {
  return (
    <ul className="nt-itens">
      {itens.map((i) => (
        <li key={i.title}>
          <h3>{i.title}</h3>
          <p>{i.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function Atalhos({ itens }: { itens: { to: string; label: string }[] }) {
  return (
    <ul className="nt-atalhos">
      {itens.map((l) => <li key={l.to}><Elo para={l.to}>{l.label}</Elo></li>)}
    </ul>
  );
}
