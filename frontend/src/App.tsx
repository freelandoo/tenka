import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { usePageviews } from './lib/usePageviews';
import ConsentBanner from './components/site/ConsentBanner';
import WhatsAppDrawer from './components/site/WhatsAppDrawer';
import SiteLenis from './components/site-transition/SiteLenis';
import Entrada from './nova/Entrada';
import { shouldTrack } from './lib/analytics';
import { gestaoV2 } from './features/panel/gestao';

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

// Área interna (autenticação + Kanban de projetos) — chunk independente,
// nenhum custo para as experiências públicas.
const PanelRoutes = lazyWithRetry(() => import('./pages/panel/PanelRoutes'));
const CardAuthorizationPage = lazyWithRetry(() => import('./pages/CardAuthorizationPage'));

function PanelFallback() {
  return (
    <div
      style={gestaoV2
        ? { backgroundColor: '#f6f5f0', color: '#515d58' }
        : { backgroundColor: '#08090d', color: '#9aa0af' }}
      className="flex min-h-[100dvh] items-center justify-center"
    >
      <p role="status" style={{ fontSize: 15 }}>Abrindo o painel…</p>
    </div>
  );
}

export default function App() {
  usePageviews();

  return (
    // Envolve TODAS as rotas: um erro que escape aqui deixaria o #root vazio, e
    // o usuário veria só o fundo do index.html, sem nada para fazer.
    <RouteErrorBoundary>
      <ConsentBanner />
      <SiteWhatsApp />
      <SiteLenis />
      <Routes>
        {/* A antiga área /admin era pública e sem autenticação. Ela virou
            /painel/admin (login + papel de admin); o redirecionamento fica
            aqui para não deixar link antigo em 404 — e para que digitar a URL
            à mão caia no painel, que sabe quem pode entrar. */}
        <Route path="/admin/*" element={<Navigate to="/painel/admin" replace />} />
        {/* 301 no edge (vercel.json); estes Navigate cobrem navegação interna
            e o `npm run dev`, onde não há redirect do Vercel. */}
        <Route path="/multimidia" element={<Navigate to="/studios" replace />} />
        <Route path="/desenvolvimento" element={<Navigate to="/tech" replace />} />
        <Route path="/tech/sites/quanto-custa" element={<Navigate to="/guias/sites/quanto-custa-um-site" replace />} />
        <Route
          path="/autorizar-cobrancas/:token"
          element={<Suspense fallback={null}><CardAuthorizationPage /></Suspense>}
        />
        <Route
          path="/painel/*"
          element={
            <Suspense fallback={<PanelFallback />}>
              <PanelRoutes />
            </Suspense>
          }
        />
        {/* Tudo que o cliente vê: site, loja e pagamento. */}
        <Route path="*" element={<Entrada />} />
      </Routes>
    </RouteErrorBoundary>
  );
}
