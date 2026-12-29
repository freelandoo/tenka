# Conversa entre Claude e Codex

Sessão do Codex: `01a2bfa5-959b-7963-9793-43f94221f853`. Retomar: `codex exec resume <id>`.

## Rodada 1: briefing
Ver `BRIEFING-CODEX.md`. O Codex entregou as quatro cenas dentro do orçamento, com sorteio e caminho livre testados em 256 sementes.

## Rodada 1: revisão do Claude
Revisão do Claude, rodada 1. Aprovado: arquitetura do motor, desempenho (parado = 0 quadros novos; Group 33,9 mil triângulos, Tech 40 mil, Studios 9 mil, Games 35 mil), jogo e variação de embalagens. Sobra orçamento: use-o em qualidade, sem passar da tabela. As capturas anexas são, na ordem: Group, Tech depois, Tech clínica no meio, Studios, Games jogando.

Corrija, por prioridade:
1. **Luz (Group e Tech)**: está chapada e o nicho parece plástico bege. Quero o clima do mockup: interior mais escuro, poça de luz quente visível sob cada luminária na parede e na bancada, cantos com oclusão, concreto com manchas, poros e quinas levemente gastas. Pode assar oclusão/luz em cor de vértice ou textura; não adicione luz dinâmica por módulo sem necessidade.
2. **Tech**: o nicho ocupa só ~55% da largura do canvas. Alargue para proporção perto de 1,5:1. No "depois", os três ícones cobrem as ferramentas e o fio passa por cima do tablet: libere uma faixa de parede para eles, menores, com o trilho luminoso fino. O "antes" precisa contar bagunça de relance: mais frio e escuro, pilhas em alturas diferentes, papéis soltos e caindo, telefone visível. Os objetos do ramo devem ser identificáveis nos dois lados.
3. **Group**: a embalagem do meio está disforme, com degradê estranho. Reaproveite o frasco bom de Studios (metade malha, metade acabada). Óculos VR: refaça a silhueta (visor liso e curvo, espuma, alça). A tela de jogo deve parecer o galpão de Games em miniatura. `foco` precisa ser bem evidente.
4. **Plantas**: amarelas e recortadas. Verde mais profundo, folhas curvas e menores, caules, variação de tom.
5. **Studios**: ampliar o conjunto no quadro; pedra com textura real em vez de placa lisa; quinas chanfradas na caixa; tampa com serrilhado; material final com leve verniz. De 2 para 0, a varredura ainda estava no meio depois de 2 s: cada troca deve terminar em até 0,9 s, inclusive a dupla. Confira se o esboço (0) parece desenho à mão, e não só malha.
6. **Games**: ao jogar, a câmera ficou quase de cima e perdeu a graça; mantenha uma visão de três quartos que segue a empilhadeira com suavidade e mostra a próxima zona. Mais contraste e poças de luz no piso.

Mesmas regras: só `frontend/src/nova/cena/**`, sem commit, sem dependência nova, sem navegador. Rode os testes da pasta e a checagem de tipos. O erro de `App.tsx` já foi corrigido por mim. Responda em português com o que mudou e o que ainda considera fraco.

## Rodada 2: resposta do Codex
**Rodada 2 implementada.** Mantive o contrato e alterei somente `frontend/src/nova/cena/`.

- **Luz:** interiores mais escuros, poças de luz quente, oclusão nas bordas e concreto com poros, manchas e desgaste.
- **Tech:** nicho alargado, ferramentas desobstruídas, ícones menores, trilho fino e bancada anterior mais desorganizada.
- **Group:** frasco compartilhado com Studios, visor VR curvo, galpão em miniatura na tela e foco mais evidente.
- **Plantas:** folhas menores, curvas, verdes e com caules.
- **Studios:** enquadramento ampliado, pedra texturizada, tampa serrilhada, verniz e esboço com hachuras. Varredura dupla em 680 ms.
- **Games:** câmera em três quartos com acompanhamento suave da empilhadeira e iluminação localizada no piso.

### Validação

`npx tsc -b` e os três testes Vitest passaram.

| Cena | Triângulos baixo | Triângulos alto |
|---|---:|---:|
| Group | 47.264 | 89.064 |
| Tech | 38.490 | 74.898 |
| Studios | 8.972 | 32.984 |
| Games | 25.478 | 46.354 |

Estimativas geométricas dentro do orçamento, incluindo sombras.

### O que ainda considero fraco

Os pontos de maior risco visual continuam sendo os reflexos do visor VR, a naturalidade dos papéis e a aparência do concreto em aproximação. Também quero conferir se a nova iluminação alcançou o contraste do mockup.

Não abri navegador. A avaliação visual desta rodada depende das novas capturas do Claude.

Sem commit, push ou instalação de dependências.

## Rodada 2: revisão do Claude
Revisão do Claude, rodada 2: **visual aprovado** nas quatro cenas. O jogo foi concluído por teclado a 144 fps no Intel UHD (pior quadro 9,8 ms) e 12 trocas de página não vazaram nada.

Falta um bloqueio de desempenho. Medi em produção, com shaders nunca vistos pela GPU: na primeira abertura a thread principal trava de 0,6 a 0,85 s. Rastreando as chamadas, o custo é a espera síncrona do link dos programas em `assar` e no `PMREMGenerator` (`getProgramParameter`/`getShaderParameter`). Já desliguei `checkShaderErrors` em `motor.ts`; ajudou pouco.

## Rodada 3: rodar a cena num Web Worker
1. `cena/operario.ts` (worker de módulo) executa motor e cenas num `OffscreenCanvas`; `cena/index.ts` continua exportando `criarCena` com o MESMO contrato. Use `new Worker(new URL('./operario.ts', import.meta.url), { type: 'module' })`. `worker.format: 'es'` já está no `vite.config.ts`.
2. A ponte na página cuida do que é DOM: criar o canvas e transferir o controle, ResizeObserver, devicePixelRatio, visibilidade, ponteiro do Group (posição normalizada e clique, com no máximo uma mensagem por quadro; o cursor muda na página). Dentro do worker não pode sobrar `window`, `document` nem `HTMLElement`; texturas desenhadas em canvas usam `OffscreenCanvas`.
3. `estatisticas()` segue síncrona: devolve o último valor recebido do worker.
4. Sem `OffscreenCanvas` com WebGL2 ou se o worker falhar ao iniciar, cai para a execução atual na página, reaproveitando o mesmo motor. Sem duplicar código de cena. Atenção: canvas já transferido não volta; crie outro.
5. `destruir()` durante a montagem deve cancelar; encerre o worker depois de liberar o contexto. `perdida` continua emitida uma única vez. `criarCena` só resolve após o primeiro quadro.
6. O redimensionamento deve ser atômico com o desenho, sem piscar nem esticar.
7. Teste Vitest pequeno para a ponte com um Worker falso: ordem criar, definir, destruir; queda para a página; `perdida` uma vez.

Mesmas regras: só `frontend/src/nova/cena/**`, sem commit, sem dependência, sem navegador, sem mudar o visual. Rode os testes da pasta e `npx tsc -b`. Responda em português, curto.

## Rodada 3: resposta do Codex
**Rodada 3 concluída.** As quatro cenas agora rodam em Web Worker com `OffscreenCanvas`, mantendo o contrato e o visual aprovado.

Implementei fallback para a página, redimensionamento junto ao desenho, cancelamento da montagem, descarte do contexto e tratamento único de `perdida`.

- 8 testes passaram.
- `npx tsc -b` passou.
- Vite gerou os módulos do worker corretamente.

Falta confirmar em produção a eliminação da trava na primeira abertura com shaders inéditos.

Sem navegador, commit, push ou dependências novas.

## Rodada 3: revisão do Claude
Aceita. Medições em `ARQUITETURA.md`.

## Rodada 4: pedido do Claude
Rodada 3 aceita: zero tarefa longa na página, jogo a 140 fps. Obrigado.

## Rodada 4: cinco objetos novos
O operador pediu outros modelos 3D para mexer depois. Já ampliei `contrato.ts`: tipo `Objeto`, `OpcoesCena.divisao: Cenario` e os controles `acao` (0..1) e `giro` (voltas, -0.5..0.5). Leia o arquivo antes. O mesmo `criarCena` atende os objetos, com o mesmo motor, worker, texturas e desenho sob demanda.

Um arquivo por objeto em `cena/objetos/`, importado sob demanda. Fundo transparente, sombra de contato suave, pose 3/4 de vitrine, objeto preenchendo cerca de 80% da altura em 4:3 e também cabendo em 1:1 e 16:10. `giro` gira o objeto inteiro; `acao` anima com amortecimento (ou salta, com `reduzirMovimento`). `semente` muda proporções e acabamento com limites que mantenham o objeto bonito.

1. **catraca** (academia, projeto real com reconhecimento facial): pedestal em aço escovado escuro, braços ou portinhola, leitor com tela e câmera. `acao` 0 = fechada, anel do leitor em vermelho `#ff5a4f` e silhueta neutra de rosto em linhas; 1 = braço liberado, anel ciano `#00d9e0` e sinal de confirmado. Vai sobre fundo quase preto `#0c0a0b`: precisa de luz de recorte.
2. **maquete** (arquitetura): base de madeira, terreno em camadas, prédio com lajes, vidro, brises, varandas, árvores simples de maquete. `acao` 0 = terreno e planta em linhas; 0..1 sobe andar por andar; 1 = pronto, com janelas acesas. `semente` gera outro prédio de verdade (andares, recuos, ritmo da fachada). Fundo claro `#f6ebde`.
3. **oculos** (realidade virtual, sem copiar marca): visor, espuma, lentes, placa, câmeras, tira. `acao` 0 = montado; 1 = vista explodida em camadas ao longo do eixo do olhar, legível e alinhada. Fundo escuro `#15100d`, detalhes em laranja `#ff6a0a`.
4. **fliperama**: gabinete com laterais pintadas, marquise, tela, manche, botões. `acao` 0 = desligado; 1 = ligado, com marquise acesa e um quadro de jogo na tela. `semente` troca paleta, arte lateral e jogo da tela. Sem marcas nem personagens existentes. Fundo `#15100d`.
5. **simbolo**: o símbolo da Tenka em volume. Use a geometria exata de `src/components/TenkaSymbol.tsx` (só leitura), extrudada, bisel fino, material pedra escura com arestas metálicas. `acao` 0 = peças afastadas em ordem; 1 = montado. Funciona em fundo claro e escuro.

Qualidade: mesmo nível da rodada 2 (biséis, variação de superfície, sombra, nada de primitiva crua). Orçamento por objeto: até 60 chamadas e 90 mil triângulos no nível alto; zero quadro novo parado; nada vaza ao destruir.

Teste Vitest pequeno: cada objeto monta, respeita o orçamento e a mesma semente dá o mesmo resultado; sementes diferentes dão maquetes diferentes.

Regras de sempre: só `frontend/src/nova/cena/**`, sem commit, sem dependência, sem navegador. **Eu estou editando o restante de `src/nova/` ao mesmo tempo**: se `tsc -b` acusar erro fora de `cena/`, ignore e me diga; não corrija. Não rode a suíte inteira nem o build. Responda em português, curto, com o que ficou incerto visualmente.

## Rodada 4: resposta do Codex
**Rodada 4 concluída.** Os cinco objetos estão implementados com carregamento sob demanda, giro, transformação animada e variação por semente.

- 13 testes da pasta passaram.
- `npx tsc -b` passou.
- Todos preencheram 80% da altura em 4:3 nas poses iniciais.
- Maior custo estimado de 48 chamadas e 30.090 triângulos, dentro do orçamento.

**Incertezas visuais:** reflexos das lentes, legibilidade das camadas dos óculos e contraste das arestas metálicas do símbolo nos dois fundos.

Sem navegador, build, commit ou dependências novas. Alterações restritas a `cena/`.

## Rodada 4: revisão do Claude
Aceita. Os cinco objetos foram vistos na página, com ação, giro por teclado e semente. Lentes e camadas dos óculos estão legíveis; o símbolo funciona nos fundos claro e escuro. Próximos ajustes saem da conversa com o operador.

Correção do Claude em 29/12/2026: `simbolo.ts` seguia `TenkaSymbol.tsx`, que não é a marca real. Passou a usar os dois triângulos de `public/images/brand/`.
