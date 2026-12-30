# Nova experiência 3D da Tenka — arquitetura

É o visual oficial de tudo que o cliente vê desde 29/12/2026. Os endereços `/novo/*` da prévia redirecionam para os oficiais.
Para trabalhar nele, use a skill `tenka-frontend`.

## Como voltar ao visual antigo
O visual e o preço estão em commits separados, então dá para voltar um sem o outro.

1. **Na hora:** Vercel, projeto do site, Deployments, versão anterior, *Instant Rollback*. Volta o site inteiro; a loja continua cobrando R$ 400, porque o preço está no banco.
2. **De vez:** `git revert 3d83670` em `master` e push. O visual antigo volta e o Essencial continua R$ 400. Ensaiado em 29/12/2026: build e 120 testes passaram. Apague também `frontend/src/nova/regras.test.ts`, que cobra regras do visual novo.
3. **Preço também:** `git revert 2b80259` e uma migração nova voltando `price_cents` para 30000. Não apague a 0095, que já rodou.

A tag `site-antigo` marca a última versão publicada antes da troca.

## Direção
Mockups do Codex de 10/12/2026 (`~/.codex/visualizations/2026/12/10/01a26207…/tenka-reposicionamento`), aprovados em 28/12/2026,
com a cor oficial de cada divisão: Tech ciano, Studios vermelho, Games laranja. Group é neutro e recebe as três.

| Página | A pessoa faz | A cena responde |
|---|---|---|
| Group | aponta para uma divisão | o módulo acende e avança |
| Tech | arrasta o divisor e escolhe o ramo | mesma bancada, bagunçada e organizada |
| Studios | percorre esboço, forma, acabamento e pede outra forma | embalagem gerada por semente |
| Games | dirige uma empilhadeira | galpão gerado por semente, com entregas |

Não há pessoas nas cenas: figura humana procedural fica com cara de boneco. Os objetos contam a história.

## Decisões
| Decisão | Por quê |
|---|---|
| Geometria e textura procedurais, sem modelo baixado | Só código trafega, e a variação por semente sai de graça. Se um objeto não alcançar a qualidade, a exceção é GLB com Meshopt + KTX2 |
| Texturas assadas uma vez na GPU (render target), não ruído por pixel a cada quadro | Custo pago uma vez, na abertura |
| `WebGLRenderer` (WebGL2) | A documentação do three ainda chama o `WebGPURenderer` de experimental |
| three puro, sem R3F, dentro de `nova/cena` | Controle do laço de desenho e pacote menor; precedente em `store/three` e `tabloid/hologram` |
| Desenho sob demanda | Cena parada não gasta GPU nem bateria |
| Sem pós-processamento; sombra estática calculada uma vez | Maior custo por pixel em notebook simples |
| Corte antes/depois por `scissor` | Cada metade só pinta seus pixels |
| Cena num Web Worker com `OffscreenCanvas`; sem suporte, roda na página | Preparar texturas e luz travava a página de 0,6 a 0,85 s na primeira abertura; no worker, zero |
| Imagem estática primeiro, 3D depois | Texto e LCP não esperam o three; é também o plano B sem WebGL |

## Orçamento (medido com `estatisticas()`)
| | alto | medio | baixo |
|---|---|---|---|
| DPR máximo | 1,75 | 1,35 | 1 |
| Chamadas de desenho | 120 | 90 | 60 |
| Triângulos | 180 mil | 110 mil | 50 mil |
| Textura assada | 1024 | 512 | 256 |
| Sombra | 2048 | 1024 | sem |

Se o quadro médio passar de 24 ms, a cena reduz o DPR em degraus. Parada, desenha 0 quadros.

## Quem faz o quê
| | Dono | Arquivos |
|---|---|---|
| Direção, layout, texto, acessibilidade, integração, revisão | Claude (líder) | `frontend/src/nova/*` |
| Cenas 3D, geração procedural, desempenho | Codex | `frontend/src/nova/cena/**` |
| Contrato | Claude decide, Codex propõe | `frontend/src/nova/contrato.ts` |

Ciclo: Claude escreve o briefing → Codex constrói → Claude mede, fotografa e devolve a crítica na mesma sessão do Codex
(`codex exec resume <id> -i captura.png`) → repete até aceitar. Só o Claude faz commit.
Registro das rodadas em `CONVERSA.md`.

## Erros
Sem WebGL2, economia de dados, contexto perdido ou falha no download: fica a imagem estática e todos os links funcionam.
Movimento reduzido: a cena muda de estado sem animar.

## Aceite
1. Orçamento cumprido nas quatro cenas e 0 quadros com a cena parada.
2. `three` fora do pacote inicial.
3. Tudo que se faz arrastando também se faz por teclado.
4. Sem rolagem horizontal em 390 px; sem erro no console.
5. Trocar de página dez vezes não acumula geometria nem contexto.

## Medição (29/12/2026, Chrome, Intel UHD, build de produção)
- Primeira abertura com shaders inéditos: nenhuma tarefa longa na página; a cena fica pronta em 1,1 a 1,8 s. Ainda há um salto visual único de até 0,5 s, porque a GPU é compartilhada.
- Jogo completo: 140 fps. Cena parada: 0 quadros novos.
- 12 trocas de página: mesmas geometrias em cada volta, um único canvas vivo e 41 MB de memória.
- Falta medir em celular físico e em computador antigo.

Para refazer as imagens de `public/nova/`: capturar o canvas em 1100x800 (Group em 1400x560; objetos na pose `inicio` de `ObjetoVivo.tsx`), WebP com transparência.

### Site completo (29/12/2026, mesma máquina)
- 71 páginas em 390 e 1366 px: sem rolagem lateral, um título principal em cada e nenhum link interno para página inexistente.
- Games, a página com mais 3D, rolada de ponta a ponta e de volta: quadro mediano de 8,3 ms, pior de 29 ms, nenhuma tarefa longa.
- No máximo 3 cenas novas vivas ao mesmo tempo; a contagem volta ao mesmo valor em três voltas.
- O envio do formulário de contato não foi testado, porque grava no sistema real. A lógica foi movida sem alteração para `hooks/useContactForm.ts`.

## Etapas
1. Aberturas (feita). 2. Páginas públicas em `/novo` (feita em 29/12/2026). 3. Ajuste dos objetos com o operador, revisão dos textos e SEO. 4. Troca das rotas oficiais (feita em 29/12/2026, com loja, pagamento e privacidade).

Continuam com visual próprio: Innovation Week e painel. O editor do hero (`/painel/admin/site`) só afetava a home antiga e não muda a nova.

## Páginas
- `NovaRotas.tsx`: todas as rotas públicas. `Casca.tsx`: cabeçalho, menu, cores e rodapé.
- `Elo.tsx`: link interno ou externo.
- Divisões: `TechSecoes`, `StudiosSecoes`, `GamesSecoes`, `GroupSecoes`. Internas: `paginas/`, uma por tipo.
- O conteúdo vem das fontes do site atual (`seo/`, `cases/`, `guides/`, `works/`, `pricing/`, `data/positioning`). Nada foi copiado.
- `ObjetoVivo.tsx`: objeto 3D que gira e tem uma ação. O modelo fica em `cena/objetos/`; nome, ação e pose inicial, em `OBJETOS`.
- `Logo.tsx`: traçado original de `public/images/brand/`. Não usar `components/TenkaSymbol.tsx`, que é um redesenho diferente da marca.
- `Entrada.tsx`: tela de carregamento. O símbolo se monta uma vez (0,95 s) enquanto a página e o 3D chegam por baixo.
- `parcelas.ts`: 6x no cartão com a conta do link de pagamento (taxa de 4,98% repassada). Os juros do Mercado Pago não entram, porque só aparecem no pagamento. A página de preços abre em Mensalidade (parcela + hospedagem por 6 meses, depois só a hospedagem) e tem o modo Pagamento único (hospedagem a partir do 2º mês).
- Os exemplos por ramo da Tech são ilustrativos, não relatos de clientes.

## Fontes
[WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer.html) ·
[Desenho sob demanda](https://threejs.org/manual/pages/rendering-on-demand.html) ·
[R3F: desempenho](https://r3f.docs.pmnd.rs/advanced/scaling-performance) ·
[Codrops: cenas eficientes](https://tympanus.net/codrops/2025/02/11/building-efficient-three-js-scenes-optimize-performance-while-maintaining-quality/) ·
[MDN: WebGL](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) ·
[RoomEnvironment](https://threejs.org/docs/pages/RoomEnvironment.html)
