# Checkpoint — arquitetura e execução incremental da resiliência

Data: 12/12/2026. Objetivo: recuperar API, definir arquitetura e plano por etapas, iniciar dois chats separados para implementar somente o primeiro recorte.

## Produção observada

- Projeto Railway Tenka / production; API `153615b5-102e-43ac-be86-37c3efe63afb`.
- Crash do deployment `af498be9-09d4-475e-b80c-fe110ac09ce8`: erro não tratado de conexão ociosa no pool `pg` às 08:56:18 Brasília, durante interrupção do Postgres; tentativas subsequentes recusadas e depois timeout.
- Causa inicial da interrupção física do Postgres não determinada. Não confundir o erro do pool confirmado com explicação completa do reinício do banco.
- Reinício autorizado da API executado por `railway restart`, sem rebuild. Às 14:12:38: zero migrations aplicadas, 92 existentes. Railway reportou API, Postgres e Innovation como SUCCESS após retorno.
- Readiness confirmado novamente às 14:22:45 Brasília: HTTP 200, `db:true`. Catálogo `/store/products` HTTP 200; `/auth/me` sem autenticação HTTP 401 esperado; tela `/painel/login` HTTP 200. Loja carregou no navegador integrado.
- Login autenticado, emissão/baixa de cobrança, envios e integrações com provedores não foram homologados por essas leituras. Nenhum fault injection em produção.

## Decisões e arquivos

- [ADR e contratos](../architecture/0001-resiliencia.md): monólito modular existente, pool/boot/jobs com recuperação, limites, erros aditivos, sessão e SSE recuperáveis, efeitos externos protegidos.
- [Plano incremental](../plans/resiliencia-tenka.md): etapa 0 recuperação; etapa 1 contenção e sessão; etapa 2 lifecycle/readiness/HTTP; etapa 3 jobs/SSE/integrações; etapa 4 CI/operação/rollout.
- [Schema](../contracts/resilience-v1.schema.json), [runbook](../runbooks/recuperacao-producao.md), [handoff backend](../handoffs/resiliencia-backend.md), [handoff frontend](../handoffs/resiliencia-frontend.md).
- Skill `diagnosing-bugs` instalada exclusivamente no projeto, com origem/hash em skills-lock. Hardening visual usa a skill existente; `harden` não estava disponível como instalação independente no repositório atual pesquisado.
- Arquitetura, plano e skill: commit `2b3e45b`, push confirmado para `origin/master`. Esse commit contém orientação e documentação, não as correções preventivas de runtime.
- Verificação desta entrega: `git diff --check`, parse do JSON e resolução dos links Markdown locais, seis documentos validados. Não rodados builds/suítes nesta etapa de documentação; implementadores têm obrigação de executá-los na etapa 1.

## Dois chats criados e iniciados

| Responsável | Chat | Branch | Worktree |
|---|---|---|---|
| Backend B1 | `01a26b46-f98c-75c2-9677-7eec762b776f` | `codex/tenka-resilience-backend` | `C:/Users/Victor/.codex/worktrees/tenka-resilience-backend/tenka` |
| Frontend F1 | `01a26b47-2ed5-7ef3-86e7-b314f2f0accb` | `codex/tenka-resilience-frontend` | `C:/Users/Victor/.codex/worktrees/tenka-resilience-frontend/tenka` |

As worktrees foram criadas com Git a partir de `2b3e45b` e anexadas ao chat coordenador. Os novos chats foram criados no projeto Tenka e instruídos a mudar imediatamente para a worktree própria e anexá-la antes de qualquer edição, pois o contexto inicial do projeto aponta ao checkout principal.

Backend é dono do erro ocioso do pool, prazo de aquisição e captura de rejeições das entradas do worker financeiro. Frontend é dono de refresh transitório, preservação de tokens e bootstrap/guards recuperáveis. Há handoff de arquivos, testes, limites e semântica de compatibilidade. Ambos foram instruídos a commit/push em suas branches e PRs draft, sem merge/deploy e sem iniciar etapa 2 sozinhos.

## Preservado e pendente

- Mudanças preexistentes preservadas no principal: `backend/src/modules/auditEvents.test.ts` e `docs/diagnostico-comercial-financeiro.md`; não incluídas nos commits desta tarefa.
- Próxima ação do coordenador: acompanhar os dois chats, revisar testes/diffs da etapa 1, integrar em branch própria e executar o Gate 1 do plano antes de qualquer avanço.
- As etapas 2–4 são plano, não implementação concluída. Monitoramento contínuo e alteração efetiva do healthcheck/política Railway ainda não foram ativados.
- A consulta MCP de métricas HTTP retornou Unauthorized durante a checagem; a CLI Railway e o navegador autenticado permitiram recuperar/verificar a API. Nenhuma credencial foi alterada para contornar essa limitação.
