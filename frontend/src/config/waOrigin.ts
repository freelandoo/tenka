/**
 * Origem dos contatos que chegam pelo WhatsApp.
 *
 * Cada página abre a conversa com um texto que combina com ela e um código no
 * fim: "[N01-B]" = página N01, canal B. O backend lê o código na mensagem que
 * CHEGA (backend/src/whatsapp/siteOrigin.ts) e cria o contato no painel. Código
 * publicado não muda de significado: página nova ganha código novo.
 */
import { whatsappUrl } from './contact';

export interface WaOrigin {
  code: string;
  /** Como a página aparece no painel. */
  label: string;
  /** Primeira frase da conversa, escrita como a pessoa falaria. */
  message: string;
  /** Chamada da gaveta. */
  title: string;
  text: string;
}

const PROJECT = 'Conte o que sua empresa faz e o que você precisa. A conversa é sem compromisso.';

const PAGES: Record<string, WaOrigin> = {
  '/tech/sites': {
    code: 'S01', label: 'Criação de sites',
    message: 'Olá! Quero um site para a minha empresa.',
    title: 'Quer um site para a sua empresa?', text: 'Conte o que você faz e em quais cidades atende.',
  },
  '/tech/sites/climatizacao': {
    code: 'N01', label: 'Sites para climatização',
    message: 'Olá! Tenho uma empresa de climatização e quero um site para receber pedidos de orçamento.',
    title: 'Tem empresa de climatização?', text: 'Conte quais serviços você quer vender mais e onde atende.',
  },
  '/tech/sites/desentupidora': {
    code: 'N02', label: 'Sites para desentupidora',
    message: 'Olá! Tenho uma desentupidora e quero um site para receber chamados.',
    title: 'Tem uma desentupidora?', text: 'Conte quais serviços você faz e onde atende.',
  },
  '/tech/sites/advogados': {
    code: 'N04', label: 'Sites para advogados',
    message: 'Olá! Sou advogado(a) e quero um site para o meu escritório.',
    title: 'Precisa de um site jurídico?', text: 'Conte suas áreas de atuação e onde você atende.',
  },
  '/tech/sites/abc': {
    code: 'N03', label: 'Sites no ABC',
    message: 'Olá! Tenho uma empresa no ABC e quero um site.',
    title: 'Sua empresa fica no ABC?', text: 'Conte o que você faz e em quais cidades atende.',
  },
  '/precos': {
    code: 'P00', label: 'Preços',
    message: 'Olá! Vi os preços de site e quero saber qual plano serve para a minha empresa.',
    title: 'Ficou em dúvida entre os planos?', text: 'Conte o que sua empresa faz e indicamos o que serve, mesmo que seja o menor.',
  },
  '/guias/sites/quanto-custa-um-site': {
    code: 'G01', label: 'Guia: quanto custa um site',
    message: 'Olá! Estou comparando preços de site e quero ajuda para escolher.',
    title: 'Comparando propostas de site?', text: 'Mande o que você precisa e ajudamos a entender o que comparar.',
  },
  '/guias/google/como-aparecer-no-google': {
    code: 'G02', label: 'Guia: como aparecer no Google',
    message: 'Olá! Minha empresa não aparece no Google como eu queria. Podem dar uma olhada?',
    title: 'Sua empresa não aparece?', text: 'Mande o nome da empresa e a cidade para darmos uma primeira olhada.',
  },
  '/guias/google/anuncio-com-cliques-e-sem-contato': {
    code: 'G03', label: 'Guia: anúncio sem contato',
    message: 'Olá! Pago anúncio, recebo cliques e quase ninguém chama. Podem olhar a minha página?',
    title: 'O anúncio traz clique e ninguém chama?', text: 'Mande o link da página e conte qual serviço você anuncia.',
  },
  '/guias/sites/como-passar-credibilidade-na-internet': {
    code: 'G04', label: 'Guia: credibilidade na internet',
    message: 'Olá! Quero que a minha empresa passe mais confiança na internet.',
    title: 'Quer passar mais confiança?', text: 'Mande o nome da empresa e conte o que os clientes costumam perguntar.',
  },
  '/guias/google/meu-site-nao-aparece-no-google': {
    code: 'G06', label: 'Guia: meu site não aparece',
    message: 'Olá! Já tenho um site, mas ele não aparece no Google. Podem dar uma olhada?',
    title: 'Seu site não aparece?', text: 'Mande o endereço do site e diga qual serviço você quer vender.',
  },
  '/guias/google/google-meu-negocio-como-funciona': {
    code: 'G05', label: 'Guia: Google Meu Negócio',
    message: 'Olá! Tenho Google Meu Negócio e quero saber se um site ajudaria a minha empresa.',
    title: 'Tem perfil no Google e não sabe se precisa de site?', text: 'Conte como os clientes chegam hoje. Se o perfil bastar, nós dizemos.',
  },
  '/': { code: 'H00', label: 'Página inicial', message: 'Olá! Vim pelo site da TENKA e quero conversar sobre um projeto.', title: 'Tem um projeto em mente?', text: PROJECT },
  '/contato': { code: 'K00', label: 'Contato', message: 'Olá! Vim pela página de contato da TENKA.', title: 'Prefere falar direto?', text: PROJECT },
  '/loja': { code: 'L00', label: 'Loja', message: 'Olá! Vim pela loja e quero conversar sobre um projeto.', title: 'Não achou o que procura?', text: PROJECT },
};

/** Páginas sem texto próprio: vale o maior prefixo. */
const SECTIONS: Record<string, WaOrigin> = {
  '/guias': { code: 'G00', label: 'Outros guias', message: 'Olá! Li um guia no site da TENKA e quero tirar uma dúvida.', title: 'Ficou com alguma dúvida?', text: 'Pergunte por aqui, sem compromisso.' },
  '/projetos': { code: 'C00', label: 'Projetos e cases', message: 'Olá! Vi um projeto no site da TENKA e quero algo parecido.', title: 'Quer algo parecido?', text: PROJECT },
  '/games': { code: 'J00', label: 'TENKA Games', message: 'Olá! Vim pela TENKA Games e quero conversar sobre um projeto.', title: 'Tem um projeto em mente?', text: PROJECT },
  '/studios': { code: 'T00', label: 'TENKA Studios', message: 'Olá! Vim pela TENKA Studios e quero conversar sobre um projeto.', title: 'Tem um projeto em mente?', text: PROJECT },
  '/tech': { code: 'D00', label: 'TENKA Tech', message: 'Olá! Vim pela TENKA Tech e quero conversar sobre um projeto.', title: 'Tem um projeto em mente?', text: PROJECT },
};

const OTHER: WaOrigin = { code: 'X00', label: 'Outras páginas', message: 'Olá! Vim pelo site da TENKA.', title: 'Quer falar com a TENKA?', text: PROJECT };

/** Botões com assunto próprio dentro de `/precos`. */
export const PLAN_CODES = { essencial: 'P01', premium: 'P02', experiencia: 'P03', hospedagem: 'P04', variasPaginas: 'P05' } as const;

const EXTRA_LABELS: Record<string, string> = {
  P01: 'Preços: Essencial', P02: 'Preços: Premium', P03: 'Preços: Experiência',
  P04: 'Preços: hospedagem', P05: 'Preços: site com várias páginas',
};

export const ORIGINS: WaOrigin[] = [...Object.values(PAGES), ...Object.values(SECTIONS), OTHER];

const clean = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

/** Origem com texto próprio da página, se houver. */
export const ownOrigin = (path: string): WaOrigin | undefined => PAGES[clean(path)];

export function originFor(path: string): WaOrigin {
  const p = clean(path);
  const section = Object.keys(SECTIONS).find((key) => p === key || p.startsWith(`${key}/`));
  return PAGES[p] ?? (section ? SECTIONS[section]! : OTHER);
}

export const originLabel = (code: string): string =>
  ORIGINS.find((o) => o.code === code)?.label ?? EXTRA_LABELS[code] ?? code;

export const CHANNELS: Record<string, string> = {
  B: 'Busca', A: 'Anúncio', S: 'Rede social', I: 'Assistente de IA', R: 'Outro site', D: 'Direto',
};

const host = (pattern: string) => new RegExp(`(^|\\.)(${pattern})$`);
const AI = host('chatgpt\\.com|openai\\.com|perplexity\\.ai|gemini\\.google\\.com|copilot\\.microsoft\\.com|claude\\.ai');
const SEARCH = host('google\\.[a-z.]+|bing\\.com|duckduckgo\\.com|yahoo\\.com|ecosia\\.org|search\\.brave\\.com');
const SOCIAL = host('instagram\\.com|facebook\\.com|linkedin\\.com|lnkd\\.in|youtube\\.com|tiktok\\.com|t\\.co|x\\.com');

/** Canal da visita, ou '' quando não dá para saber (ex.: aba aberta a partir do próprio site). */
export function channelOf(search: string, referrer: string, ownHost: string): string {
  const q = new URLSearchParams(search);
  const medium = (q.get('utm_medium') ?? '').toLowerCase();
  if (q.has('gclid') || q.has('gbraid') || q.has('wbraid') || /^(cpc|ppc|paid|ads?)/.test(medium)) return 'A';
  if (medium === 'organic') return 'B';
  if (/social/.test(medium) || q.has('fbclid')) return 'S';
  if (!referrer) return 'D';
  let from: string;
  try {
    from = new URL(referrer).hostname;
  } catch {
    return '';
  }
  if (from === ownHost) return '';
  if (AI.test(from)) return 'I';
  if (SEARCH.test(from)) return 'B';
  if (SOCIAL.test(from)) return 'S';
  return 'R';
}

// Lido uma vez, na chegada: a navegação da SPA troca a URL e apagaria os parâmetros.
// Fica só em memória e só sai daqui no texto que a própria pessoa vê e envia.
const CHANNEL = typeof window === 'undefined'
  ? ''
  : channelOf(window.location.search, document.referrer, window.location.hostname);

/** Link do WhatsApp com o código da página no fim da mensagem. */
export function siteWhatsappUrl(origin: Pick<WaOrigin, 'code' | 'message'>): string {
  return whatsappUrl(`${origin.message} [${origin.code}${CHANNEL ? `-${CHANNEL}` : ''}]`);
}
