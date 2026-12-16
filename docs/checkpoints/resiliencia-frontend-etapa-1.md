# Resiliência frontend — etapa 1 (F1)

Data: 12/12/2026. Etapa encerrada em F1; integração e Gate 1 pertencem ao coordenador.

## Destino e escopo

Worktree `C:/Users/Victor/.codex/worktrees/tenka-resilience-frontend/tenka`, anexada a este chat antes de editar. Branch `codex/tenka-resilience-frontend`, base `2b3e45b`; árvore inicialmente limpa. Nenhuma edição no checkout principal, backend, Innovation Week, ADR, contrato ou plano. Sem merge, deploy ou operação em produção.

Regras, handoff frontend, ADR 0001, plano e schema lidos integralmente. Skills usadas: project-start-check, codebase-memory, diagnosing-bugs local, codex-claude-design-stack, impeccable-design-polish e delivery-evidence. O grafo não indexa a worktree (index_status/check_index_coverage: project not found); fallback dirigido pela fonte e `rg` nos arquivos centrais e consumidores.

## Reprodução e decisão

- Antes da correção, `npm test -- src/lib/api/client.test.ts`: **6 falhas / 4 aprovados**. Refresh 429/502/503/504 apagava tokens; access 401 seguido de refresh com erro de rede/503 reaproveitava indevidamente o 401 original.
- Antes da correção, `npm test -- src/features/auth`: **6 falhas / 12 aprovados**. Bootstrap indisponível virava signed-out, e os cinco guards não reconheciam o estado recuperável; RequireAuth/RedirectIfAuthed poderiam montar conteúdo não verificado.
- Hipóteses priorizadas e confirmadas pela fonte/testes: descarte incondicional em erro HTTP; perda da classificação no apiRequest; catch do bootstrap convertendo indisponibilidade em logout.

Escolha: reusar single-flight e guards, com resultado interno discriminado renewed/invalid/unavailable; manter ApiError(status, code, message) e refreshAccessToken(): Promise<string | null>. Biblioteca nova ou retry universal aumentaria risco/superfície sem necessidade nesta etapa.

Fonte oficial consultada: [React useEffect](https://react.dev/reference/react/useEffect), cleanup e respostas assíncronas obsoletas. React instalado: 19.2.7 (API da major 19). A fonte fundamenta descarte de respostas antigas após unmount/logout; testes exercitam logout durante refresh e durante /auth/me. [ADR](../architecture/0001-resiliencia.md) e backend atual são autoridade para invalid-refresh 401 e user-disabled 403; middleware também usa user-disabled 401. Fontes de autenticação lidas, sem editar backend.

## Implementação

- `frontend/src/lib/api/client.ts`: preserva tokens em refresh indisponível, inclusive rede, timeout rejeitado pelo transporte, 429/5xx, gateway HTML e resposta inválida. O 401 original não serve como invalidação após refresh transitório. Single-flight e rotação preservados; resposta antiga não sobrescreve login/logout mais recente. Sem retry automático de refresh. Rejeição 401 após token renovado continua invalidando; 403 de recurso continua local.
- `frontend/src/lib/api/events.ts`: compatibilidade mínima com null (também significa indisponibilidade): só reabre com token renovado, evitando cadeia de refresh automático após resultado incerto. Sem novo sistema de SSE/backoff.
- `frontend/src/features/auth/AuthContext.tsx`: bootstrap unavailable recuperável; perfil já confirmado fica montado em falha transitória. Geração de requisição descarta resposta atrasada após logout/unmount.
- `authService.ts`: logout limpa tokens imediatamente, mesmo se revogação no servidor falha/demora.
- `guards.tsx`: RequireAuth, RequireAdmin, RequireStaff, RequireClient e RedirectIfAuthed tratam unavailable antes de conteúdo/redirect. RequireAuth também bloqueia signed-in sem perfil.
- `frontend/src/styles/panel.css`: mensagem acessível, botão existente, foco visível e layout responsivo.
- Testes em client.test.ts, events.test.ts, AuthContext.test.tsx, authService.test.ts e guards.test.tsx. Só credenciais fictícias.

## Validação técnica

- Focada: `npm test -- src/lib/api src/features/auth --maxWorkers=2`: **40 aprovados / 5 arquivos**.
- `npm run build`: aprovado; inclui build encadeado existente da Innovation Week, sem mudanças nos seus arquivos. Avisos de chunks maiores que 500 kB.
- Suíte completa final, depois do build: `npm test -- --maxWorkers=2 --reporter=dot`: **411 aprovados / 2 falhas preexistentes, 60 arquivos, 413 testes**, duração 52,95 s. Os 8 ENOENT não ocorreram na validação sequencial.
- Baseline isolada por git archive do HEAD (src, vitest config e package.json), dentro desta worktree, reutilizando node_modules por junction. Teste SubscriptionList.test.tsx na base: **2 falhas / 22 aprovados**.
- Falhas preexistentes: “admin ativa uma mensalidade inativa somente após a confirmação” e “envia para o backend o mês de início escolhido na ativação”. Fixtures usam vencimento 10/12/2026, já vencido em 12/12/2026; a UI desabilita confirmação e oferece próximo ciclo. Não alterados domínio/testes financeiros.
- Uma execução inicial travou no novo harness de logout sem rota de destino; corrigido com Routes e login. Não era loop das rotas reais do produto.
- A execução de suíte simultânea ao build teve 8 ENOENT de SEO porque o build recria dist. Descartada como evidência final: validação correta executa build antes dos testes que consomem dist.
- `git diff --check`: aprovado.

## QA visual

Navegador in-app iab indisponível; inventário ofereceu Chrome conectado ao Codex. QA pelas APIs CUA do Codex nesse Chrome, sem Playwright MCP. Harness local importou AuthProvider/guards/CSS reais e substituiu fetch por 503/perfil staff fictícios em 127.0.0.1:5176; não chamou backend ou produção.

Screenshots observadas a **360×800, 768×900 e 1440×900**, com scrollWidth igual à largura em todos os tamanhos. Conferidos texto legível, botão, foco sólido via teclado, repetição manual durante falha, recuperação após restaurar mock, mesma URL e rascunho preservado após falha de revalidação. Admin/staff/client e cinco guards também cobertos nos testes. Viewport restaurado, aba fechada, servidor parado; harness removido.

## Limites, recuperação e entrega

- Sem deadline novo/retry geral/banner/polling; fetch que nunca termina ainda depende da etapa 2.
- Após refresh indisponível, SSE pausa tentativas automáticas nesta F1; nova inscrição/recarregamento permite retomar. Backoff e recuperação coordenada pertencem à etapa 3. A pausa evita reusar token rotativo de resultado incerto.
- Perfil confirmado permanece com permissões anteriores durante falha de revalidação; aviso global de desatualização fica para etapa 2 conforme escopo.
- Compatibilidade exercitada por mocks do formato antigo de erros/tokens/perfil. Gate 1 ainda exige integração com backend antigo/novo e Postgres descartável pelo coordenador. Não houve homologação de pagamentos/envios reais.
- Limpeza recursiva da extração de baseline foi bloqueada pela política automática de execução. Artefatos de diagnóstico preservados localmente fora do commit; nenhuma solicitação de permissão foi necessária para entregar código/PR.
- Implementação commitada em `d0dc236` e enviada para `origin/codex/tenka-resilience-frontend`. [PR draft #2](https://github.com/freelandoo/tenka/pull/2), base master, anexado ao chat. Este checkpoint recebe um commit documental de fechamento na mesma branch. Próxima ação: coordenador revisar ambos os PRs e validar Gate 1 antes de autorizar etapa 2. Não avançar sozinho.

## Ajuste solicitado no Gate 1 — 13/12/2026

Revisão do coordenador confirmou em `backend/src/auth/service.ts:123` que refresh com token existente e perfil ausente devolve `not-found` 401. Escopo adicional restrito à F1, mesma branch/worktree; nenhum arquivo backend alterado.

Reprodução antes da correção: `npm test -- src/lib/api/client.test.ts src/features/auth/AuthContext.integration.test.tsx`: **2 falhas / 15 aprovados**. O not-found 401 do refresh mantinha credenciais; login em voo seguido de signOut deixava contexto signed-out, mas authService.login persistia tokens tardios.

Correção: doRefresh também invalida not-found **somente em 401 de /auth/refresh**. Teste separado garante not-found 404 de recurso sem logout. authService mantém uma geração de intenção de login/logout em memória e rejeita login obsoleto antes de salvar tokens. Reutiliza o mecanismo de geração já adotado no AuthContext, sem novo armazenamento, biblioteca, retry ou contrato público.

Novo teste integrado monta AuthProvider com authService/client reais e fetch fictício controlável, cobrindo logout antes de resposta de login, login normal e resposta antiga após login mais recente. O teste do logout reproduziu a persistência indevida antes da correção. Todos os dados são fictícios.

Validação atual: `npm test -- src/lib/api src/features/auth --maxWorkers=2`: **45 aprovados, 6 arquivos**. Build `npm run build`: aprovado, incluindo Innovation Week e os avisos de tamanho de chunks já conhecidos. Suíte completa, após terminar o build: `npm test -- --maxWorkers=2 --reporter=dot`: **416 aprovados / 2 falhas financeiras preexistentes, 61 arquivos, 418 testes**, duração 77,95 s. `git diff --check`: aprovado. Alterações sem impacto de layout; nenhum QA visual novo necessário para este ajuste de classificação/concorrência, permanecendo a evidência visual anterior. Falhas financeiras preexistentes fora do escopo.

Entrega deste ajuste: commit/push na mesma branch e atualização do PR draft #2, sem merge/deploy. Próxima ação continua sendo revisão do coordenador no Gate 1; etapa 2 não iniciada.
