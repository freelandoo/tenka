import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import HomePage from './pages/HomePage';
import ContactPage from './pages/ContactPage';
import SobrePage from './pages/SobrePage';
import ProjetosPage from './pages/ProjetosPage';
import ServicePage from './pages/ServicePage';
import PoliticaPrivacidadePage from './pages/PoliticaPrivacidadePage';
import NotFoundPage from './pages/NotFoundPage';
import { SERVICE_ROUTES } from './seo/services';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { usePageviews } from './lib/usePageviews';
import ConsentBanner from './components/site/ConsentBanner';
import WhatsAppDrawer from './components/site/WhatsAppDrawer';
import SiteParticles from './components/site-particles/SiteParticles';
import RouteTransition from './components/site-transition/RouteTransition';
import SiteLenis from './components/site-transition/SiteLenis';
import { shouldTrack } from './lib/analytics';

/**
 * Botão de WhatsApp em todo o site público. Fora da área interna pela mesma
 * régua do aviso de cookies e do GA (`shouldTrack`): o painel é ferramenta de
 * trabalho, não vitrine. Montado uma vez aqui, não por página — a gaveta
 * lembra que já abriu na sessão mesmo trocando de rota.
 */
function SiteWhatsApp() {
  const { pathname } = useLocation();
  if (!shouldTrack(pathname)) return null;
  const page = pathname.split('/')[1] || 'home';
  return <WhatsAppDrawer source={`site_${page}`} path={pathname} />;
}

// The Games experience bundles Three.js/GSAP/Lenis — lazy-loaded so the rest
// of the site pays nothing for it.
//
// `lazyWithRetry` e não `lazy`: numa aba em segundo plano o Chrome aborta o
// download do chunk, e um `lazy` cru derruba a árvore inteira quando isso
// acontece — a tela some e sobra o laranja do index.html.
const GamesPage = lazyWithRetry(() => import('./pages/GamesPage'));
const DesenvolvimentoPage = lazyWithRetry(() => import('./pages/DesenvolvimentoPage'));
const MultimidiaPage = lazyWithRetry(() => import('./pages/MultimidiaPage'));
// /precos carrega GSAP e (sob demanda, dentro dela) o three do holograma.
const PrecosPage = lazyWithRetry(() => import('./pages/PrecosPage'));
// /loja: vitrine com cards 3D (o three só baixa no desktop, dentro dela).
const LojaPage = lazyWithRetry(() => import('./pages/LojaPage'));
const LojaPedidoPage = lazyWithRetry(() => import('./pages/LojaPedidoPage'));
const FinancePaymentPage = lazyWithRetry(() => import('./pages/FinancePaymentPage'));
const ClientLinkPaymentPage = lazyWithRetry(() => import('./pages/ClientLinkPaymentPage'));
const LojaPagarPage = lazyWithRetry(() => import('./pages/LojaPagarPage'));
const LojaClienteLinkPage = lazyWithRetry(() => import('./pages/LojaClienteLinkPage'));
const LojaConvitePage = lazyWithRetry(() => import('./pages/LojaConvitePage'));
// Páginas de construção ("como foi feito") — GSAP, só quando alguém abre uma.
const CasePage = lazyWithRetry(() => import('./pages/CasePage'));
// Prévia da nova experiência 3D (docs/nova-experiencia/ARQUITETURA.md).
const NovaPagina = lazyWithRetry(() => import('./nova/NovaPagina'));
// Guias de SEO (frente S).
const GuidePage = lazyWithRetry(() => import('./pages/GuidePage'));

// Área interna (autenticação + Kanban de projetos) — chunk independente,
// nenhum custo para as experiências públicas.
const PanelRoutes = lazyWithRetry(() => import('./pages/panel/PanelRoutes'));
const CardAuthorizationPage = lazyWithRetry(() => import('./pages/CardAuthorizationPage'));

function PanelFallback() {
  return (
    <div
      style={{ backgroundColor: '#08090d', color: '#9aa0af' }}
      className="flex min-h-[100dvh] items-center justify-center"
    >
      <p style={{ fontFamily: "'IBM Plex Mono', monospace", letterSpacing: '0.3em', fontSize: 11 }}>
        ABRINDO PAINEL TENKA...
      </p>
    </div>
  );
}

function GamesFallback() {
  return (
    <div
      style={{ backgroundColor: '#050505', color: '#98989F' }}
      className="flex min-h-screen items-center justify-center"
    >
      <p style={{ fontFamily: "'IBM Plex Mono', monospace", letterSpacing: '0.3em', fontSize: 11 }}>
        CARREGANDO TENKA SYSTEM...
      </p>
    </div>
  );
}

function TechnologyFallback() {
  return (
    <div
      style={{ backgroundColor: '#020708', color: '#8BA3A0' }}
      className="flex min-h-[100dvh] items-center justify-center"
    >
      <p style={{ fontFamily: "'IBM Plex Mono', monospace", letterSpacing: '0.3em', fontSize: 11 }}>
        INICIALIZANDO BUILD ENGINE...
      </p>
    </div>
  );
}

function MultimediaFallback() {
  return <div className="flex min-h-[100dvh] items-center justify-center bg-[#0b0b0d] text-[#aaa8a6]"><p style={{ fontFamily: "'IBM Plex Mono', monospace", letterSpacing: '0.3em', fontSize: 11 }}>ABRINDO TENKA STUDIOS...</p></div>;
}

export default function App() {
  usePageviews();

  return (
    // Envolve TODAS as rotas: um erro que escape aqui deixaria o #root vazio, e
    // o usuário veria só o fundo laranja do index.html, sem nada para fazer.
    <RouteErrorBoundary>
      <ConsentBanner />
      <SiteWhatsApp />
      <SiteParticles />
      <SiteLenis />
      <RouteTransition />
      <Routes>
        <Route path="/" element={<HomePage />} />
        {/* A antiga área /admin era pública e sem autenticação. Ela virou
            /painel/admin (login + papel de admin); o redirecionamento fica
            aqui para não deixar link antigo em 404 — e para que digitar a URL
            à mão caia no painel, que sabe quem pode entrar. */}
        <Route path="/admin/*" element={<Navigate to="/painel/admin" replace />} />
        <Route
          path="/games"
          element={
            <Suspense fallback={<GamesFallback />}>
              <GamesPage />
            </Suspense>
          }
        />
        {/* /multimidia e /desenvolvimento serviam o MESMO componente de
            /studios e /tech, em URLs diferentes e sem canonical — conteúdo
            duplicado por construção. Agora são 301 no edge (vercel.json); estes
            Navigate cobrem navegação interna e o `npm run dev`, onde não há
            redirect do Vercel. */}
        <Route path="/multimidia" element={<Navigate to="/studios" replace />} />
        <Route path="/desenvolvimento" element={<Navigate to="/tech" replace />} />
        <Route path="/tech/sites/quanto-custa" element={<Navigate to="/guias/sites/quanto-custa-um-site" replace />} />
        <Route
          path="/studios"
          element={
            <Suspense fallback={<MultimediaFallback />}>
              <MultimidiaPage />
            </Suspense>
          }
        />
        <Route
          path="/tech"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <DesenvolvimentoPage />
            </Suspense>
          }
        />
        {/* Páginas de serviço — uma URL por intenção comercial. Todas usam o
            mesmo template; o conteúdo vem de seo/services.ts, e o ServicePage
            resolve qual é pelo pathname. */}
        {SERVICE_ROUTES.map((route) => (
          <Route key={route.path} path={route.path} element={<ServicePage />} />
        ))}
        <Route path="/sobre" element={<SobrePage />} />
        <Route path="/projetos" element={<ProjetosPage />} />
        <Route path="/guias" element={<Suspense fallback={<TechnologyFallback />}><GuidePage /></Suspense>} />
        <Route path="/guias/*" element={<Suspense fallback={<TechnologyFallback />}><GuidePage /></Suspense>} />
        <Route
          path="/projetos/:slug"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <CasePage />
            </Suspense>
          }
        />
        <Route path="/contato" element={<ContactPage />} />
        <Route
          path="/precos"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <PrecosPage />
            </Suspense>
          }
        />
        <Route
          path="/loja"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaPage />
            </Suspense>
          }
        />
        {/* Link de pagamento de um ou mais produtos (gerado no painel, noindex). */}
        <Route path="/cobrar/:token" element={<Suspense fallback={<TechnologyFallback />}><FinancePaymentPage /></Suspense>} />
        <Route path="/mensalidade/:token" element={<Suspense fallback={<TechnologyFallback />}><FinancePaymentPage /></Suspense>} />
        <Route path="/pagar/:token" element={<Suspense fallback={<TechnologyFallback />}><ClientLinkPaymentPage /></Suspense>} />
        <Route
          path="/loja/pagar"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaPagarPage />
            </Suspense>
          }
        />
        <Route
          path="/loja/pagar/:slug"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaPagarPage />
            </Suspense>
          }
        />
        {/* Link único e persistente de um cliente para um conjunto (gerado no painel, noindex). */}
        <Route
          path="/loja/c/:token"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaClienteLinkPage />
            </Suspense>
          }
        />
        {/* Volta do Mercado Pago (link com segredo, noindex). */}
        <Route
          path="/loja/pedido/:id"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaPedidoPage />
            </Suspense>
          }
        />
        <Route
          path="/loja/convite/:token"
          element={
            <Suspense fallback={<TechnologyFallback />}>
              <LojaConvitePage />
            </Suspense>
          }
        />
        <Route path="/politica-de-privacidade" element={<PoliticaPrivacidadePage />} />
        <Route
          path="/autorizar-cobrancas/:token"
          element={<Suspense fallback={<PanelFallback />}><CardAuthorizationPage /></Suspense>}
        />
        <Route
          path="/painel/*"
          element={
            <Suspense fallback={<PanelFallback />}>
              <PanelRoutes />
            </Suspense>
          }
        />
        {(['group', 'tech', 'studios', 'games'] as const).map((divisao) => (
          <Route
            key={divisao}
            path={divisao === 'group' ? '/novo' : `/novo/${divisao}`}
            element={<Suspense fallback={null}><NovaPagina key={divisao} divisao={divisao} /></Suspense>}
          />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </RouteErrorBoundary>
  );
}
