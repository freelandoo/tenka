# Resiliência backend — etapa 1 (B1)

Data: 12/12/2026. Coordenador: chat `01a26b39-3e0e-78d1-ad1e-b72ce72ca5b3`.

## Objetivo e isolamento

Conter o erro não tratado do pool ocioso, limitar aquisição a 5 s e capturar rejeições das entradas destacadas do worker financeiro. Somente B1 do [plano](../plans/resiliencia-tenka.md), respeitando [ADR](../architecture/0001-resiliencia.md) e [contrato](../contracts/resilience-v1.schema.json), sem alterações nesses documentos.

- Worktree conferida e anexada ao chat: `C:/Users/Victor/.codex/worktrees/tenka-resilience-backend/tenka`.
- Branch: `codex/tenka-resilience-backend`; base `2b3e45b0329259eb8f01cf6d622aa8d4f0407782`.
- Estado inicial limpo. Checkout principal, frontend e alterações de outros chats preservados.
- Skills aplicadas: project-start-check, codebase-memory, diagnosing-bugs local e delivery-evidence.
- O MCP de grafo respondeu `project not found or not indexed` para esta worktree em index_status/check_index_coverage. Não foi presumida cobertura do checkout principal. Fallback por leitura dirigida de pool, env, worker e testes, com rg; nenhuma alegação de inventário completo.

## Reprodução antes da correção

Comandos no diretório `backend`:

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm test -- src/db/pool.test.ts
npm test -- src/finance/worker.resilience.test.ts
npm test
```

O pool usa o pg-pool instalado (pg 8.22.0 do lockfile), substituindo apenas o transporte por um cliente em memória. O erro é emitido no cliente devolvido ao pool: passa pelo idleListener real, descarte real do cliente e emissão real de `pool.error`. Antes da correção, o teste capturou o lançamento síncrono por ausência de listener. Não foi necessário encerrar um processo filho: a asserção intercepta exatamente o lançamento que, sem captura, encerraria o Node.

Com dez clientes retidos, a 11ª aquisição permaneceu na fila após 5 s: esperado waitingCount 0, recebido 1. O teste limpa seus clientes também no resultado vermelho.

As entradas start, timer e kick produziram rejeições não tratadas. Hipóteses confirmadas: ausência do listener, ausência de connectionTimeoutMillis e ausência de catch nas entradas destacadas. O controle existente de execução única não precisou ser alterado.

Baseline completo, com os primeiros testes de regressão adicionados e antes da correção: **6 falhas esperadas novas, 505 aprovados, 18 pulados e 4 rejeições não tratadas**, em 24,18 s. Nenhuma falha preexistente adicional foi observada. Houve ajustes iniciais nas fixtures (import hoisted, limpeza do cliente e contagem de release); a reprodução final isolada do pool foi de 2 falhas/1 aprovado, sem erro de fixture.

## Implementação

- `backend/src/db/pool.ts`: listener de erro ocioso e connectionTimeoutMillis fixo de 5.000 ms. O driver descarta o cliente inválido; conexões válidas e o singleton são preservados.
- `backend/src/finance/worker.ts`: um wrapper local captura rejeições de start/timer/kick e identifica a origem. Chamadas explícitas aguardadas continuam rejeitando. Guard running e finally existentes, claims, transações, cadência de 10 s e regras financeiras permanecem como estavam. Nenhum retry novo.
- `backend/src/runtime/reportFailure.ts`: pequena extração compartilhada necessária para não duplicar serialização de erros sensíveis nos dois pontos. Registra evento fixo, nível, errorId UUID e código de uma allowlist explícita; desconhecidos viram UNKNOWN. Não serializa mensagem/stack, SQL, cliente, URL ou corpo de provedor. Origem do tick também é enum fixo.
- `backend/src/db/pool.test.ts`, `backend/src/finance/worker.resilience.test.ts` e `backend/src/runtime/reportFailure.test.ts`: descarte/recuperação, fila limitada, ausência de timeout SQL global, sanitização, três entradas, execução única, rollback/release, desbloqueio e tick posterior. Sem captura global de unhandledRejection/uncaughtException.
- `backend/src/db/pool.integration.test.ts`: opt-in explícito via TENKA_RESILIENCE_TEST_DATABASE_URL, sem ler DATABASE_URL/.env. Valida protocolo Postgres, loopback, nome exato do banco de teste e ausência de query/hash antes de conectar. Não inicia jobs, migrations ou provedores.

Orçamento: aquisição inicial/espera do pool limitada pelo próprio driver a 5 s, sem Promise.race. Não foi adicionado statement_timeout/query_timeout global; migrations e jobs longos mantêm seu orçamento de execução. Readiness com orçamento próprio, recuperação do boot e lifecycle completo são etapas futuras.

Fonte oficial consultada nesta execução: [node-postgres Pool](https://node-postgres.com/apis/pool), seções connectionTimeoutMillis, pool.connect e error. Confirma remoção automática do cliente ocioso e necessidade de listener. A implementação e os testes também conferem o comportamento da versão instalada, sem atualização de dependências.

## Validação final

- `npm run build`: **aprovado**.
- `npm test`: **516 aprovados, 21 pulados**, 79 arquivos aprovados/7 pulados, 37,78 s. Zero rejeições não tratadas. Os três novos testes Postgres são pulados por padrão; os demais 18 pulados já estavam no baseline.
- `npm test -- src/db/pool.integration.test.ts`, com variável exclusiva de teste: **3 aprovados**, 5,81 s.
- `git diff --check`: **aprovado**.

Integração real em contêiner novo `tenka-resilience-b1-test`, label `tenka.task=resilience-b1`, imagem local `postgres:18.6-alpine`, banco `tenka_resilience_b1_test`, sem volume de dados de uso e porta aleatória publicada somente em 127.0.0.1. Autenticação trust apenas nessa instância descartável, sem senha/chave real. Container removido por ID após os testes, depois de conferir label/nome.

Resultados reais: pg_terminate_backend encerrou somente a conexão ociosa de teste; o listener recebeu 57P01 e a consulta seguinte adquiriu outro PID sem fechar o pool. Pool saturado falhou em aproximadamente 5.033 ms, zerou a fila e recuperou após release. Query inválida propagou 42P01 uma vez, fez rollback e deixou o pool utilizável. SHOW statement_timeout retornou 0.

Para repetir com outro Postgres descartável, publicar sua porta somente em loopback e usar o nome de banco acima. No PowerShell, no diretório backend:

```powershell
$env:TENKA_RESILIENCE_TEST_DATABASE_URL = 'postgres://postgres@127.0.0.1:<porta>/tenka_resilience_b1_test'
npm test -- src/db/pool.integration.test.ts
```

## Limitações e próxima ação

- Node disponível: **22.19.0**, abaixo do mínimo **22.23.4** declarado no package.json; npm ci emitiu EBADENGINE. Build/testes passaram nesse runtime; repetir no runtime suportado no gate de integração/CI. Nenhuma instalação ou atualização de runtime feita.
- Testado encerramento de conexão real, não restart completo do Postgres nem interrupção de produção. Gate combinado frontend/backend e fault injection do banco inteiro ficam com o coordenador em ambiente isolado.
- Boot ainda pode falhar antes de escutar quando a conexão inicial está indisponível. Readiness, backoff de boot, encerramento/drain, cancelamento de kick já enfileirado e outros jobs/SSE não fazem parte de B1.
- Nenhuma homologação de cobrança/envio real, deploy, restart Railway, merge ou modificação de produção.
- **Parar após B1.** Próxima ação: coordenador revisar PRs dos dois lados, integrar/validar gate 1 e decidir sobre B2. Nenhuma antecipação da etapa 2.

## Git e revisão

- Commit de implementação/testes/checkpoint: `4b7ffbb` (`fix(backend): contain idle pool errors and finance tick rejections`).
- Push confirmado para `origin/codex/tenka-resilience-backend`, com upstream configurado.
- [PR #1](https://github.com/freelandoo/tenka/pull/1), **draft**, base `master`, anexado ao chat; sem merge/auto-merge.
- Esta atualização documental registra a entrega após criar o PR e será enviada à mesma branch. Worktree limpa após o commit final de documentação; nenhum arquivo de outro trabalho incluído.
