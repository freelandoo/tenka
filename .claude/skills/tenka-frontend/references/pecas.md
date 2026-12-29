# Peças prontas

Caminhos a partir de `frontend/src`. Abra o arquivo antes de usar: as propriedades estão tipadas lá.

## Estrutura
| Preciso de | Use |
|---|---|
| Cabeçalho, cores, rodapé e SEO da página | `nova/Casca.tsx`, com `divisao` |
| Rota nova | `nova/NovaRotas.tsx`; página em `nova/paginas/`, carregada com `lazyWithRetry` |
| Topo de página interna, com mídia ao lado | `Topo` em `nova/paginas/Interna.tsx` |
| Título de um lado e texto do outro | `Bloco`, no mesmo arquivo |
| Lista de itens; atalhos para outras páginas | `Itens`, `Atalhos`, no mesmo arquivo |
| Link interno ou externo | `nova/Elo.tsx` |

Modelos para copiar: `paginas/Servico.tsx` (interna completa), `paginas/Sobre.tsx` (simples), `TechSecoes.tsx` (seções de divisão).

## Conteúdo
| Preciso de | Use |
|---|---|
| Vídeo de projeto que só baixa perto da tela | `Video` em `nova/Blocos.tsx` |
| Imagens com legenda; passos; perguntas; lista grande de serviços | `Imagens`, `Passos`, `Duvidas`, `Servicos`, no mesmo arquivo |
| Chamada final; botão do WhatsApp com origem rastreada | `Final`, `BotaoWhatsapp`, no mesmo arquivo |
| Grade de projetos reais | `nova/Obras.tsx` |
| Planos de site | `nova/Planos.tsx` |
| Escolha entre opções | `nova/Opcoes.tsx` |
| Logo; redes sociais | `nova/Logo.tsx`; `nova/Redes.tsx` |
| Objeto 3D que gira e tem uma ação | `nova/ObjetoVivo.tsx`: catraca, maquete, oculos, fliperama, simbolo |

## De onde vem o texto
Não copie texto para dentro da página; importe da fonte, para o site e o Google dizerem a mesma coisa.

| Assunto | Fonte |
|---|---|
| Título, descrição e dúvidas por rota | `seo/routes.ts`, `seo/services.ts` |
| Projetos e estudos de caso | `works/`, `cases/` |
| Guias | `guides/content.ts` |
| Preço | `pricing/plans.ts`, `nova/parcelas.ts` |
| Aberturas e divisões | `nova/conteudo.ts` |
| Telefone, e-mail, redes | `config/contact.ts` |

## Estilo
- `nova/nova.css` (`nv-`): variáveis, cabeçalho, botões, abertura e molduras 3D. `nova/secoes.css` (`nt-`): seções.
- Botões: `nv-botao` (ação principal, um por seção), `nv-secundario`, `nv-link`.
- Seção: `nt-secao`. Duas colunas: `nt-duo`. Escura: some `nt-escura`, que troca as variáveis sozinha.
- Quebra principal em 860 px. Lateral sempre `var(--nv-lado)`. Resposta ao toque em 160 a 220 ms, com `cubic-bezier(.23, 1, .32, 1)`.
- Loja e pagamento: ajuste na seção "pele nova", no fim de `store/store.css`.
