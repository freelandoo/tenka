# Plano incremental — confiabilidade da Tenka

Base: [ADR 0001](../architecture/0001-resiliencia.md). Pedido do operador: definir arquitetura primeiro, dividir frontend/backend em dois chats e implementar aos poucos, com plano etapa a etapa.

Estado em 13/12/2026: Gates 1 e 2 validados pelo coordenador na branch `codex/tenka-resilience-integration`, com Node 22.23.4, builds/suítes verdes, contrato, restart de Postgres descartável e compatibilidade frontend/backend anterior. [Gate 1](../checkpoints/resiliencia-integracao-etapa-1.md) e [Gate 2](../checkpoints/resiliencia-integracao-etapa-2.md). B2/F2 e seus achados de revisão estão integrados; etapa 3 ainda não iniciada. Próxima ação: definir o recorte B3/F3 e sua validação antes de despachar nova implementação. Master/produção ainda não recebem as correções preventivas.

## Método de execução

Uma etapa ativa por vez. Os dois chats podem trabalhar em paralelo dentro da etapa; não antecipam a próxima. Cada um confirma pasta/regras/git, escreve reprodução que falha antes da correção, implementa o menor recorte e registra evidências. Integração fica no chat coordenador; merge/publicação de código novo fica depois da revisão de ambos, sem auto-merge pelos implementadores. Commit/push de cada branch segue a regra do projeto.

Branches de trabalho: `codex/tenka-resilience-backend` e `codex/tenka-resilience-frontend`. Worktrees isoladas em `C:/Users/Victor/.codex/worktrees/tenka-resilience-backend/tenka` e `C:/Users/Victor/.codex/worktrees/tenka-resilience-frontend/tenka`. Ambos partem do commit da arquitetura. Não editar o checkout principal nem mudanças preexistentes de auditoria/diagnóstico.

## Etapa 0 — recuperação e preparação (coordenador)

1. Inspecionar Railway/logs e identificar causa direta.
2. Reiniciar apenas o deployment atual da API.
3. Confirmar readiness 200/db true e zero migrations novas.
4. Definir ADR, contrato, runbook, skills e responsabilidades.
5. Criar dois chats com worktrees próprias e escopo da etapa 1.

Aceite: evidência de recuperação e documentos versionados, sem confundir planejamento com correção preventiva publicada. Estado inicial: recuperação e arquitetura concluídas; registro dos chats será anexado ao checkpoint.

## Etapa 1 — conter quedas e preservar sessão (gate validado em integração)

### Backend — B1

1. Criar teste que emita erro real no pool ocioso/mecanismo equivalente e reproduza a ausência do listener. Usar processo filho se necessário para provar que erro não tratado encerra o Node, sem matar o runner de testes.
2. Tratar evento de erro do pool com log sanitizado; testar que erro não vaza connectionString/cliente/credenciais e que aquisição seguinte pode recuperar. Não esconder erro de query/transaction.
3. Limitar aquisição de conexão a 5 s com configuração/teste significativo. Preservar timeout distinto para migrations; não introduzir retry de transação ou regra financeira.
4. Capturar rejeições de `financeWorker.start`, timer e `kick`, sem mudar claims, idempotência ou efeitos externos. Testar reentrada e recuperação do tick posterior.
5. Rodar build e testes pertinentes, depois suíte backend; registrar baseline/falhas preexistentes. Usar mocks/DB descartável, nunca produção.

### Frontend — F1

1. Reproduzir refresh 503, falha de rede e 401 de access seguido de refresh indisponível. Demonstrar que tokens são apagados pelo comportamento antigo.
2. Representar refresh renovado/inválido/transitório, mantendo API pública compatível ou migrando todos os consumidores verificados. Preservar single-flight e rotação; não repetir refresh automaticamente após timeout de resultado incerto.
3. Limpar sessão só por invalidação comprovada ou logout explícito. Cobrir 401 `invalid-refresh`, 403 `user-disabled` e 403 comum de recurso sem logout.
4. Implementar estado temporariamente indisponível no bootstrap da sessão e em TODOS os guards, com recuperação explícita. Sem perfil confirmado, não montar conteúdo protegido; com sessão verificada, preservar perfil durante falha transitória.
5. Mensagem simples acessível para recuperar sessão, preservando rota e sem redirect em loop. Sem redesign, banner global/polling ainda fora desta etapa.
6. Rodar build/testes frontend e QA no navegador integrado com dados fictícios em serviço local/mocks; nunca gravar tokens reais em fixtures ou screenshots.

### Gate 1 — coordenador

- Conferir diffs/contratos e ausência de mudanças financeiras/cópia de segredos.
- Rodar suites/builds combinados na branch de integração quando ambos concluírem; testar frontend contra backend antigo e novo para este recorte.
- Em ambiente isolado, interromper e restaurar Postgres: erro de conexão ociosa não derruba processo; sessão não é apagada por indisponibilidade. Se a primeira etapa ainda depender de reinício em algum caminho de boot, registrar a limitação resolvida na etapa 2.
- PRs draft independentes, commits e checkpoints. Avançar só depois do gate validado e da autorização do coordenador para a próxima etapa. Não declarar a arquitetura inteira implementada.

## Etapa 2 — ciclo de vida, readiness e contrato de erro (gate validado em integração)

Backend: separar composição/boot com teste, classificar erro transitório/permanente, espera de conexão com orçamento de 90 s, migrations antes de readiness, gate de domínio e início único de jobs. Implementar readiness limitado/cacheado, liveness sem query, contrato JSON aditivo, requestId/CORS e serializer seguro. Trocar healthcheck Railway para `/ready` somente na entrega validada.

Frontend: adicionar prazo/cancelamento e classificação central em `apiRequest` preservando operações longas; tratamento de gateway HTML/JSON; aviso compartilhado discreto e probe deduplicado no painel, sem polling no marketing. Respeitar Retry-After e cancelar no unmount.

Gate 2: startup lento não aceita domínio antes do schema; migration inválida falha de forma explícita sem loop; banco ausente devolve 503 em prazo; cliente antigo continua funcionando; 502 HTML não quebra tela; cancelamento de navegação não desloga nem avisa erro global.

## Etapa 3 — jobs, SSE e efeitos externos

Backend: gerenciar timers e in-flight de todos os jobs existentes, erro observável por tick, pausa segura quando claim não confirma, shutdown até 20 s. Corrigir lifecycle do LISTEN e reutilizar timeouts de adaptadores com semântica de uncertain existente. Investigar aviso pg sobre query concorrente na mesma conexão antes de mexer em workers; não suprimir warning.

Frontend: reconexão SSE com jitter/backoff e revalidação, leituras seguras com no máximo duas novas tentativas e orçamento total de 30 s, preservar formulário/carrinho, mensagens de resultado não confirmado em ações financeiras/WhatsApp. Não fazer retry de mutação. Reusar os boundaries existentes e testar chunks após deploy.

Gate 3: falha de WhatsApp não derruba cadastro; timeout de cobrança não cria outra cobrança; webhook duplicado não duplica lançamento; SSE recupera e refaz leitura; logout/unmount/drain removem timers; sem callbacks financeiros disparados após fechamento do pool.

## Etapa 4 — operação, CI e publicação gradual

Backend: CI com build/testes e teste de falha contra Postgres descartável; probe de readiness executável em CI/cron com concurrency, timeout e logs sanitizados. Preparar alerta com destinatário/integração concretos; não contratar serviço nem enviar mensagens de teste sem autorização específica. Verificar política efetiva de restart, orçamento de startup e backup/restore disponíveis sem restaurar sobre produção.

Frontend: testes de regressão de login, sessão, painel, catálogo, erro/recuperação, offline e responsividade a 360/768/1440 px; QA no navegador integrado. Validar que conteúdo realmente vazio não é usado para mascarar erro.

Coordenador: integrar backend compatível antes de frontend; rollout de uma etapa por vez, smoke de leitura após deploy, observação de logs, rollback de código conhecido quando necessário. Não executar fault injection em produção. Não há nova migration planejada; se surgir necessidade, revisar separadamente.

Gate 4: deploy identificado e readiness 200, ausência de novos erros críticos na janela observada, fluxos de leitura homologados e limitações explícitas de pagamentos/envios não exercitados. Confiabilidade não equivale a garantia de zero falhas.

## Evidência mínima de cada entrega

Checkpoint em `docs/checkpoints/resiliencia-<backend|frontend>-etapa-<n>.md`: objetivo, branch/base, arquivos, teste reproduzindo erro, comando de validação, resultado, limitações, commit/push/PR e próxima ação. Não incluir dados de produção. Cada chat para após concluir a etapa 1 e não inicia etapa 2 sozinho.
