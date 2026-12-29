# Gate 2 — integração e revisão coordenada

Data: 13/12/2026. Coordenador: chat `01a26b39-3e0e-78d1-ad1e-b72ce72ca5b3`. Pedido desta retomada: acompanhar backend/frontend e validar a etapa 2 antes de avançar. Estado: **Gate 2 aprovado em integração**; etapa 3 não iniciada.

## Isolamento e entradas

Branch de integração `codex/tenka-resilience-integration`, worktree `C:/Users/Victor/.codex/worktrees/tenka-resilience-integration/tenka`. Base anterior `7db7d9d`; incorpora B2 `edd6b1c` e F2 `6767da3` e os fechamentos de revisão `f4f3055`/`c05e9d0` e `cd560c5`. PRs de origem [#4](https://github.com/freelandoo/tenka/pull/4) e [#5](https://github.com/freelandoo/tenka/pull/5), com base na integração. [PR agregador #3](https://github.com/freelandoo/tenka/pull/3) permanece draft, base master.

Os dois chats concluíram a implementação, receberam achados específicos do coordenador, reproduziram os defeitos e corrigiram nas próprias branches. Não foi iniciada etapa 3. Checkout principal e mudanças preexistentes `backend/src/modules/auditEvents.test.ts` e `docs/diagnostico-comercial-financeiro.md` preservados.

Skills e método: project-start-check, codebase-memory, diagnosing-bugs e delivery-evidence; QA visual F2 sob codex-claude-design-stack no chat frontend. Grafo principal ainda representa master, geração 12/12 17:23:33 UTC: arquivos novos de lifecycle/probe/transport/connectivity ausentes no índice; revisão feita por diff/fonte e testes, sem presumir cobertura do código integrado pelo grafo.

## Achados que impediram aprovação imediata

1. `sendDbError` legado devolvia 400 e mensagem bruta até para queda de banco ou SQL inesperado na janela entre probe e consulta. Coordenador autorizou recorte no helper compartilhado; backend confirmou vermelho, encaminhou infraestrutura ao handler B2 e preservou validações/RPC conhecidas por allowlist. Constraints ganham texto fixo seguro. Testes exercitam Fastify e caller real de criação de cliente, sem replay de mutação.
2. `AggregateError` nativo do Node não era classificado corretamente; um code externo transitório podia esconder membro permanente. Corrigido com membros nativos, limites e precedência segura: só todo agregado transitório permite retentativa da aquisição, nunca de migrations/transações.
3. Frontend ignorava timeout essencial HTTP504 `dependency-timeout` com `retryable:true`; corrigido sem tornar erro específico de Asaas/MP uma queda global. Sondagem consulta readiness, sem repetir a operação original.
4. RequestId com `:` aceito pelo backend era descartado pelo frontend. Alfabeto alinhado e testado com valores inválidos/longos.

Auditoria adicional de F2: Retry-After de 60 s respeitado na falha inicial e na sonda, mesmo após hidden/offline/online; aborto de corpo pendurado efetivo; cancelamento/deadline de POST não repete chamada. Captura/sessão/guards da etapa 1 preservados.

## Validação na árvore integrada

Runtime explícito Node **22.23.4**, TypeScript/Vite/Vitest chamados pelo executável do cache npm. Nenhum runtime global ou lockfile alterado. Builds frontend/backend aprovados; build encadeado da Innovation Week também executado (nenhuma mudança nessa aplicação).

- Backend final, após os achados e merges: **585 aprovados, 25 pulados**, 95 arquivos, 119,80 s, zero falhas/rejeições não tratadas.
- Frontend final, após build e merges: **448 aprovados, 1 opt-in pulado**, 66 arquivos, 167,31 s, zero falhas. Avisos conhecidos de act/GSAP/canvas no jsdom e chunks grandes continuam registrados, sem falha de build.
- Testes de contrato backend validam os schemas JSON de readiness e erro; schema versionado não mudou.
- Transporte TCP da sonda (handshake/query/close pendurados) incluído na suíte backend, orçamento inferior a 2 s e fechamento verificado.
- Pool/Postgres real: **4 aprovados**, 7,27 s; pool normal saturado não impede probe separado, aquisição limitada, erro de SQL sem replay e recuperação de conexão ociosa. Contêiner exclusivo conferido por label, loopback e banco de teste; removido ao finalizar.
- Boot/entrypoint/Postgres real: **3 aprovados**, repetidos sobre o backend final em 22,70 s; saúde antes de schema, auth/webhook503 no startup, migrations uma vez, restart no mesmo PID, SQL inválido e role inválida saem1 sem replay ou detalhe privado.
- Integração API/React/Postgres após fechamento: **aprovada**, 21,31 s de teste; mesma API/PID, sessão e rascunho preservados durante indisponibilidade, recuperação do aviso e confirmação de perfil antes de montar conteúdo protegido no bootstrap.
- Compatibilidade F2/backend B1 após fechamento e guard de escopo do overlay: **aprovada**, 13,34 s de teste, com resposta antiga sem `state`, rotação de refresh e guard real. TypeScript frontend aprovado depois da última alteração da fixture.

Testes reais foram executados sequencialmente no fechamento. Uma primeira execução simultânea a builds/suítes de vários chats excedeu prazos de fixtures; foi mantida como falha de validação inicial e não usada para aprovação. Repetições isoladas passaram sem aumentar prazo de produto ou alterar critérios. Isso não equivale a teste de capacidade ou garantia de latência sob saturação.

## Fixture conjunta e compatibilidade

O teste opt-in existente `frontend/src/lib/api/resilience.gate1.integration.test.tsx` foi estendido para Gate 2 por `TENKA_RESILIENCE_GATE2=1`. Mantém posse de contêiner, loopback/porta explícita, ambiente de allowlist, conta fictícia e recusa de `.env`. Novos cenários reais verificam headers CORS/requestId/no-store, resposta503 com Retry-After, preservação do mesmo formulário e rascunho, retorno do aviso para recuperado e bootstrap com token expirado sem conteúdo protegido antes da nova verificação. Liveness não consulta banco; fixture passou a observar `/ready` para detectar queda em vez de esperar que `/health` faça uma consulta.

`TENKA_RESILIENCE_GATE2_BASELINE=1`, junto do opt-in Gate2, executa compatibilidade saudável com B1 por overlay em memória de `env`, `db/migrate`, `modules/dbError` e `index` exatos de `45f0739`. O entrypoint B1 não usa os novos app/runtime/probe; os demais módulos não foram modificados por B2. Guard confere o diff de módulos existentes e recusa extrapolação a etapas posteriores. TypeScript usa as opções CommonJS/ES2022/esModuleInterop do projeto. Assert exige readiness antigo sem `state`; login/refresh/guard usam serviços reais e frontend F2. Não injeta falha na versão antiga nem enfraquece o guard LEGACY histórico do Gate1.

Exemplo, após builds, no diretório frontend (porta livre e exclusiva):

```powershell
$env:TENKA_RESILIENCE_GATE2 = '1'
$env:VITE_API_URL = 'http://127.0.0.1:58573'
npx --yes --package=node@22.23.4 node node_modules/vitest/vitest.mjs run src/lib/api/resilience.gate1.integration.test.tsx --maxWorkers=1
$env:TENKA_RESILIENCE_GATE2_BASELINE = '1'
npx --yes --package=node@22.23.4 node node_modules/vitest/vitest.mjs run src/lib/api/resilience.gate1.integration.test.tsx --maxWorkers=1
Remove-Item Env:TENKA_RESILIENCE_GATE2, Env:TENKA_RESILIENCE_GATE2_BASELINE, Env:VITE_API_URL
```

QA visual F2: chat frontend inspecionou IAB em 360/768/1440 px, sem overflow, aviso sticky, foco/aria-live e rascunho preservado. Fechamento de revisão alterou classificação/validação de erro, sem layout; o coordenador validou comportamentos integrados em React real, sem repetir screenshots de layout. [Evidências F2](resiliencia-frontend-etapa-2.md).

## Fontes, riscos e limites

Revisão retomou código/versões/decisões e [Fastify v4 error handler](https://fastify.dev/docs/v4.29.x/Reference/Server/#seterrorhandler), [node-postgres Client](https://node-postgres.com/apis/client) e [AbortSignal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal). Pesquisa em camadas de upstream/issues/fóruns e comparação de recursos nativos constam nos checkpoints B2/F2; não foi adicionada biblioteca universal, plugin ou integração nova para fechar o gate.

Mantidos limites explícitos: três fluxos financeiros legados não têm orçamento total finito e conservam `null` no cliente nesta fase; não afirmar que todo request do monólito já é limitado. Outros catches próprios de provedores/domínio não foram auditados exaustivamente; helper compartilhado e novas fronteiras são sanitizados. Drain completo de jobs/SSE e revalidação/retry de leituras pertencem à etapa 3; monitoramento contínuo/CI/rollout, à etapa 4. Nenhum replay automático de cobrança, envio ou webhook foi acrescentado.

`backend/railway.json` prepara healthcheck `/ready`, mas nenhuma configuração efetiva de produção foi alterada. Leitura da produção em 13/12 às 18:40 Brasília: `/ready`200, `db:true`; essa leitura é do deployment atual, não da implementação preventiva integrada. Não houve homologação de pagamento/envio real, fault injection, merge em master ou deploy de produção nesta retomada.

Resultado final: **Gate 2 aprovado na árvore integrada**, com builds/suítes, contrato, transporte nativo, backend compilado, banco descartável, React e compatibilidade anterior. Esta consolidação será commitada e enviada à branch de integração/PR #3; nenhuma publicação em master/produção. Ambos os chats terminaram e permanecem sem executar etapa 3. Próxima ação é preparar o recorte B3/F3 do plano e seu gate, usando esta base verificada antes de iniciar nova implementação.
