# Backend B2 — ciclo de vida e readiness

Autorização: continuar implementação gradual após Gate 1 do coordenador. Leia `docs/checkpoints/resiliencia-integracao-etapa-1.md`, ADR 0001, plano e schema. Uma etapa apenas; arquitetura definida antes de editar. Você não está sozinho: frontend F2 é outro chat/worktree. Coordenador integra e decide conflitos de contrato. Não reverter trabalho alheio, editar frontend/Innovation/master ou copiar `.env`/segredos.

Use a worktree backend já existente; branch nova `codex/tenka-resilience-backend-stage2` criada pelo coordenador sobre o commit comum da integração. Confira cwd/branch/base e regras atuais. Skills project-start-check, codebase-memory, diagnosing-bugs e delivery-evidence. Worktree pode não estar indexada: ler fonte de evidência e registrar limitação. Use Node >=22.23.4 na validação; executável disponível via `npx --yes --package=node@22.23.4 node`. npm global do host pode usar outro Node: não presumir versão pelo comando npx anterior.

## Escopo e propriedade

Backend: `src/index.ts`, extração pequena de composição/boot se necessária, `src/runtime/`, `src/db/`, env/config de exemplo, testes associados e checkpoint B2. Preserve listener/timeout/captura de B1. Não reescrever domínio financeiro/claims, auth, providers, todos os workers ou SSE (etapa 3), nem adicionar framework interno.

1. Separar composição da aplicação dos efeitos de inicialização para montar Fastify em teste sem rede/jobs/migrations implícitos.
2. Validar configuração permanente; boot transitório aguarda conexão com backoff/jitter até 90 s. Repetir aquisição de conexão, nunca transações/migrations parcialmente executadas. SQL inválido/credencial inválida falham com log sanitizado e saída não zero.
3. Expor liveness durante startup; `/ready` 503 antes do schema; gate explícito para TODAS as rotas de domínio, inclusive auth/webhooks. Webhook sem persistência não deve receber 200 de confirmação. Jobs começam uma vez depois do schema.
4. `/health` sem query de banco, mantendo campos legados; `/ready` com orçamento real de até 2 s e cache/single-flight até 2 s, sem Promise.race que deixe consulta/conexão viva. Separar orçamento de probe de migrations e consultas normais. Justificar a implementação com documentação da versão instalada do pg.
5. Erros aditivos conforme schema: 503 service-unavailable, 504 dependency-timeout, 500 internal-error quando apropriado; preservar erros de negócio e status 401/403. Não inventar operation-uncertain em qualquer falha genérica nem repetir mutações. Durante drain, readiness 503.
6. RequestId validado/gerado, X-Request-Id e Retry-After expostos por CORS, Cache-Control no-store em saúde. Sanitização de logs: não serializar cliente/pool/SQL/token SSE/headers/corpo de provider. Código fixo e correlação bastam para erro de infraestrutura.
7. Configuração versionada pode preparar healthcheck `/ready`; não aplicar Railway, restart ou publicação nesta etapa. Manter restart policy existente até revisar operação na etapa 4.

## Critérios de aceite

Testes que reproduzam e validem: startup com banco atrasado, rotas bloqueadas até migrations, SQL inválido sem loop, credencial permanente sem retries, início único de jobs, readiness limitado com pool normal saturado, queda/retorno do banco, erro seguro sem segredo, requestId/CORS e preservação de contrato antigo. Fastify v4 instalado: não usar APIs exclusivas da v5. Verificar código/versões, docs oficiais e issues antes de decisão que mude o desenho; não inferir regra de runtime só de relato em fórum.

Composição de teste + fake clock são preferíveis a esperas longas. Integração real só com Postgres descartável conferido e ambiente de allowlist. Gate 1 opt-in valida restart/sessão; modo LEGACY é deliberadamente restrito ao diff B1 e pode recusar mudanças B2: não enfraquecer esse guard para fazê-lo passar. Se precisar adaptar fixtures de integração, propor alteração ao coordenador.

Rodar build/suíte backend e contrato JSON; checkpoint `docs/checkpoints/resiliencia-backend-etapa-2.md` com teste vermelho/verde, orçamento, riscos e limites. Commit/push apenas sua branch e PR draft tendo base `codex/tenka-resilience-integration`, sem merge/deploy. Parar após B2; Gate 2 é do coordenador. Erro permanente ou conflito de contrato pede decisão do coordenador, sem nova arquitetura unilateral.
