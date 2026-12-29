/**
 * Onde a cortina de transição e o Lenis global entram (fatia V3).
 * Separado dos componentes para testar sem DOM.
 */

const isInternal = (p: string) => p.startsWith('/painel') || p.startsWith('/autorizar-cobrancas');

const norm = (p: string) => p.replace(/\/+$/, '') || '/';

export function smoothScrollAllowed(pathname: string): boolean {
  return !isInternal(norm(pathname));
}

/**
 * Cortina só entre páginas do site público. Entrar ou sair do painel tem a
 * tela de carregamento dele; trocar só a âncora ou a query não é troca de página.
 */
export function curtainAllowed(from: string, to: string): boolean {
  const a = norm(from);
  const b = norm(to);
  if (a === b) return false;
  return !isInternal(a) && !isInternal(b);
}

/** Rótulo da cortina: o destino em caixa alta, como um caminho de terminal. */
export function curtainLabel(pathname: string): string {
  const p = norm(pathname);
  return p === '/' ? '/HOME' : p.toUpperCase();
}
