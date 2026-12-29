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
const Privacidade = lazyWithRetry(() => import('./paginas/Privacidade'));
const Loja = lazyWithRetry(() => import('../pages/LojaPage'));
const LojaPagar = lazyWithRetry(() => import('../pages/LojaPagarPage'));
const LojaCliente = lazyWithRetry(() => import('../pages/LojaClienteLinkPage'));
const LojaPedido = lazyWithRetry(() => import('../pages/LojaPedidoPage'));
const LojaConvite = lazyWithRetry(() => import('../pages/LojaConvitePage'));
const Cobranca = lazyWithRetry(() => import('../pages/FinancePaymentPage'));
const CobrancaCliente = lazyWithRetry(() => import('../pages/ClientLinkPaymentPage'));
const NaoAchou = lazyWithRetry(() => import('./paginas/NaoAchou'));

/** Todas as páginas que o cliente vê. O Suspense fica em `Entrada`. */
export default function NovaRotas() {
  return (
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
      <Route path="politica-de-privacidade" element={<Privacidade />} />
      <Route path="loja" element={<Loja />} />
      {/* Links de pagamento e de convite: gerados no painel, noindex. */}
      <Route path="loja/pagar" element={<LojaPagar />} />
      <Route path="loja/pagar/:slug" element={<LojaPagar />} />
      <Route path="loja/c/:token" element={<LojaCliente />} />
      <Route path="loja/pedido/:id" element={<LojaPedido />} />
      <Route path="loja/convite/:token" element={<LojaConvite />} />
      <Route path="cobrar/:token" element={<Cobranca />} />
      <Route path="mensalidade/:token" element={<Cobranca />} />
      <Route path="pagar/:token" element={<CobrancaCliente />} />
      <Route path="*" element={<NaoAchou />} />
    </Routes>
  );
}
