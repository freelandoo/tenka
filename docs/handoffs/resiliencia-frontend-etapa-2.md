# Frontend F2 — transporte e indisponibilidade

Autorização: continuar implementação gradual após Gate 1 do coordenador. Leia `docs/checkpoints/resiliencia-integracao-etapa-1.md`, ADR 0001, plano e schema. Você não está sozinho: backend B2 é outro chat/worktree. Coordenador integra e resolve contrato; não reverter trabalho alheio ou editar backend/Innovation/master, contrato ou arquitetura unilateralmente.

Use worktree frontend já existente e branch nova `codex/tenka-resilience-frontend-stage2`, criada pelo coordenador sobre a base comum da integração. Confira cwd/branch/base e regras atuais. Artefatos `.qa-f1-*`/baseline preexistentes são locais; preservar, não incluir em commits nem executar exclusão recursiva para limpá-los.

Skills: project-start-check, codebase-memory, diagnosing-bugs, codex-claude-design-stack, impeccable-design-polish e delivery-evidence. Node >=22.23.4 disponível via `npx --yes --package=node@22.23.4 node`; npm global pode escolher outro runtime. QA visual só navegador integrado, sem Playwright MCP ou tokens reais. Preservar F1 e ajustes de revisão: not-found401 no refresh, logout contra login tardio, tokens e guards seguros.

## Escopo e propriedade

`src/lib/api/`, componentes de conexão/estado estritamente necessários, AuthContext/guards somente para integração, PanelLayout, estilos correspondentes e testes. Sem redesign, alteração de regras financeiras, nova política geral de retry de leitura (etapa 3), backoff SSE novo, novo serviço de monitoramento ou biblioteca visual.

1. Adicionar deadline/cancelamento ao transporte, compatível com assinatura ApiError e consumidores atuais. ApiError pode ganhar metadados opcionais; rede/timeout/cancelamento são distintos. Cancelamento de navegação não deve gerar alerta global ou logout.
2. Auditar consumidores longos (conciliação, cobrança, upload e login/refresh) ANTES de fixar 15 s default. Usar orçamento explícito onde o backend já espera mais; timeout do navegador nunca significa que efeito remoto foi cancelado. Não repetir POST/PATCH/DELETE ou refresh por timer.
3. Interpretar erro JSON aditivo sem exigir novos campos de backend antigo. Aceitar gateway HTML e respostas malformadas sem exibir stack/HTML ao usuário. Respeitar Retry-After para sondagem, sem repetição automática de mutação. RequestId opcional para suporte; não mostrar cabeçalhos/credenciais.
4. Um estado compartilhado de conectividade no painel: offline, serviço indisponível, reconectando, recuperado. Sondagem deduplicada de readiness somente enquanto painel ativo em falha, backoff até 30 s, pausa offline/aba oculta, cleanup no logout/unmount. Não iniciar polling no marketing estático. navigator.onLine não é prova de API disponível.
5. Aviso discreto e acessível, sem enxurrada de toast; manter conteúdo já confirmado/formulário durante falha e indicar desatualização. Bootstrap sem perfil verificado continua bloqueado com recuperação F1. Não persistir novos dados privados em storage.

## Contrato e critérios de aceite

Fonte `docs/contracts/resilience-v1.schema.json`: backend preserva error/message e códigos de domínio; saúde pronta 200/ready/db true/state ready, demais estados503; Retry-After e X-Request-Id opcionais no cliente. B2 expõe headers por CORS. Front funciona com API antiga sem state/requestId.

Testar: fetch pendurado termina no prazo; aborto explícito não desloga/não avisa falha global; 502 HTML vira erro legível; refresh indisponível preserva sessão; mutation timeout não repete request; requisição longa mantém orçamento correto; apenas uma sonda entre consumidores; pausa em aba oculta/offline e cleanup; sucesso real recupera UI sem apagar formulário; 400/403 não viram indisponibilidade geral. Testes determinísticos com fake clock onde adequado, sem injetar falha em produção.

Revisar callers reais antes de mudar RequestOptions. Manter datas dos testes determinísticas: o coordenador corrigiu dois testes SubscriptionList apenas com relógio de fixture. Sem ampliar mudanças financeiras. QA visual 360/768/1440 px, foco/teclado/aria-live/overflow e estados de reconexão com mocks fictícios. Registrar limitação se navegador integrado indisponível.

Rodar build antes dos testes que leem dist; depois suíte completa e teste de integração opt-in quando pertinente. Modo LEGACY do Gate1 é restrito ao diff B1 e deve ser rodado na base integrada, não enfraquecido para aceitar qualquer backend novo. Checkpoint `docs/checkpoints/resiliencia-frontend-etapa-2.md`; commit/push da sua branch, PR draft com base `codex/tenka-resilience-integration`, sem merge/deploy. Parar após F2, sem etapa 3; coordenador executa Gate 2.
