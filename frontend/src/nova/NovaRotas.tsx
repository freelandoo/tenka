import { Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import { SERVICE_ROUTES } from '../seo/services';
import NovaPagina from './NovaPagina';

const Servico = lazyWithRetry(() => import('./paginas/Servico'));
const Projetos = lazyWithRetry(() => import('./paginas/Projetos'));
const Projeto = lazyWithRetry(() => import('./paginas/Projeto'));
const Precos = lazyWithRetry(() => import('./paginas/Precos'));
const Contato = lazyWithRetry(() => import('./paginas/Contato'));
const Sobre = lazyWithRetry(() => import('./paginas/Sobre'));
const Guia = lazyWithRetry(() => import('./paginas/Guia'));
const NaoAchou = lazyWithRetry(() => import('./paginas/NaoAchou'));

/** O fundo do site atual é quase preto: sem isto, cada página nova piscaria. */
const FUNDO = <div style={{ minHeight: '100dvh', background: '#f6ebde' }} />;

/** O site novo inteiro, montado em `/novo/*` enquanto as rotas oficiais não trocam. */
export default function NovaRotas() {
  return (
    <Suspense fallback={FUNDO}>
      <Routes>
        <Route index element={<NovaPagina key="group" divisao="group" />} />
        {(['tech', 'studios', 'games'] as const).map((d) => (
          <Route key={d} path={d} element={<NovaPagina key={d} divisao={d} />} />
        ))}
        {SERVICE_ROUTES.map((r) => <Route key={r.path} path={r.path.slice(1)} element={<Servico />} />)}
        <Route path="projetos" element={<Projetos />} />
        <Route path="projetos/:slug" element={<Projeto />} />
        <Route path="precos" element={<Precos />} />
        <Route path="contato" element={<Contato />} />
        <Route path="sobre" element={<Sobre />} />
        <Route path="guias/*" element={<Guia />} />
        <Route path="*" element={<NaoAchou />} />
      </Routes>
    </Suspense>
  );
}
