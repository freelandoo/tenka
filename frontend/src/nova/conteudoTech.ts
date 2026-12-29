import { routeFor } from '../seo/routes';
import type { Ramo } from './contrato';

/** Fatos do Coliseu e da VivaAr: `cases/coliseu.ts` e `cases/vivaar.ts`. */

export const FRENTES: { titulo: string; texto: string; link: string; rota: string; exemplo: Record<Ramo, string> }[] = [
  {
    titulo: 'Ser encontrado.',
    texto: 'Um site com página própria para cada serviço e caminho curto até o seu WhatsApp.',
    link: 'Criação de sites',
    rota: '/tech/sites',
    exemplo: {
      oficina: 'Quem procura troca de embreagem encontra uma página só sobre isso.',
      clinica: 'Quem procura um tratamento entende como ele é feito antes de marcar.',
      loja: 'Quem procura o produto encontra foto, preço e o botão para comprar.',
    },
  },
  {
    titulo: 'Responder na hora.',
    texto: 'Atendimento com IA no WhatsApp e no site. Quando a conversa pede uma pessoa, passa para a sua equipe.',
    link: 'Automação e agentes de IA',
    rota: '/tech/automacoes-e-agentes-de-ia',
    exemplo: {
      oficina: 'O cliente conta o defeito à noite e de manhã a equipe já sabe qual é o carro.',
      clinica: 'A pessoa pede um horário às dez da noite e já vê os que estão livres.',
      loja: 'A pergunta sobre tamanho ou entrega é respondida com o estoque de verdade.',
    },
  },
  {
    titulo: 'Parar de copiar e colar.',
    texto: 'Um sistema que segue o jeito da sua empresa: cadastro, cobrança e operação na mesma tela.',
    link: 'Sistemas sob medida',
    rota: '/tech/sistemas-sob-medida',
    exemplo: {
      oficina: 'Cada carro aparece com a etapa, a peça que falta e o prazo.',
      clinica: 'Agenda, ficha e pagamento do paciente ficam no mesmo lugar.',
      loja: 'A venda baixa o estoque e avisa quem separa o pedido.',
    },
  },
];

export const COLISEU_ESTAGIOS = [
  { nome: 'Captação', texto: 'Cada interessado entra com a origem registrada.' },
  { nome: 'Matrícula', texto: 'Plano e contrato no mesmo cadastro.' },
  { nome: 'Cobrança', texto: 'Vencimento e atraso acompanhados todo mês.' },
  { nome: 'Retenção', texto: 'Quem sumiu há 7, 14 ou 21 dias aparece para a recepção chamar.' },
];

export const PASSOS = [
  { title: 'Conversa', description: 'Você conta como a empresa funciona hoje e o que mais atrapalha.' },
  { title: 'Plano', description: 'Cortamos o que não precisa existir e definimos o que fazer primeiro.' },
  { title: 'Construção', description: 'Entregamos em partes. Você usa, comenta e revisa antes de ir ao ar.' },
  { title: 'No ar', description: 'Acompanhamos o uso real e ajustamos o que só aparece no dia a dia.' },
];

/** As mesmas respostas já publicadas nas páginas de serviço, para não haver duas versões. */
const duvidas = (rota: string, trechos: string[]) =>
  (routeFor(rota)?.faq ?? []).filter((f) => trechos.some((t) => f.question.includes(t)));

export const DUVIDAS = [
  ...duvidas('/tech/sites', ['primeiro no Google', 'Google Meu Negócio', 'fora de São Paulo']),
  ...duvidas('/tech/automacoes-e-agentes-de-ia', ['automação errar', 'Meus dados']),
];
