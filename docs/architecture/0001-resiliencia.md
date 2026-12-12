# ADR 0001 — Recuperação de falhas sem perda de sessão ou duplicação de ações

Data: 12/12/2026. Estado: arquitetura definida; execução incremental conforme o plano. Responsável por integração: chat coordenador da arquitetura. Operador: Victor.

## Problema e evidência

No ambiente Railway `production` do projeto Tenka, o serviço `tenka` caiu em 12/12 às 08:56:18 de Brasília. O log registra `Connection terminated unexpectedly`, seguido de `Unhandled 'error' event`, com origem em `pg-pool`/`Client.idleListener`. O Postgres foi reiniciado/reimplantado no mesmo intervalo e registrou recuperação após encerramento incorreto. Voltou a aceitar conexões às 08:56:36. Não foi determinado quem ou o que provocou a interrupção original do Postgres.

As partidas seguintes falharam na aquisição da conexão, antes do SQL das migrations: `ECONNREFUSED` até 08:56:32 e `ETIMEDOUT` às 08:58:52. `/ready` respondeu 502 durante a indisponibilidade. A configuração versionada usa `ON_FAILURE` com dez reinícios; o padrão de logs é compatível com esgotamento das tentativas, mas a configuração efetiva completa do painel não foi exportada.

Recuperação executada neste atendimento: reinício do deployment existente `af498be9-09d4-475e-b80c-fe110ac09ce8`, sem rebuild. Às 14:12:38 a API iniciou, com zero migrations novas e 92 existentes. Às 14:12:52, `/ready` respondeu 200 com `db: true`; o Railway voltou a `SUCCESS`. Isso comprova recuperação de serviço/banco, não uma homologação de pagamentos ou envios reais.

## Superfícies verificadas

| Superfície atual | Evidência no código | Consequência para o desenho |
|---|---|---|
| Pool compartilhado `pg` | `backend/src/db/pool.ts`: sem listener de erro e sem limite de aquisição | Tratar falha de conexão ociosa e limitar espera |
| Boot e migrations | `backend/src/index.ts`, `db/migrate.ts`: migra antes de escutar e encerra ao falhar | Separar indisponibilidade transitória de erro de schema/configuração |
| Jobs financeiros | `finance/worker.ts`: chamadas com `void` em start/timer/kick | Capturar rejeições em todas as entradas, com registro útil |
| SSE backend | `realtime/bus.ts`: reconexão existente | Reusar e corrigir ciclo de vida; não criar outro barramento |
| Cliente HTTP e sessão | `frontend/src/lib/api/client.ts`: refresh limpa tokens em qualquer HTTP não OK; 401 original também limpa após falha de rede | Separar credencial inválida de indisponibilidade |
| Bootstrap da sessão | `features/auth/AuthContext.tsx`: qualquer erro vira signed-out | Estado recuperável sem abrir acesso antes da verificação |
| Realtime frontend | `lib/api/events.ts`: reconecta em 3 s e sempre renova token | Backoff e revalidação sem ciclo de logout |
| Erros de render/chunks | `components/RouteErrorBoundary.tsx`: boundary e recarga única já existem | Aproveitar e testar; não instalar outro sistema redundante |
| Provedores | Asaas/Evolution/MP já têm adaptadores e timeouts | Auditar contratos e preservar idempotência, sem retry global |
| Filas financeiras | Persistência, estados uncertain e conciliação existentes | Recuperação deve respeitar o que já é autoridade financeira |

Exploração estrutural: grafo `C:/Users/Victor/Downloads/Projetos/tenka`, geração de cobertura 12/12/2026 17:13:46 UTC, dez arquivos centrais sem lacuna registrada e com leitura dirigida de fonte. O rastreio de `apiRequest` encontrou muitos consumidores e foi paginado parcialmente: é evidência de amplo impacto, não inventário exaustivo de todas as telas. Implementadores precisam revisar os consumidores afetados antes de alterar a assinatura pública.

## Escopo e objetivos verificáveis

- Recuperar automaticamente conexões após reinício transitório do banco, mantendo o processo quando seu estado continua seguro.
- Responder indisponibilidade de forma explícita e limitada no tempo; não confundir banco fora do ar com lista vazia, sucesso ou credencial inválida.
- Preservar sessão e dados locais de formulário durante falhas transitórias, mantendo autorização fechada no bootstrap não verificado.
- Impedir novas duplicações causadas pela camada de recuperação. Timeout de mutação significa resultado potencialmente desconhecido.
- Isolar falhas de provedores: indisponibilidade de WhatsApp/Asaas/MP não torna toda a API indisponível.
- Reproduzir os modos de falha localmente, com zero pagamentos, mensagens ou interrupções de produção nos testes.

Alvos iniciais de engenharia, a validar em ambiente isolado: detecção de readiness em até 5 s; recuperação em até 30 s depois de o banco voltar; aquisição de conexão em até 5 s; consulta de saúde em até 2 s; drain de shutdown em até 20 s. São critérios de teste, não SLA contratual ou promessa de disponibilidade absoluta. A topologia de instância única continua sujeita a indisponibilidade de região/banco.

Fora deste ciclo: migração para microsserviços, Redis/Kafka, troca de ORM/framework, novo provedor financeiro, reescrita do painel, operação offline de cobrança, replicação regional, atualização major de dependências ou contratação de observabilidade. Innovation Week mantém deploy independente e entra apenas no smoke test de não regressão; não será reescrita.

## Alternativas e decisão

| Alternativa | Benefício | Limite | Decisão |
|---|---|---|---|
| Só aumentar reinícios Railway | Recuperação operacional rápida | Não corrige erro do pool, sessão ou duplicação | Contenção eventual, insuficiente como arquitetura |
| Monólito modular com limites e ciclo de vida explícitos | Reaproveita código e transações; mudança pequena e testável | Uma falha física ainda pode interromper serviço | Adotada |
| Separar imediatamente API, jobs e barramento em novos serviços | Isolamento de processo | Mais deploys, locks distribuídos, conexões e custo | Adiada; exigir medição que justifique |

Preservar `frontend/` no Vercel e `backend/` Fastify/Postgres no Railway. Extrair somente responsabilidades comprovadas, próximas dos donos atuais. Evitar uma abstração universal de retry ou um framework interno de infraestrutura.

```mermaid
flowchart LR
  UI[React: sessão e estados recuperáveis] --> HTTP[Cliente HTTP: prazo e classificação]
  HTTP --> API[Fastify: contrato e limites de acesso]
  API --> DB[Pool pg: conexões e transações]
  DB --> PG[(Postgres)]
  API --> JOB[Jobs existentes: captura e drain]
  JOB --> ADP[Adaptadores Asaas / MP / Evolution]
  PG --> RT[LISTEN dedicado]
  RT --> SSE[SSE: reconexão e revalidação]
  SSE --> UI
  OBS[Probe externo e logs sanitizados] --> API
```

## Limites e responsabilidades

Backend possui pool, readiness, boot, migrations, jobs, protocolos SSE, limites dos adaptadores e erros de infraestrutura. Frontend possui transporte do navegador, sessão, guards, reconexão SSE do cliente e experiência de indisponibilidade. Regra financeira continua nos módulos de domínio; infraestrutura não decide marcar pago, emitir de novo ou reenviar mensagem.

Sugestão de extrações pequenas, não obrigação de criar todos os arquivos: `backend/src/runtime/` para ciclo de vida/erros de infraestrutura; `db/` mantém configuração e semântica de conexão; `frontend/src/lib/api/` mantém transporte e estado de conectividade. Usar APIs existentes quando já resolverem o problema. Testes devem conseguir montar a API sem conectar rede, executar migrations ou iniciar jobs implicitamente; separar composição de aplicação do entrypoint quando a etapa exigir.

## Contratos entre frontend e backend — versão 1

Fonte mecânica: `docs/contracts/resilience-v1.schema.json`. Evolução aditiva: manter `error` e `message` existentes, HTTP e códigos de domínio. Não trocar todos os erros legados por um formato incompatível.

### Saúde e ciclo de vida

- `GET /health`: liveness, sem depender de consulta ao Postgres. 200 quando o processo consegue responder. Manter `status`, `service`, `time` e o campo booleano `db` por compatibilidade; este último representa a última observação, não é a autoridade para roteamento.
- `GET /ready`: 200 somente com migrations concluídas, banco acessível e sem drain; 503 nos demais estados. Manter `status: ready | not-ready`, `service`, `db`, `time`; adicionar `state: starting | ready | degraded | draining | failed`.
- Não consultar Asaas/Evolution/MP no readiness essencial. Diagnóstico detalhado de integrações permanece administrativo; rotas públicas não expõem host, IP, contadores de negócio ou segredos.
- Probe do banco com prazo real de até 2 s, sem conexões/queries abandonadas por `Promise.race`. Usar limites de aquisição e cancelamento/timeout suportados por `pg`/Postgres; uma consulta de saúde não pode ficar atrás de transação longa sem limite. Deduplicar probes concorrentes e cachear observação por até 2 s.
- Cabeçalhos `Cache-Control: no-store`. Falha de infraestrutura recuperável: `Retry-After: 5`, ajustável até 30 s pelo contrato.

### Erros de infraestrutura

Exemplo de falha conhecida antes de iniciar uma operação: HTTP 503, `{"error":"service-unavailable","message":"Serviço temporariamente indisponível. Tente novamente em instantes.","requestId":"...","retryable":true,"retryAfterSeconds":5}`.

`retryable` significa que a condição pode melhorar; **não autoriza repetição automática de mutação**. Para uma mutação cujo resultado não é conhecido, usar `operation-uncertain` com `retryable:false`, preservar identificador do recurso quando já existir e orientar consulta/conciliação do estado. Só emitir esse código quando o backend tiver evidência de resultado incerto; não inferir pagamento desconhecido de qualquer erro genérico.

| Situação | HTTP / código | Conduta do frontend |
|---|---|---|
| Banco indisponível ou serviço iniciando | 503 / `service-unavailable` | Preservar sessão; leitura pode tentar com limite |
| Timeout de dependência | 504 / `dependency-timeout` | Leitura recuperável; mutação pode ter ocorrido |
| Resultado de operação externa incerto | 503 / `operation-uncertain` | Não repetir; consultar estado/revisão existente |
| Erro inesperado | 500 / `internal-error` | Mensagem segura e requestId; sem retry cego |
| Sessão realmente inválida | 401 / códigos existentes | Renovar uma vez; sair só com invalidação confirmada |
| Permissão negada | 403 / códigos existentes | Não repetir nem converter em falha de rede |

Gateway Railway/Vercel pode devolver HTML ou JSON próprio em 502/503/504, sem seguir o schema. O frontend deve tolerar isso e não mostrar HTML técnico ao usuário. Erros de validação/negócio continuam com seus códigos e status atuais.

Propagar `X-Request-Id` com valor gerado ou validado pelo servidor; limitar tamanho/alfabeto se aceitar identificador do cliente. CORS deve expor `X-Request-Id` e `Retry-After`. Não exigir novo cabeçalho no frontend antigo. Não aceitar dados de erro do cliente como log confiável.

### Autenticação

Refresh deve representar três resultados distintos: renovado, credencial definitivamente inválida, falha transitória. Reutilizar single-flight. `invalid-refresh` em 401 e `user-disabled` em 403 são casos atuais a preservar; validar códigos exatos nas rotas. Um 403 de recurso não desloga globalmente o usuário.

Timeout, erro de rede, 429 ou 5xx no refresh não limpam tokens e não reaproveitam o 401 original como prova de invalidação. Falha no bootstrap `/auth/me` deve mostrar estado temporariamente indisponível, com recuperação, sem montar conteúdo protegido antes de verificar perfil. Em sessão já verificada, manter perfil e último conteúdo visível com aviso de desatualização; não tratar isso como nova autorização. Logout explícito continua limpando tokens. Nenhum armazenamento persistente novo de dados privados ou credenciais.

## Comportamento do backend

### Banco e boot

1. Validar configuração essencial; segredo ausente, credencial inválida ou migration SQL inválida são falhas permanentes, com log seguro e saída não zero.
2. Tratar `pool.on('error')` para conexões ociosas interrompidas. O driver descarta o cliente inválido; não reusar nem destruir indiscriminadamente todo o pool durante transações válidas. Registrar somente código, nome seguro do evento e identificador de correlação.
3. Configurar aquisição de conexão com teto inicial de 5 s. Não aplicar um `statement_timeout` global curto a migrations e jobs longos. Separar orçamento da consulta de saúde, queries normais e migrations; justificar valores no checkpoint.
4. No boot, aguardar conexão transitória com backoff exponencial e jitter, orçamento de 90 s, respeitando o healthcheck de implantação. Repetir aquisição de conexão, não todo bloco de migrations após uma execução parcialmente incerta. SQL inválido não entra no retry.
5. Etapa 2: expor liveness durante startup, manter readiness 503 e bloquear rotas de domínio até as migrations concluírem. Jobs começam uma única vez depois de pronto. Se a composição atual impedir isso, extrair composição/boot com teste de rotas, sem alterar domínio.
6. Em falha transitória após boot: processo fica vivo, respostas dependentes do banco falham com prazo/503, jobs não disparam novas ações externas quando não conseguem confirmar seu claim persistente. Reconexão real e probe positivo permitem retomar.

### Assíncrono e integrações

Toda entrada assíncrona de background (`start`, timer, `kick`, callback) precisa capturar rejeição, registrar falha e liberar locks em `finally`. Não usar catch vazio para disfarçar falha relevante. Reusar as filas/claims existentes, sem reescrever lógica financeira.

Uma execução por job por processo; após timeout não iniciar outra passagem se a anterior ainda pode estar viva. Parar timers inclui o disparo inicial adiado. Shutdown: marcar draining, parar novas execuções, aguardar trabalhos em voo por até 20 s, fechar SSE/HTTP/pool em ordem e sair. Não instalar `uncaughtException`/`unhandledRejection` para fingir que processo corrompido está saudável; erro realmente fatal deve encerrar com registro sanitizado.

Adaptadores atuais já possuem timeouts; preservar a semântica de cada provedor. Não repetir HTTP POST/PATCH/DELETE ou transação financeira automaticamente só por timeout. Retentativas externas só pelo fluxo persistente e idempotente já existente, mantendo `uncertain`, reconciliação e prevenção de duplicidade. Uma indisponibilidade de provedor falha só sua funcionalidade.

### SSE

Manter conexão dedicada do LISTEN, separada do pool. Descartar conexão anterior antes de reconectar, limitar backoff com jitter e cancelar ao encerrar. Eventos NOTIFY não são um histórico durável; ao reconectar, o frontend refaz leituras relevantes com debounce. Não prometer replay de eventos ou exactly-once.

## Comportamento do frontend

- Preservar a assinatura pública de `ApiError(status, code, message)`; metadados novos opcionais. Separar timeout, cancelamento solicitado e rede. Aceitar `AbortSignal` opcional; cancelar uma tela desmontada não produz aviso global de falha.
- Prazo padrão inicial de 15 s para chamadas comuns. Chamadas longas já justificadas devem ter orçamento explícito e não menor que o contrato de operação; auditar cobranças/conciliação/upload antes de aplicar o padrão. Timeout do navegador não prova cancelamento no servidor.
- No máximo duas novas tentativas automáticas para GET classificados como leitura segura, com backoff/jitter e orçamento total de 30 s. Alguns GET legados podem ter efeitos; usar exclusão/opt-in quando a inspeção detectar isso. Respeitar Retry-After e não repetir 400/401/403 ou mutações. Refresh tem tratamento próprio e não entra no retry de leitura.
- `online` é só sinal do navegador, não prova de API saudável. No boot com tokens, estado indisponível bloqueia guards com uma tela recuperável; sem tokens, login continua normal. Durante uso, banner discreto distingue offline, reconectando e serviço indisponível, preserva conteúdo e não acumula toasts.
- Uma única sondagem compartilhada enquanto painel ativo apresenta erro; backoff até 30 s, pausa em aba oculta/offline e limpeza no unmount/logout. Não iniciar polling global no site público estático. Um sucesso isolado não prova saúde de todos os provedores.
- Preservar formulário montado e carrinho; não limpar dados por falha de rede. Mutação sem confirmação mostra “Não foi possível confirmar a operação; confira o estado antes de tentar novamente”, sem botão que a repita automaticamente.
- Reusar RouteErrorBoundary; limitar recarga de chunks já existente e acrescentar boundary de seção quando evitar perda de toda a tela. Testar erro de render, chunk indisponível e segunda falha sem loop.
- SSE: uma conexão, reconexão com backoff e revalidação após retorno. Renovar token apenas quando necessário e preservar falhas transitórias do refresh; limpar timers na última inscrição.
- Interface mantém marca e componentes atuais. Estados acessíveis de carregamento, vazio verdadeiro, erro, recuperação e conteúdo desatualizado; teclado, aria-live sem repetição e largura de 360 px sem overflow. Sem redesign ou instalação de biblioteca visual.

## Observabilidade, entrega e recuperação

Log estruturado com evento, nível, duração, requestId e código de erro permitido. Não serializar cliente `pg`, pool, request/response de provedor ou corpos completos de webhook; esses objetos podem conter credenciais, tokens, documentos e contatos. Redigir Authorization, refreshToken, query token do SSE, chaves e URLs de conexão. O dump do crash original demonstra por que o logger precisa de serializador seguro de erros.

Railway só consulta healthcheck durante o deploy; isso não é monitoramento contínuo. Na etapa 4, preparar probe externo de `/ready`, cron com limite/concurrency e artifacts sanitizados; ativar serviço pago ou destinatário de alerta exige destino e orçamento concretos. Preferir recurso já disponível. Política de restart é proteção complementar, não substitui recuperação interna. Healthcheck de deploy deve apontar para `/ready` após cumprir o contrato.

CI mínima: builds/testes dos dois projetos, validação do contrato JSON e smoke de falhas com Postgres descartável. Nenhum teste deve herdar credenciais de produção. Docker Compose de teste existente só pode ser reutilizado com isolamento conferido; jamais derrubar o Postgres de uso para demonstrar recuperação.

Entrega por etapa: contrato aditivo, PRs draft em branches próprias, backend compatível com frontend antigo e frontend compatível com resposta antiga. Integrar primeiro backend e depois frontend quando ambos estiverem verdes. Migração expand/contract se alguma alteração de schema se tornar necessária, com revisão separada; nenhuma é requerida para a primeira etapa. Rollback de código não é rollback automático de banco.

## Fontes decisivas consultadas

- [node-postgres Pool: evento error e aquisição](https://node-postgres.com/apis/pool#events).
- [node-postgres Client: limites de consulta e conexão](https://node-postgres.com/apis/client).
- [Railway healthchecks: somente durante implantação](https://docs.railway.com/deployments/healthchecks).
- [Railway restart policy](https://docs.railway.com/deployments/restart-policy).
- [Fastify v4: tratamento de erros](https://fastify.dev/docs/v4.29.x/Reference/Server/#seterrorhandler). Usar documentação da major instalada, sem copiar APIs da v5.
- [AWS: timeouts, retries e jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/).
- [React: boundaries de erro](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary).
- [MDN: Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After).

Skills: `project-start-check`, `codebase-memory`, `requirements-scoping`, `codex-claude-design-stack`, `impeccable-design-polish` e `delivery-evidence` já disponíveis; `diagnosing-bugs` instalada localmente em `.agents/skills/diagnosing-bugs`, origem e hash em `skills-lock.json`. Pesquisa também avaliou `harden` do Impeccable; a fonte atual não a oferece como skill independente, portanto não foi instalado um pacote inteiro redundante. Regras locais e este contrato prevalecem sobre exemplos de ferramentas em skills externas. Não usar Playwright MCP: QA visual usa navegador integrado.
