# Chat backend — etapa 1 da resiliência

Você é responsável exclusivamente por backend na ETAPA 1 do [plano](../plans/resiliencia-tenka.md). Leia a [ADR](../architecture/0001-resiliencia.md), o [schema](../contracts/resilience-v1.schema.json), AGENTS/CLAUDE e a skill local `.agents/skills/diagnosing-bugs/SKILL.md`. Use `project-start-check`, `codebase-memory` e `delivery-evidence`.

Trabalhe somente em `C:/Users/Victor/.codex/worktrees/tenka-resilience-backend/tenka`, branch `codex/tenka-resilience-backend`. Antes de editar, confira cwd e branch, e anexe essa worktree ao seu chat com `attach_worktree` se disponível. Não criar outra worktree.

Você não está sozinho no repositório: há um chat frontend em outra worktree e o coordenador é dono de integração, ADR, contrato e plano. Não reverter alterações de outros. Não editar frontend, Innovation Week, regras globais, outras skills ou o checkout principal. Preserve alterações preexistentes no principal: `backend/src/modules/auditEvents.test.ts` e `docs/diagnostico-comercial-financeiro.md`.

Escopo B1: reprodução de erro do pool ocioso, listener seguro, limite de aquisição de conexão, captura de rejeição em start/timer/kick do worker financeiro, testes de falha/recuperação e documentação de evidência. Dono dos arquivos: `backend/src/db/pool.ts`, configuração necessária em `backend/src/env.ts`/`.env.example`, `backend/src/finance/worker.ts` e testes correspondentes. Extração pequena de logger/helper só com necessidade concreta. Não fazer todo o lifecycle, readiness, migrations, SSE, monitoramento ou refatoração de provedores nesta etapa; essas partes têm fases próprias.

Leitura já realizada: getPool não tem error listener/connectionTimeoutMillis; financeWorker usa void sem catch nas três entradas. Migrations precisam orçamento separado; não aplicar timeout SQL curto global. Drivers retiram cliente ocioso quebrado; não destruir pool em toda falha. Não registrar objetos pg ou mensagens cruas com dados sensíveis. Não adicionar catch global que mantenha processo inconsistente. Nenhum retry de transação financeira.

Grafo principal consultado em 12/12: geração 17:13:46 UTC, cobertura best-effort sem lacuna nos arquivos centrais. Esta worktree pode não estar indexada: usar skill e fallback de fonte sem afirmar cobertura inexistente. Arquitetura documenta limites da investigação.

Execute testes de regressão vermelhos antes da correção, depois `npm run build` e `npm test` em backend; integração real só com banco descartável e credenciais de teste conferidas. Não usar env de produção, Railway deploy/restart ou chamadas reais a provedores. Não copiar .env do principal. Instalar dependências com lockfile quando necessário, sem atualização major.

Finalize etapa 1: checkpoint `docs/checkpoints/resiliencia-backend-etapa-1.md`, commit somente dos seus arquivos, push da sua branch e PR draft para master com evidências, sem merge/auto-merge. Anexe PR ao chat se ferramenta existir. Não publicar código novo nem alterar produção. Pare após a etapa 1; o coordenador revisa os dois lados antes da etapa 2. Relate limitações com precisão e não declare a arquitetura inteira concluída.
