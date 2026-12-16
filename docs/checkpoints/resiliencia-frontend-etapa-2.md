# Resiliência frontend — etapa 2 (F2)

Data: 13/12/2026. Branch `codex/tenka-resilience-frontend-stage2`, base comum `45f0739`. Worktree `C:/Users/Victor/.codex/worktrees/tenka-resilience-frontend/tenka` confirmada e anexada a este chat. Coordenador permanece responsável por integração/Gate 2; [PR de integração #3](https://github.com/freelandoo/tenka/pull/3). Não editar master/produção, backend/contrato/ADR ou avançar à etapa 3.

## Preparação e método

Lidos integralmente o handoff F2, checkpoint Gate 1, ADR 0001, plano e schema. Reaplicadas as skills project-start-check, codebase-memory, diagnosing-bugs local, codex-claude-design-stack, impeccable-design-polish e delivery-evidence já lidas nesta sessão. Estado preexistente: somente `.qa-f1-*`/baseline locais, preservados fora do commit, sem exclusão recursiva. Nenhuma edição no checkout principal ou worktree backend.

`index_status` e `check_index_coverage` não encontram índice para esta worktree. Fallback por fonte/rg nas superfícies de transporte, auth, layout, serviços consumidores e rotas/adaptadores backend correspondentes; não alegar índice atualizado do diff. Inventário dirigido encontrou 172 referências apiRequest nos serviços, além de fetches próprios da loja/páginas públicas. Não migrar indiscriminadamente esses clientes independentes nesta etapa.

## Pesquisa, opções e decisão

- [MDN AbortSignal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal): abortar transporte e consumo do corpo; distinguir timeout de cancelamento e remover listeners. Testes cobrem fetch pendurado, corpo pendurado, abort prévio/em voo e unmount.
- [MDN Page Visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API): visibilitychange/document.visibilityState orientam pausa das sondas; teste verifica aba oculta e retorno.
- [MDN Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After): aceita segundos ou data HTTP. O cliente interpreta ambos e aplica espera mínima à sonda, sem repetir a operação original.
- [Discussão WHATWG/fetch #951](https://github.com/whatwg/fetch/issues/951): risco de limitar só cabeçalhos e deixar leitura do corpo indefinida. Usada como hipótese e validada em teste determinístico de body pendurado.
- [Ky upstream](https://github.com/sindresorhus/ky): compara timeout por tentativa/total e política de retry existente. É reutilizável, mas sua adoção exigiria adaptar autenticação/single-flight e desativar política de retry; nenhuma dependência nova é necessária nesta F2.

Decisão: AbortController nativo e um escopo de prazo que abrange a chamada inteira (incluindo leitura do corpo e espera de refresh compartilhado), com limpeza em finally. O refresh tem prazo próprio de 15 s e não recebe abort do consumidor individual: um consumidor cancelado não interrompe a rotação compartilhada. O transporte aborta efetivamente o fetch além de encerrar a espera. Sem novo retry geral.

Conectividade: store em memória compartilhado, useSyncExternalStore e um monitor com contagem de consumidores; só é ativado por AuthProvider/PanelLayout no painel com sessão em validação ou confirmada. Uma única sonda `/ready` sem bearer, no-store, deadline de 3 s; backoff de 5/10/20/30 s, respeita Retry-After mesmo quando superior ao backoff. Pausa e aborta sonda em offline/hidden, cancela timers/listeners no último unmount/logout. Um sucesso isolado de recurso não declara recuperação; `/ready` deve confirmar status ready e db true (state ready, se fornecido). Sem exigir state no backend antigo.

## Auditoria de prazos antes do default

Fonte de configuração: `requestBudget.ts`, sem alterar serviços de domínio ou regras financeiras.

| Superfície | Evidência local | Orçamento F2 |
| --- | --- | --- |
| Chamadas comuns | cliente sem prazo anterior | 15 s |
| Login | authService + hash/login backend | 30 s; refresh e logout best-effort 15 s |
| WhatsApp/reuniões | Evolution 15 s por chamada (`backend/src/whatsapp/evolution.ts`) e criação de reunião existente | 60 s |
| Upload/download de nota | `collectionsService.ts`, `backend/src/collections/routes.ts`: PDF até 5 MB, base64 até ~6,7 MB | 120 s |
| Miniatura de produto, POST/PATCH /admin/store/products | `store/admin/adminApi.ts`, `modules/storeAdmin.ts`: miniatura base64 até 800 KB, body até 2 MB | 120 s |
| Famílias financeiras/cobranças/checkout/serviços | Asaas padrão 60 s por chamada; caminhos síncronos podem realizar múltiplas chamadas; Mercado Pago 20 s | 360 s, evitando reduzir a 15 s |
| POST /admin/finance/reconciliation | `finance/reconciliationRun.ts`: até 100 páginas e sincronização de assinaturas, sem prazo total do backend | null explícito: preservar comportamento sem limite total nesta etapa |
| GET /admin/finance/client-links | `modules/financeClientLinks.ts`: atualiza cada link aberto, sem limite de quantidade | null explícito |
| POST /finance/external-payments/:id/cancel | `modules/financeExternalPayments.ts`: consulta e cancela pagamentos abertos da assinatura, quantidade variável | null explícito |

Os 360 s são um orçamento conservador do cliente para os defaults atuais, não SLA/garantia de conclusão do backend. Configurações de provedor ou volume fora desses defaults podem exigir override `timeoutMs`; os três legados não limitados continuam uma limitação explícita. O contrato do backend não fornece limite total para eles; introduzir execução persistente/limite de domínio exigiria outra revisão. Timeout do navegador não confirma cancelamento remoto. Nenhuma requisição de mutação, GET ou refresh é repetida por uma política nova.

## Implementação

- `errors.ts` mantém a assinatura pública ApiError(status, code, message), com quarto argumento e metadados opcionais (requestId, retryAfterSeconds, retryable, outcomeUnknown). Reexport pelo client preserva imports existentes.
- `config.ts`, `transport.ts`, `requestBudget.ts` extraem somente responsabilidades do transporte. Respostas HTML/malformadas nunca viram texto técnico na UI; erros 5xx têm mensagem segura. JSON aditivo é opcional; códigos e status legados são preservados. RequestId é limitado a alfabeto/tamanho seguro.
- `client.ts` integra deadline/signal, preserva single-flight, rotação, not-found401/invalid-refresh/user-disabled e geração de intenção F1. Timeout/rede de mutação recebem mensagem de confirmação incerta e não botão de repetição. Cancelamento não emite falha global ou logout.
- `authService.ts` aceita signal opcional no me e limita revogação best-effort do logout; AuthContext cancela bootstrap/revalidação anterior, logout e unmount, mantendo geração contra respostas atrasadas.
- `connectivity.ts` mantém somente fase/flag de resultado incerto em memória; não grava dados/credenciais novos em storage. 400/403, dependency-timeout e códigos específicos de provedor (inclusive asaas-nao-configurado503/asaas-recusou502) não disparam indisponibilidade global. Somente falhas de transporte, service-unavailable e gateway sem código de domínio participam dessa classificação. Resultado incerto permanece avisado mesmo após readiness positivo, até dispensa explícita.
- `ConnectionStatus.tsx`/CSS e PanelLayout: um aviso discreto aria-live polite, sem toasts repetidos, com cabeçalho fixo agrupado. Conteúdo/formulário não remonta nas transições. Bootstrap não verificado continua bloqueado nos guards F1. Recuperação não afirma que os dados já foram recarregados; orienta atualização quando possível.

## Reprodução e validação

Antes da correção: teste `transport.test.ts` com fake clock e fetch abortável — **5 falhas/5 testes**, incluindo requests sem término, cancelamento sem efeito, body sem sinal e gateway sem mensagem/metadados. Na versão antiga, o teste de body encontrou falta de signal e registrou uma rejeição do harness; após implementação não há rejeição não tratada. Comando: Node 22.23.4 + vitest run src/lib/api/transport.test.ts --maxWorkers=2 --testTimeout=1000.

Hipóteses confirmadas: fetch e body não tinham deadline; cancelamento não era propagado; gateway era tratado apenas como código bruto; não existia monitor compartilhado. Correções reutilizam os pontos existentes, sem substituir sistema de autenticação.

Runtime executável: `C:/Users/Victor/AppData/Local/npm-cache/_npx/361c55be1121897e/node_modules/node/bin/node.exe`, versão **v22.23.4** conferida. Build por `npm run build` com esse diretório prependido ao PATH para TypeScript/Vite e build encadeado da Innovation Week herdarem o mesmo runtime. Sem atualização global/lockfile.

- Focados: Node 22.23.4 + `vitest run src/lib/api src/features/auth src/components/connectivity --maxWorkers=2`: **67 aprovados, 1 opt-in pulado**, 11 arquivos.
- Build final: `npm run build` **aprovado**, incluindo SEO e Innovation Week; avisos de chunks grandes preexistentes.
- Suíte completa após build, Node 22.23.4 + `vitest run --maxWorkers=2 --reporter=dot`: **440 aprovados, 1 opt-in pulado**, 66 arquivos, 441 testes, revalidação final em 96,49 s; zero falhas. Avisos existentes de act/GSAP/canvas no jsdom.
- `git diff --check`: aprovado.
- Uma edição intermediária com codificação padrão do Python corrompeu acentos em transport.ts; os testes exatos de mensagem detectaram duas falhas, UTF-8 foi corrigido e focados/build refeitos. Versão final sem essa regressão.

O teste real opt-in do Gate 1 depende de backend compilado/node_modules, ausentes nesta worktree frontend. Não foi executado aqui nem alterado seu modo LEGACY; continua pulado por default. O coordenador fará Gate 2 com os dois lados integrados, incluindo restart/compatibilidade real. Não declarar homologação B2 a partir destes mocks.

## QA visual integrado

Navegador in-app IAB disponível nesta etapa. Harness local temporário em 127.0.0.1:5177 importou AuthProvider, guards, PanelLayout e CSS reais; fetch/EventSource foram substituídos por mocks fictícios, sem backend, rede de produção ou credenciais reais. Screenshots inspecionadas em **360×800, 768×900 e 1440×900**, sem overflow horizontal (scrollWidth <= viewport). Transições indisponível/offline/reconectando/recuperado, um único role=status, foco sólido no botão Dispensar, texto legível e rascunho preservado na mesma rota.

QA identificou que aviso fora do cabeçalho saía da tela ao continuar edição; corrigido agrupando aviso/cabeçalho sticky. Captura de tablet durante animação de breakpoint foi refeita após estabilização; layout final sem faixa de sidebar sobre o formulário. Viewport restaurado, aba fechada, servidor parado e harness removido sem exclusão recursiva. Artefatos F1 preservados.

## Entrega e próxima ação

Implementação commitada em `475add6`, push em `origin/codex/tenka-resilience-frontend-stage2`. [PR draft #5](https://github.com/freelandoo/tenka/pull/5), anexado a este chat; checkpoint recebe commit documental de fechamento na mesma branch. Base do PR é **codex/tenka-resilience-integration**, não master. Sem merge, auto-merge, deploy, alteração backend/contrato ou teste destrutivo em produção. F2 encerra nesta entrega; aguardar revisão/Gate 2 do coordenador. Retry de leituras, revalidação geral após reconexão e backoff SSE continuam na etapa 3.

Revisão final de isolamento: novo cenário com códigos específicos Asaas 502/503 ficou vermelho (1 falha/5 aprovados em connectivity.test.ts); classificação foi restringida para não transformar erro de provedor em queda global da API. Revalidação final após esse ajuste registrada na entrega.

Registro de estabilidade: uma repetição de suíte após o ajuste de isolamento terminou com 439 aprovados e 1 falha no teste financeiro existente “avisa quando o mês escolhido já passou e oferece o próximo ciclo” (SubscriptionList.test.tsx:350, valor de mês ainda 2026-09 logo após clique). Component/teste não têm diff contra 45f0739; nova execução isolada do arquivo em Node 22.23.4 aprovou os 24 testes, sem qualquer edição. Suíte repetida para verificar o conjunto; não atribuir causa definitiva nem corrigir esse teste fora do escopo F2.

Revalidação final após ajustes de isolamento/upload: suíte completa **440 aprovados, 1 opt-in pulado, zero falhas**, 66 arquivos, 441 testes, 96,49 s. Focado continua 67 aprovados/1 pulado. Oscilação financeira mencionada acima passou na repetição completa, sem editar componente/teste financeiro.

## Fechamento F2 solicitado pelo Gate 2 — 13/12/2026

Coordenador pediu revisão pontual da classificação de timeout essencial, alfabeto de requestId e auditoria de sonda/cancelamento. Mesma worktree/branch frontend; nenhum arquivo de backend, contrato, financeiro ou integração alterado. Fontes consultadas em leitura por git show: `origin/codex/tenka-resilience-backend-stage2` (`edd6b1c1f43e55502867d5d49aa7f49d37ce36af`), `backend/src/runtime/errors.ts` e `backend/src/app.ts`, além dos adaptadores Asaas/MP da base. Pesquisa de AbortSignal/Retry-After e decisão de transporte nativo da F2 continuam aplicáveis.

Reprodução: Node 22.23.4 + vitest run src/lib/api/transport.test.ts src/lib/api/connectivity.test.ts --maxWorkers=2: **3 falhas / 20 aprovados**. Corpo real de B2 com HTTP504 `{error:'dependency-timeout',retryable:true,requestId:...}` mantinha fase healthy; requestId com `:` era descartado tanto no header quanto no corpo.

Decisão/correção: classificar como indisponibilidade essencial o código reservado `dependency-timeout` em **HTTP504 com retryable:true**, sem transformar códigos específicos Asaas/MP em falha global. Não exigir requestId como condição de classificação, preservando metadados opcionais. `dependency-timeout` legado sem marcação retryable continua local, assim como mensagens específicas atuais dos provedores. A sonda apenas consulta readiness; retryable não repete a operação original. O alfabeto de requestId agora coincide com backend: `[A-Za-z0-9._:-]`, comprimento 1–128; espaços, markup e IDs longos continuam rejeitados.

Auditoria de invariantes acrescentada aos testes reais de apiRequest/monitor com fetch fictício:

- Corpo padronizado B2 aciona unavailable e sonda confirma recovered; timeout Asaas504 e MP502 com suas mensagens específicas mantêm a recuperação global inativa.
- Header Retry-After **60 s** não antecipa sonda, inclusive após hidden/offline/online; o mesmo header na resposta da própria sonda também mantém 60 s (não é reduzido ao teto de backoff 30 s).
- Deadline de **3 s** da sonda aborta efetivamente o signal do body pendurado.
- POST com body pendurado abortado pelo usuário ou deadline não é repetido, mesmo após avançar o relógio em mais 120 s; testes anteriores de fetch/refresh e cancelamento continuam.
- requestId com `:` aceito do header/corpo; valores com markup/espaço ou mais de 128 caracteres rejeitados.

Sem alteração visual: usa o mesmo aviso/layout já verificado no IAB; nova validação é comportamental, sem repetir QA de layout ou abrir produção. Sem retry/SSE/etapa 3 ou mudança de contrato. Validação do fechamento: **75 aprovados / 1 opt-in pulado** no conjunto focado; build completo aprovado em Node **22.23.4** (inclui Innovation Week); suíte completa executada após o build: **448 aprovados / 1 opt-in pulado, zero falhas**, 66 arquivos/449 testes, 223,59 s. `git diff --check` aprovado. Fechamento entregue na mesma branch `codex/tenka-resilience-frontend-stage2` e no [PR draft #5](https://github.com/freelandoo/tenka/pull/5); evidência de commit/push no histórico da branch. Aguardar integração/revisão do coordenador no Gate 2, sem merge ou deploy manual.
