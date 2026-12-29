Você é o responsável pelo 3D da nova abertura do site da Tenka. O Claude lidera, faz o layout e vai revisar com capturas de tela.

Leia antes: `docs/nova-experiencia/ARQUITETURA.md` e `frontend/src/nova/contrato.ts`. As imagens anexas são a direção visual aprovada (Group, Tech, Studios, Games). Troque o laranja delas pela cor de cada divisão em `CORES`.

## Entregue
`frontend/src/nova/cena/index.ts` exportando `criarCena: CriarCena`, com import dinâmico por divisão, mais os módulos que precisar.
Edite SOMENTE `frontend/src/nova/cena/**`. Não faça commit, push nem instale dependências. O Claude edita o resto de `nova/` ao mesmo tempo. Se o contrato atrapalhar, proponha a mudança na resposta final.

## Cenas (canvas transparente, o fundo é da página; objeto inteiro visível de 390x360 até 1100x800)
- **group**: três nichos de concreto lado a lado, em perspectiva, com luminária pendente e planta: Tech (notebook com painel, celular), Studios (embalagem metade malha, metade acabada), Games (óculos VR, controle, tela com jogo). `foco` acende e avança o módulo; ponteiro sobre um módulo emite `foco`, clique emite `escolha`. Não desenhe texto. Em canvas estreito, reenquadre para os três caberem.
- **tech**: um nicho de bancada em dois estados com a mesma câmera, cortados por scissor em `divisor`. Antes: pilhas tortas de papel, caderno, telefone, luz fria e fraca. Depois: tablet com painel legível, bandejas em ordem, luz quente e uma linha ciano ligando busca, conversa e orçamento. `ramo` troca os objetos: oficina (ferramentas), clinica (maca ou estetoscópio, frascos), loja (araras, caixas).
- **studios**: frasco (torno a partir de perfil sorteado pela semente) e caixa com arte gráfica gerada pela semente, sobre pedra. `etapa`: 0 linhas de esboço, 1 malha/argila, 2 material final, com um plano de varredura luminoso. Nova semente = nova silhueta, proporção e arte, sempre bonita: restrinja o espaço de sorteio com regras de design.
- **games**: galpão industrial em miniatura gerado pela semente (prateleiras, caixas, piso com faixas, empilhadeira). Vitrine: câmera de maquete. `jogando`: `comando` dirige; levar 3 caixas às zonas iluminadas emite `placar`. Colisão simples por caixa. Garanta que o sorteio sempre deixa caminho livre, com verificação testável.

## Qualidade
Parecer foto de maquete, não demo de three: cantos sempre chanfrados, materiais com variação de cor e rugosidade, escala coerente, imperfeições pequenas, sombra de contato, luz principal quente e contraluz na cor da divisão, ambiente via PMREM. Nada de primitiva crua.

## Desempenho (é critério de aceite)
Cumpra o orçamento da tabela. Mescle geometria estática por material, use instância para repetição, desenhe sob demanda, sombra com `autoUpdate=false`, texturas assadas uma vez. Divida a construção para nenhuma tarefa passar de ~50 ms quando possível. `destruir()` libera tudo, inclusive contexto e ouvintes. Trate `webglcontextlost`.

## Verificação
Rode `npx tsc -b` em `frontend`. Escreva um teste Vitest pequeno para o que é puro: sorteio determinístico e caminho livre do galpão. Não abra navegador; o Claude faz isso.

Responda no fim, em português: o que foi feito, o que ficou fraco visualmente na sua opinião e propostas de mudança no contrato.
