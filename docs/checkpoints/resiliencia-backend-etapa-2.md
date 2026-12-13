# Resiliência backend — B2

Data: 13/12/2026. Coordenador: chat `01a26b39-3e0e-78d1-ad1e-b72ce72ca5b3`. Escopo autorizado: somente etapa 2 do [plano](../plans/resiliencia-tenka.md), após [Gate 1](resiliencia-integracao-etapa-1.md), respeitando [ADR](../architecture/0001-resiliencia.md), [contrato v1](../contracts/resilience-v1.schema.json) e [handoff B2](../handoffs/resiliencia-backend-etapa-2.md).

## Isolamento e método

- Worktree confirmada e novamente anexada: `C:/Users/Victor/.codex/worktrees/tenka-resilience-backend/tenka`.
- Branch `codex/tenka-resilience-backend-stage2`, base comum **45f0739dd3d94d27b75bc479f0c108edbdcd634d**. Estado inicial limpo. Branch B1 preservada, nenhuma edição no checkout principal/frontend/Innovation Week.
- Leitura integral do handoff, Gate 1, ADR, plano e schema. Skills project-start-check, codebase-memory, diagnosing-bugs e delivery-evidence aplicadas. Índice da worktree indisponível (`project not found or not indexed` em index_status e check_index_coverage); investigação por fonte/diff/rg dos arquivos de boot/pool/migrations/env/registro e pontos relevantes das rotas. Sem alegação de cobertura do código novo pelo grafo principal.
- Complexidade alta pelo boot/contrato transversal. Arquitetura permanece a do coordenador; plano local: reprodução do startup, extração da composição, boot limitado e sem replay, gate/contrato/probe, testes dirigidos e integração descartável, suíte/build, revisão/checkpoint/PR. Nenhuma nova biblioteca ou alteração de lockfile.

## Reprodução vermelha

Harness temporário `src/runtime/startup.baseline.test.ts` montou o Fastify real do index anterior com migrations pendentes, DB ping respondendo true e rede/jobs impedidos por fixtures. Executado **antes das alterações de produto**, em Node 22.23.4:

```powershell
& 'C:/Users/Victor/AppData/Local/npm-cache/_npx/361c55be1121897e/node_modules/node/bin/node.exe' node_modules/vitest/vitest.mjs run src/runtime/startup.baseline.test.ts --minWorkers=1 --maxWorkers=2
```

**3 falhas em 2,19 s**: `/health` chamou pingDb (esperado zero chamadas), `/ready` retornou 200 durante migrations (esperado 503), `/auth/login` processou input e retornou 400 (esperado 503 antes de domínio). Hipóteses: liveness depende do banco; readiness ignora conclusão do schema; registro não possui gate de domínio. Fonte também confirmou listen somente após migrations, impedindo liveness no startup real.

Depois da extração, o harness de importação com efeitos foi substituído pelas regressões equivalentes permanentes em `runtime/app.test.ts`, `lifecycle.test.ts` e pelo entrypoint compilado contra Postgres real. Ajustes de fixtures foram necessários para fake clocks: timers/promises e performance.now nativos não estavam sob o relógio falso usado pelo Vitest; os testes passaram a injetar relógio/sleep, preservando relógio monotônico e timers nativos no produto. Nenhum erro de fixture foi tratado como defeito do produto.

Na revisão final foi criado outro caso vermelho com transporte real: query concluída, mas peer TCP em half-open recusando completar o fechamento. Apenas Client.end podia esperar além do deadline e conservar um resultado true calculado antes do fechamento. O teste falhou após ~2,5 s (tempo de limpeza de emergência da fixture). Correção: posse explícita do socket pela factory stream do pg, destroy no deadline e resultado calculado depois do cleanup. O mesmo teste passou em ~1,81 s; handshake/query travados também continuam passando. Nenhum Promise.race foi adicionado.

## Pesquisa, opções e decisão

Versões instaladas conferidas: **Fastify 4.29.1**, **pg 8.22.0**, Vitest 2.1.9. Runtime de validação **Node 22.23.4**, executável do cache acima; npm global/Node do host não foram usados para validar TypeScript/Vitest. Sem atualização de dependências ou runtime global.

- [Fastify v4 — Delay Accepting Requests](https://fastify.dev/docs/v4.29.x/Guides/Delay-Accepting-Requests/): encapsular rotas em onRequest permite retornar 503 antes do domínio, mantendo saúde fora do gate. Adotado recurso nativo, com teste enumerando todos os métodos/rotas de domínio registrados.
- [Fastify v4 — Server/requestId](https://fastify.dev/docs/v4.29.x/Reference/Server/): requestIdHeader false garante passagem pelo gerador/validador; header padrão pode pular genReqId. Aplicado e testado com valores válidos, inválidos e acima de 128 caracteres. Reutilizados CORS, logger e error handler nativos.
- [node-postgres Client](https://node-postgres.com/apis/client), [código pg@8.22.0 Client](https://github.com/brianc/node-postgres/blob/pg%408.22.0/packages/pg/lib/client.js) e código instalado: query_timeout rejeita a leitura, mas não é garantia de cancelamento SQL. Client.end força desconexão quando há query ativa. Probe usa limites nativos, timeout SQL na sua própria conexão e fechamento explícito; teste com sockets TCP reais comprova fechamento quando handshake/query não respondem.
- [Node 22 net.Socket.destroy](https://nodejs.org/docs/latest-v22.x/api/net.html#socketdestroyerror) e [TLS socket](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlsconnectoptions-callback): encerrar graciosamente não basta contra peer que não completa fechamento. Factory stream existente no código/tipos instalados do pg fornece ao probe um Socket próprio; o deadline destrói o transporte subjacente, sem acessar activeQuery/queryQueue privados nem inventar cancelamento SQL de negócio. Fontes da major 22; a execução local está fixada em 22.23.4.
- [Postgres 18 — statement_timeout](https://www.postgresql.org/docs/18/runtime-config-client.html): limite SQL configurado somente para a conexão descartável do probe, preservando migrations/consultas normais. Sem timeout SQL global curto.
- [Changelog pg@8.22.0](https://github.com/brianc/node-postgres/blob/pg%408.22.0/CHANGELOG.md): conferida versão e notas; não foi presumido que APIs novas da versão corrente de outra major estão disponíveis. Nenhuma atualização para corrigir um relato sem reprodução local.
- [Issue pg-pool #3543](https://github.com/brianc/node-postgres/issues/3543) relata possível vazamento em timeout; [#2283](https://github.com/brianc/node-postgres/issues/2283) discute erros durante interrupção. São motivação de testes, não prova na versão instalada. Mantido B1; verificados aquisição/fila/recuperação e ausência de conexão de probe em pg_stat_activity.
- [Discussão sobre pooling no Reddit](https://www.reddit.com/r/node/comments/1486hl5/): relatos não justificam destruir/recriar o pool a cada falha; decisão validada pelo código do driver e pelos testes locais, sem copiar configuração de terceiros.
- [@fastify/under-pressure](https://github.com/fastify/under-pressure): alternativa existente com healthcheck e medição de carga. Compatibilidade publicada exige versão >=6 <9 para Fastify 4. Não resolve por si só posse/cancelamento da conexão nem execução única de migrations; adicionar plugin/monitoração de carga nesta etapa aumentaria superfície. Preferidos hook nativo e responsabilidades pequenas no runtime existente.
- [Railway healthchecks](https://docs.railway.com/deployments/healthchecks): roteamento do deployment aguarda saúde, mas não monitora continuamente. Preparado `/ready` somente em railway.json; política ON_FAILURE/10 e timeout de 100 s preservados. Nenhuma chamada Railway/publicação.

Comparação decisiva: probe no pool normal pode aguardar 5 s atrás de transações, excedendo contrato de 2 s; pool adicional ainda exige fila/lifecycle; uma conexão descartável por probe com single-flight/cache de até 2 s tem posse simples e não compete por slots locais do pool. Custo: abertura de conexão por observação (no máximo uma em voo por processo; cache compartilhado entre readiness e domínio). Não consulta provedores.

## Implementação e orçamento

- `src/app.ts` e `src/domainRoutes.ts`: composição sem listen/migrations/jobs; registro das mesmas rotas, ordem e plugins de domínio dentro de um gate onRequest. Auth/webhooks/SSE também ficam bloqueados antes de schema, em indisponibilidade observada e em drain. `/`, `/health`, `/ready` e preflight CORS ficam fora desse grupo.
- `src/runtime/lifecycle.ts`: estados starting/ready/degraded/draining/failed; start single-flight, validação permanente, aquisição transitória com backoff exponencial (250 ms até 5 s) e jitter de 50–100%, orçamento **até 90 s**. Cada tentativa nativa pode consumir 5 s; não inicia uma tentativa que ultrapassaria o orçamento. Não repete SQL/migrations. Cliente adquirido é liberado em finally. Jobs iniciados uma vez depois do schema. Drain cancela espera de backoff e impede reabertura por probe tardio.
- `src/index.ts`: entrypoint sem efeitos ao importar; valida antes de listen, escuta antes da espera/schema, inicia runtime e sinaliza falha permanente com saída 1/log seguro e errorId. Callbacks de erro dos jobs/realtime no ponto de composição usam códigos sanitizados. Mantido encerramento existente; drain completo/in-flight e correções internas dos workers/SSE continuam fora de B2.
- `src/db/migrate.ts`: aceita cliente previamente adquirido, sem reabrir conexão entre retry de aquisição e migrations. Quando recebe cliente do boot, a posse/release fica no boot; CLI mantém aquisição/release próprios. Rollback não mascara erro SQL original; CLI também registra código seguro, sem mensagem SQL crua.
- `src/db/probe.ts`: conexão dedicada nova com Socket próprio fornecido pela factory stream do pg; connect até **900 ms**, statement_timeout **700 ms**, query_timeout **800 ms**, deadline que destrói o transporte em **1.800 ms** incluindo fases e cleanup. A conexão é encerrada antes do retorno e um deadline durante cleanup também produz false. Sem Promise.race, consulta/conexão abandonada ou timeout curto no pool B1/migrations. Cache e single-flight por **2.000 ms** no Runtime, resultados negativos incluídos.
- `/health`: nunca consulta o banco, campos legados preservados; db é última observação. `/ready`: status legado + state do contrato, 503 até schema/DB positivo, em drain/falha; ambos Cache-Control no-store. Erros lançados recebem 503/504/500 conforme evidência, campos aditivos seguros e requestId, sem inventar operation-uncertain e sem repetir mutações.
- `src/runtime/errors.ts`: classificação explícita de erros de conexão e códigos seguros. 28P01/28000/3D000/config/SQL não entram em retry. Mensagens sem código emitidas pelo pg são comparadas por igualdade com strings fixas, nunca registradas.
- X-Request-Id validado em alfabeto limitado e 1–128 caracteres, ou UUID gerado. CORS expõe X-Request-Id/Retry-After. Request serializer omite URL/headers (inclusive token SSE); Error serializer omite mensagem/stack/SQL/cliente/provedor. Teste de log real do Fastify cobre os marcadores de segredo fictícios.
- `.env.example`: requisitos e orçamentos documentados; DATABASE_URL passa a ser essencial para boot. RUN_MIGRATIONS_ON_BOOT=false preserva opt-out e pressupõe schema provisionado externamente; ainda autentica conexão antes de domínio/jobs.
- `railway.json`: somente preparação versionada de `/ready`. Sem mudança efetiva de serviço ou política de restart.

## Validação

Comandos em `backend`, sempre pelo executável Node 22.23.4 acima:

```powershell
& $nodeB2 node_modules/typescript/bin/tsc -p tsconfig.json
& $nodeB2 node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2
# Opt-in que cria seus próprios recursos isolados (Docker local):
$env:TENKA_RESILIENCE_B2 = '1'
& $nodeB2 node_modules/vitest/vitest.mjs run src/runtime/boot.integration.test.ts --minWorkers=1 --maxWorkers=1
# Em instância descartável loopback, banco exato conferido pela fixture B1:
$env:TENKA_RESILIENCE_TEST_DATABASE_URL = 'postgres://postgres@127.0.0.1:<porta>/tenka_resilience_b1_test'
& $nodeB2 node_modules/vitest/vitest.mjs run src/db/pool.integration.test.ts --minWorkers=1 --maxWorkers=1
```

`$nodeB2` representa o caminho absoluto do executável acima, não o Node global. Executar os opt-ins em processos separados ou limpar as variáveis depois.

- Build TypeScript: **aprovado** em 22.23.4.
- Suíte padrão completa final: **553 aprovados, 25 pulados**, 84 arquivos aprovados/8 pulados; **87,50 s**, zero falhas/rejeições não tratadas. Base Gate 1: 516 aprovados/21 pulados; os novos opt-ins explicam os pulos adicionais. Uma execução anterior (antes de acrescentar a regressão de half-open) tinha 552 aprovados; foi repetida depois da correção final.
- Contrato JSON: testes de respostas reais Fastify validadas via Ajv 2020 contra `$defs.Readiness` e `$defs.InfrastructureError` do schema versionado, incluindo starting/ready/draining/503/504/500. Schema inalterado.
- Transporte TCP real: **3 testes aprovados** (handshake sem resposta ~918 ms, query sem resposta ~821 ms, fechamento em half-open ~1.810 ms). Todos false antes de 2 s; cleanup observado e sem ignorar query em andamento.
- Postgres descartável com pool, repetido após correção final do Socket: **4 testes aprovados**, 6,33 s total. Dez clientes normais retidos não atrasam probe; fila normal permanece vazia e pg_stat_activity não conserva conexão tenka-readiness após retorno. Demais regressões B1 de idle error/recuperação, aquisição ~5.049 ms e SQL sem replay continuam aprovadas.
- Entry point compilado/Postgres descartável, repetido após correção final: **3 testes aprovados**, 21,72 s total. Liveness com banco inicialmente desligado; auth e webhook 503; schema real + migration lenta fictícia; ready 200 só depois; stop/start do Postgres inteiro e recuperação no mesmo PID; SQL inválido sai 1 uma vez/código 42601 sem SQL crua; role inválida sai 1/código 28000 sem logar identificador. Nenhuma chamada real de provedor.
- `git diff --check`: aprovado; listener/timeout/worker B1 e ADR/schema sem diff.

Integração B2 cria contêiner próprio com label UUID, porta estável loopback e banco `tenka_resilience_b2_test`. CWD temporário contém apenas cópia de migrations versionadas/fixture; subprocesso usa allowlist de ambiente (sem herdar chaves/DATABASE_URL/.env do operador). Verifica label antes de stop/start/rm. APIs próprias encerradas, contêiner removido e diretório temporário removido após verificar que está dentro de TEMP. A integração de pool usou outro contêiner próprio `tenka-resilience-b2-pool`, label tenka.task=resilience-b2-pool, banco exato de teste B1 e porta loopback; removido pelo ID conferido.

## Limites e Gate 2

- Tradução global alcança **erros lançados**. O problema específico de `modules/dbError.ts` foi posteriormente reproduzido e corrigido com ampliação explícita de propriedade pelo coordenador, conforme fechamento abaixo. Outros catches que constroem suas próprias respostas permanecem fora desta correção; não afirmar que todo erro legado do monólito foi padronizado/sanitizado.
- Probe confirma conectividade essencial, não validade de todo o schema nem disponibilidade de cada provedor. Saturação no servidor Postgres pode corretamente tornar readiness 503, embora slots locais normais não bloqueiem o probe.
- Orçamento de 90 s é de aquisição inicial. Migrations não recebem timeout SQL curto nem são reexecutadas; migration longa/lock pode consumir o healthcheck atual de 100 s. Política/orçamento operacional completo continua com coordenador/etapa 4.
- RUN_MIGRATIONS_ON_BOOT=false é confiança explícita no provisionamento externo de schema. Novos limites/configuração precisam de smoke no ambiente de integração antes de rollout.
- Recurso completo de drain/in-flight, callbacks pendentes e lifecycle SSE/jobs são etapa 3. Não foram adicionados catches globais para manter processo inconsistente vivo.
- Não adaptado nem enfraquecido o guard LEGACY do Gate 1, que é intencionalmente restrito a B1. Gate 2 combinado com F2 pertence ao coordenador.
- Sem merge, deploy, restart Railway, produção, credenciais reais ou pagamentos/envios. **Parar após B2** e aguardar Gate 2.

## Git e revisão

- Implementação/testes/checkpoint: commit **95baf43** (`feat(backend): gate startup and bound readiness probes (B2)`).
- Push confirmado para `origin/codex/tenka-resilience-backend-stage2`, upstream configurado.
- [PR draft #4](https://github.com/freelandoo/tenka/pull/4), base **codex/tenka-resilience-integration**, anexado ao chat. Sem merge/auto-merge.
- Atualização final deste checkpoint registra a revisão criada e será enviada na mesma branch. Branch B1 continua em `61d27eb`; nenhuma alteração no seu histórico.
- Encerrado o trabalho autorizado B2; aguardar Gate 2 do coordenador. Sem publicação.

## Fechamento solicitado na revisão do Gate 2

Em 13/12 o coordenador ampliou explicitamente a propriedade B2 somente para `backend/src/modules/dbError.ts` e testes de callers necessários, além da classificação AggregateError no runtime já pertencente a B2. Mesma worktree/branch/PR #4, retomada conferida em `edd6b1c`, limpa. Sem etapa 3 ou mudanças em regras financeiras.

### Diagnóstico e pesquisa

- `sendDbError` convertia qualquer erro em 400 com err.message. Foram lidos seus callers (clients, projects, users, costs, dailies e pontos de finance), testes e RAISEs versionados. RPCs usam P0001; trigger de imutabilidade usa 23514. Callers com validações explícitas/409, como financeExternalPayments e storeAdmin, continuam tratando seus códigos antes ou fora do helper.
- [SQLSTATE Postgres 18](https://www.postgresql.org/docs/18/errcodes-appendix.html) recomenda classificar por código; P0001 é raise_exception, não prova de mensagem pública segura. [Fastify v4 Reply/error handler](https://fastify.dev/docs/v4.29.x/Reference/Reply/) permite encaminhar erro ao boundary central. Preferido lançar no helper para reusar o handler B2, sem duplicar status/serializer nem alterar callers.
- [Node 22 net/autoSelectFamily](https://nodejs.org/docs/latest-v22.x/api/net.html#socketconnectoptions-connectlistener) documenta AggregateError quando todas as tentativas de endereço falham. Reproduzido também com Socket real, lookup local de ::1/127.0.0.1 e porta recusada, sem DNS externo.

### Reprodução e mudança

Antes da correção, `vitest run src/modules/dbError.test.ts src/runtime/errors.test.ts --minWorkers=1 --maxWorkers=2`, em Node 22.23.4, teve **10 falhas / 2 aprovados**: helper retornou 400 para ECONNRESET/ETIMEDOUT/42P01/P0001 inesperado; agregado sem code não foi reconhecido; agregado com code externo transitório e membro permanente foi indevidamente considerado transitório.

Uma reprodução adicional carregou em memória o helper exato de `edd6b1c` (git show + transpileModule) numa rota Fastify real createApp/runtime pronto, sem editar arquivos de produto. Asserções confirmaram status 400 e body.error igual à mensagem fictícia injetada. Saída segura: `{"baseline":"edd6b1c","status":400,"leaksRawMessage":true}`. O overlay foi somente de leitura/memória, sem credenciais ou arquivos temporários de runtime.

Correção:

- `modules/dbError.ts`: validações/RPC conhecidas mantêm 400 e texto exato por allowlist explícita das fontes locais. P0001 desconhecido não é exposto. Constraints 23505/23503/23502/23514 e valor inválido 22P02 mantêm 400 com texto fixo seguro, sem tabela/constraint/detail; a mensagem fixa conhecida do trigger de imutabilidade também é preservada. Erros inesperados/infraestrutura são lançados para o handler B2 (503/504/500, requestId, sem mensagem bruta). Log pg raw removido. Sem regex genérica de SQL, retry ou edição de domínio.
- `runtime/errors.ts`: agrega somente membros de AggregateError nativo, com limite de profundidade (4), nós (64), membros (16) e detecção de ciclo. Só a aquisição com todos os membros transitórios pode tentar novamente. Credencial/config/SQL desconhecido em qualquer membro bloqueia retry, mesmo se o agregado externo trouxer ECONNREFUSED. Timeout reconhecido nos membros produz 504; recusas produzem 503; agregados mistos/desconhecidos produzem 500, sem retryable. Logs registram um código permitido, sem serializar membros, hosts ou mensagens. Código permanente tem precedência sobre mensagem que pareça transitória.
- Testes permanentes: `modules/dbError.test.ts` usa Fastify real com runtime pronto e handler contado; `clients.resilience.test.ts` exercita o caller real POST /clients com auth/DB fictícios e uma única invocação de mutação; `runtime/errors.test.ts` cobre agregados construídos e produzido pelo Node; `lifecycle.test.ts` cobre retry/recuperação de aquisição agregada e falha permanente sem retry.

Build TypeScript em Node **22.23.4** aprovado. Testes direcionados: **44 aprovados** em quatro arquivos, incluindo 503/504/500, validações conhecidas/constraints 400, caller real sem replay, AggregateError nativo e boot transitório/permanente. Suíte completa de fechamento, pelo mesmo executável e `vitest run --minWorkers=1 --maxWorkers=2`: **585 aprovados / 25 pulados**, 87 arquivos aprovados/8 pulados, **164,03 s**, zero falhas/rejeições não tratadas. `git diff --check` aprovado. Integrações Postgres opt-in anteriores não foram repetidas neste recorte: o ajuste é de tradução de erro/classificação, coberto pelos testes dirigidos, transporte Node real e suíte; não houve acesso a banco de uso.

Limites restantes: outros catches que constroem respostas próprias continuam fora deste ajuste (por exemplo, erro de provedor tratado em finance.ts, resposta WhatsApp de dailies.ts, revisão financeira em subscriptionMethodChanges.ts). Foram identificados por fonte, não auditados exaustivamente nem alterados. Mensagens futuras de validação/RPC precisam ser incluídas explicitamente na allowlist após revisão; erro novo não reconhecido falha seguro com 500. Não prometer sanitização de todo retorno legado do monólito. Nenhum deploy/merge ou alteração de contrato.

Fechamento implementado no commit **f4f3055**, push confirmado para a mesma branch `origin/codex/tenka-resilience-backend-stage2`. Descrição do [PR draft #4](https://github.com/freelandoo/tenka/pull/4) atualizada com novo resultado/escopo/limites e novamente anexada ao chat; base continua `codex/tenka-resilience-integration`. Esta nota de entrega segue em commit documental na mesma branch. Parar após fechamento B2 e aguardar coordenador/Gate 2.
