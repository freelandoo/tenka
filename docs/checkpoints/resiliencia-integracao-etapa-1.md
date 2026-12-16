# Gate 1 — integração da resiliência

Data: 13/12/2026. Coordenador: chat `01a26b39-3e0e-78d1-ad1e-b72ce72ca5b3`. Branch `codex/tenka-resilience-integration`, worktree própria anexada ao chat. Base `b82887c`; integra backend `61d27eb` e frontend `989f87f` (inclui revisão posterior a `cd419a4`). PRs de origem [#1](https://github.com/freelandoo/tenka/pull/1) e [#2](https://github.com/freelandoo/tenka/pull/2), ambos draft, sem merge em master.

## Revisão e ajustes

- Pool ocioso: listener e aquisição limitada a 5 s, sem retry de SQL/transação; wrapper de start/timer/kick do worker financeiro mantém claims e regras.
- Sessão: preserva tokens em rede/429/5xx e distingue invalidação comprovada; todos os guards tratam bootstrap indisponível sem montar conteúdo protegido.
- Revisão encontrou `not-found` 401 do refresh de um perfil removido. Chat frontend reproduziu e incluiu invalidação exclusivamente no refresh; 404 de recurso não desloga.
- Revisão também reproduziu login tardio após logout: ignorar apenas o perfil no contexto não impedia authService de salvar tokens. Chat frontend acrescentou geração de intenção e testes usando serviço/contexto reais; login antigo não substitui login mais novo ou saída explícita.
- Coordenador estabilizou somente a data de referência de dois testes SubscriptionList que usavam vencimento 10/12/2026 como futuro. Antes: as mesmas duas falhas relatadas pelo frontend; depois: 24 testes desse arquivo aprovados. Nenhuma regra ou tela financeira alterada.

## Validação no runtime suportado

Node **22.23.4** obtido pelo pacote oficial `node` no cache do npm; os comandos de TypeScript/Vite/Vitest foram chamados diretamente por esse executável, sem atualizar o Node global. npm ci foi executado por npm do host, que ainda informou 22.19.0; a validação executável foi explicitamente repetida em 22.23.4. Dependências e lockfiles do produto preservados.

- Backend: TypeScript aprovado; suíte **516 aprovados, 21 pulados**, zero falhas/rejeições não tratadas. Vitest 2 requer minWorkers=1 junto com maxWorkers=2 neste host; primeira chamada só com maxWorkers abortou antes de coletar testes e não conta como validação.
- Frontend: TypeScript e Vite aprovados, build encadeado Innovation Week também executado. Após os ajustes de revisão, suíte completa **418 aprovados, 1 pulado**, zero falhas; o pulado é o teste destrutivo local opt-in do Gate 1. Avisos existentes de chunks grandes, act, GSAP e canvas no jsdom persistem.
- `git diff --check`: aprovado.

## Integração real, independente de mocks de autenticação

Novo teste `frontend/src/lib/api/resilience.gate1.integration.test.tsx`, habilitado exclusivamente por `TENKA_RESILIENCE_GATE1=1` e `VITE_API_URL` HTTP/127.0.0.1 com porta explícita. Cria Postgres 18.6-alpine próprio, com label de posse, banco descartável, bind loopback e porta estável; inicia API real compilada, migrations reais e conta fictícia. Subprocesso recebe ambiente de allowlist, sem herdar banco/chaves de produção; recusa checkout backend com `.env`. Não chama provedores.

O teste verifica login e `/auth/me`, para o banco inteiro, confirma que a API permanece viva, força access expirado e refresh com banco indisponível, observa tela de recuperação sem conteúdo protegido e preserva refresh token. Depois religa o mesmo Postgres, aguarda readiness da própria API, recupera o guard admin com perfil real e rotação de token e confirma o mesmo PID. **Aprovado**, 8,26 s de execução na segunda validação, com runtime 22.23.4. Contêiner próprio removido após conferir label; API de teste encerrada.

Uma primeira fixture usava porta Docker aleatória, que mudou ao parar/religar o contêiner; esse resultado foi descartado. A fixture final reserva porta loopback e exige mapeamento estável. Não foi feita mudança no produto para compensar o problema da fixture.

Compatibilidade com backend anterior: opção `TENKA_RESILIENCE_GATE1_LEGACY=1` compila em memória os dois módulos de runtime alterados por B1 (`db/pool` e `finance/worker`) a partir de `b82887c`; o restante da API de auth permanece idêntico. Executa autenticação real e refresh/guard do frontend novo contra esse baseline, sem injetar falha no baseline que já se sabe vulnerável. **Aprovado**, 7,95 s; não é alegação de tolerância a restart da versão antiga. O overlay recusa alterações posteriores em outros arquivos de runtime, evitando extrapolar o teste a novas etapas.

Reprodução, depois de compilar backend e instalar dependências frontend, no diretório frontend:

```powershell
$env:TENKA_RESILIENCE_GATE1 = '1'
$env:VITE_API_URL = 'http://127.0.0.1:58573'
npx --yes --package=node@22.23.4 node node_modules/vitest/vitest.mjs run src/lib/api/resilience.gate1.integration.test.tsx --maxWorkers=1
# Compatibilidade com baseline de B1, em execução separada:
$env:TENKA_RESILIENCE_GATE1_LEGACY = '1'
npx --yes --package=node@22.23.4 node node_modules/vitest/vitest.mjs run src/lib/api/resilience.gate1.integration.test.tsx --maxWorkers=1
Remove-Item Env:TENKA_RESILIENCE_GATE1, Env:TENKA_RESILIENCE_GATE1_LEGACY, Env:VITE_API_URL
```

QA visual F1 foi realizado no chat frontend a 360/768/1440 px no navegador conectado ao Codex, com mocks fictícios; revisão atual alterou authService/classificação e testes, sem novo layout. Evidência no checkpoint frontend. Esta retomada não refez a sessão visual nem login real de produção.

## Pesquisa complementar e decisão

As regras de governança v1.1 foram recebidas antes desta retomada. Conferidos código/versões e [node-postgres Pool](https://node-postgres.com/apis/pool), [React effects e respostas fora de ordem](https://react.dev/reference/react/useEffect#fetching-data-with-effects), [issue upstream sobre interrupção durante queries](https://github.com/brianc/node-postgres/issues/2283), [issue sobre vazamento após timeout de conexão](https://github.com/brianc/node-postgres/issues/3543) e [discussão de rotação concorrente no MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk/issues/1760). Relatos são hipóteses de teste, não prova de bug na versão instalada: manter limites nativos, verificar fila/recuperação real e serializar refresh em vez de introduzir biblioteca universal.

Consulta complementar no [Reddit sobre pooling](https://www.reddit.com/r/node/comments/1486hl5/) tem respostas de qualidade desigual; a orientação operacional foi validada no driver/documentação/testes locais. Não copiar ajustes de DNS/IP ou adicionar cache de credenciais como resposta genérica. Comparação mantida: mecanismos nativos e pequenas responsabilidades nos módulos atuais têm menor custo/risco que novo framework de resiliência ou nova topologia. Nenhuma integração/skill adicional necessária para este gate.

Grafo principal disponível, geração 12/12/2026 17:23:33 UTC; check_index_coverage sem lacuna registrada nos cinco arquivos centrais já conhecidos. Esse grafo representa master, não o diff integrado; revisão das branches feita por diff e fonte, sem alegar cobertura do código novo pelo índice.

## Estado e próxima ação

Gate 1 validado em ambiente isolado. Implementação preventiva permanece na branch de integração, sem alteração de master/deploy por esta retomada. Readiness de produção consultado em 13/12 às 12:35 Brasília: **HTTP 200, db true**. Isso não homologa pagamentos, envios ou todas as integrações.

Etapa 2 pode iniciar em duas branches novas a partir do commit consolidado deste gate; handoffs específicos em `docs/handoffs/resiliencia-backend-etapa-2.md` e `resiliencia-frontend-etapa-2.md`. Backend/front recebem apenas etapa 2, sem etapa 3, alteração real do Railway ou publicação. Coordenador continua dono do contrato, integração e Gate 2.

Checkout principal e mudanças preexistentes (`auditEvents.test.ts`, diagnóstico comercial) preservados. Logs locais de validação não contêm evidência necessária adicional e não entram em commit. Falta concluir a execução das etapas 2–4 e o rollout por etapa; não declarar a arquitetura inteira implementada.

## Entrega e retomada B2/F2

- Consolidação/testes/handoffs commitados em `45f0739` e enviados para `origin/codex/tenka-resilience-integration`.
- [PR draft de integração #3](https://github.com/freelandoo/tenka/pull/3), base master, criado e anexado ao coordenador. Sem merge/deploy.
- Worktrees existentes foram trocadas, após os chats estarem ociosos, para branches novas sobre `45f0739`: backend `codex/tenka-resilience-backend-stage2`; frontend `codex/tenka-resilience-frontend-stage2`. Branches/PRs da etapa 1 preservados.
- Os mesmos chats receberam autorização e handoffs completos apenas para B2/F2: backend `01a26b46-f98c-75c2-9677-7eec762b776f`, frontend `01a26b47-2ed5-7ef3-86e7-b314f2f0accb`. Próximos PRs têm base na branch de integração, sem merge/publicação pelos implementadores. Etapa 3 continua bloqueada até Gate 2.
- Última verificação do baseline legacy após adicionar guard de escopo ao overlay: aprovada em 4,69 s; TypeScript frontend aprovado após a adição do teste completo. Suite completa não foi repetida depois dessa alteração restrita ao modo opt-in legacy; esse modo foi validado diretamente.
