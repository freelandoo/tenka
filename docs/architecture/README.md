# Arquitetura operacional da Tenka

Entrada para mudanças de confiabilidade do site, painel, API e integrações.

1. [Decisão de arquitetura e contratos](0001-resiliencia.md).
2. [Plano de implementação por etapas](../plans/resiliencia-tenka.md).
3. [Contrato JSON de erros e readiness](../contracts/resilience-v1.schema.json).
4. [Recuperação de produção](../runbooks/recuperacao-producao.md).
5. [Execução backend](../handoffs/resiliencia-backend.md) e [execução frontend](../handoffs/resiliencia-frontend.md).
6. [Diárias: ciclo da semana, pendências e avisos](0002-diarias-ciclo-semanal.md).

Decisões técnicas ficam neste diretório; procedimento operacional, em `docs/runbooks`; contratos, em `docs/contracts`; avanço e evidências, em `docs/checkpoints`. Não adicionar outro catálogo paralelo nem duplicar regras de negócio nesses documentos.

A arquitetura é a direção aprovada pelo pedido do operador em 12/12/2026. Os comportamentos descritos como alvo só existem depois da implementação e validação da etapa correspondente. Cada chat implementador deve registrar o que de fato entregou.

Estado em 13/12: [Gate 2 validado em integração](../checkpoints/resiliencia-integracao-etapa-2.md), com os dois chats e seus ajustes de revisão consolidados. Etapa 3 não iniciada; implementação preventiva ainda fora de master/produção.
