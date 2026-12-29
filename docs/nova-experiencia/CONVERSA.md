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
