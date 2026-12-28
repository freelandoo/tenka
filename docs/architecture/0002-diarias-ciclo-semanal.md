# ADR 0002 — Diárias: ciclo da semana, pendências e avisos

Data: 28/12/2026. Estado: implementado. Tela: Painel → Projetos → Diárias.

## Problema

Uma tarefa atrasada aparecia na semana atual dentro da célula de hoje, com a data original trocada só na tela e um alfinete vermelho. Na semana de origem ela continuava igual a qualquer outra. Nada dizia qual semana era passado, e mover a tarefa apagava o sinal de que ela tinha sido planejada antes. Dias anteriores da própria semana nem eram marcados como atrasados, embora o relatório do WhatsApp já os contasse assim.

## O que outras ferramentas fazem

| Referência | Regra | O que adotamos |
|---|---|---|
| [Linear, ciclos](https://linear.app/docs/use-cycles) | Ciclo encerrado vira retrato histórico; o que sobrou segue adiante | Semana passada com aparência e resumo próprios |
| [Jira, concluir sprint](https://support.atlassian.com/jira-software-cloud/docs/complete-a-sprint/) | Uma pessoa escolhe o destino do que não terminou | Nada muda de dia sozinho: feita, novo dia ou descartar |
| [Sunsama, rollover](https://help.sunsama.com/docs/getting-started/basics/task-rollover-and-recurring-tasks-the-basics) | Repetição não se acumula em duplicata | Ocorrências sem registro viram um item só |
| [Kanban University](https://kanban.university/kanban-guide/) | Regras explícitas e visíveis junto do quadro | Situação escrita na aba, na faixa e no post-it |
| [Trello, recolher lista](https://support.atlassian.com/trello/docs/collapse-or-expand-a-list/) | Lista recolhida mostra só nome e contagem | Feitas do dia viram "N feitas" |
| [Scrum.org, quadro legível](https://www.scrum.org/resources/blog/dont-get-lost-your-plans) | Menos campos no cartão | Cartão com título e uma linha de contexto; nada redundante |
| [Sunsama, planejamento semanal](https://help.sunsama.com/docs/usage-guides/weekly-objectives/weekly-planning) | Planejar na segunda, rever na sexta, com ação de levar adiante | "Revisão da semana" de sexta a domingo, com "Próxima segunda" |

Alternativa descartada: rolagem automática como no Linear e no Sunsama. Ela mudaria datas sem decisão de ninguém e, aqui, a data também dispara aviso no WhatsApp.

## Regras

- **Feita** = `row_key` `execucao`. **A fazer** = `planejamento`. Na tela não são mais duas linhas: cada dia é uma coluna, com as feitas recolhidas embaixo.
- **Atrasada** = em Planejamento com dia anterior a hoje (São Paulo). Mesma regra na tela e no relatório.
- **Pendente** = atrasada de semana anterior. Aparece na lista do topo da semana atual, com a data original.
- **Levada adiante** = tinha passado do dia e mudou para depois. Replanejar antes da data não conta. Voltar para trás desfaz.
- **Quadro**: hoje é mais largo, fim de semana vazio encolhe e, em largura pequena, os dias empilham. Não há rolagem lateral.
- **Cartão**: a cor do post-it é uma faixa. O próprio nome não aparece em "Minhas"; "Adiada N×" aparece a partir de 2.
- **Dia do "feito"**: tarefa avulsa entra em hoje; repetição atrasada fica no próprio dia.

## Módulos

| Camada | Arquivo | Responsabilidade |
|---|---|---|
| Banco | `0094_daily_task_carries.sql` | Rastro por gatilho, válido em qualquer caminho que mude o dia |
| Back-end | `modules/dailySettle.ts` | Feito, remarcar e descartar, em lote e numa transação |
| Back-end | `modules/dailies.ts` | Rotas: validam e delegam |
| Back-end | `reminders/sections/{lists,operations}.ts` | Texto e números do WhatsApp |
| Front-end | `dailies/timeline.ts` | Regras puras de tempo, testadas |
| Front-end | `hooks/{useDailies,useDailyCounts,useToday}.ts` | Dados da semana, contagem das abas, virada do dia |
| Front-end | `components/Daily{Grid,Day,Card,WeekTabs,WeekStatus,OverdueTray,CarriedNote}.tsx` | Uma peça visual cada |

### Contrato

- `GET /dailies?start&end[&includeOverduePlanning=true]` → `{ tasks, carried }`. `tasks[].carry_count` = vezes adiada. `carried[]` = o que era do período e hoje está depois dele (`from_day` → `day`, `row_key`).
- `POST /dailies/settle` `{ action: 'done' | 'reschedule' | 'discard', ids: uuid[1..200], day? }` → `{ settled: uuid[] }`. Ignora o que já saiu de Planejamento. `reschedule` para o passado → 400.
- `GET /dailies/stats` ganhou `day` e gera as repetições do período antes de contar.

## Casos de uso

| Situação | Comportamento |
|---|---|
| Abrir semana passada | Aba tracejada, faixa "Semana encerrada", feitas recuadas, não feitas em destaque |
| Tarefa saiu da semana passada | Rastro no dia de origem: "Foi para…" ou "Feita em…"; clicar leva até ela |
| Pendente avulsa | Feita, Para hoje, Outro dia, Descartar ou arrastar para um dia |
| Repetição sem registro há vários dias | Um item; Todas feitas ou Descartar |
| Atraso dentro da semana atual | Fica no próprio dia, marcada "Atrasada" |
| Marcou como feita por engano | Abrir "N feitas" e clicar no círculo reabre |
| Sexta a domingo | A lista do topo inclui as atrasadas da própria semana e oferece "Próxima segunda" |
| Adiada várias vezes | "Adiada N×" no post-it e no relatório diário |
| Remarcar para hoje com horário vencido | A tela informa que o WhatsApp não vai avisar |
| Duas pessoas resolvem a mesma | A segunda recebe aviso; nada é refeito |
| Falha ao contar semanas | Aba sem número, nunca zero inventado |
| Painel aberto à meia-noite | "Hoje" e a semana acompanham |
| Filtro Minhas | Inclui Equipe; vale para abas, pendentes e rastro |

## WhatsApp

- Aviso com antecedência: sem mudança. Marcar como feita ou descartar cancela o que ainda não saiu; remarcar gera novos avisos para a nova data.
- Relatório diário "Diárias": repetição atrasada ocupa uma linha ("8 vezes desde 16/12"), atraso mostra quantas vezes foi adiado e tarefas da Equipe têm bloco próprio (antes saíam como "Sem responsável").
- Relatório semanal: inclui quantas foram levadas adiante.
- Nenhum envio novo foi criado.

## Limites

- O rastro começa na data da migration. Movimentos anteriores não são reconstruídos.
- Descartar apaga o post-it e o rastro; a exclusão continua na auditoria.
- Reversão: o front-end anterior funciona com a API nova. A tabela 0094 pode ficar sem uso.

## Processo da equipe

Definido com o operador em 28/12/2026, como primeira versão:

1. **Todo dia:** terminou, clica no círculo na hora. É isso que atualiza a tela e o relatório do WhatsApp.
2. **Sexta:** resolver a "Revisão da semana": feita, próxima segunda, outro dia ou descartar.
3. **Segunda:** o que ninguém resolveu volta em "Pendentes de semanas anteriores" e fica lá até alguém decidir.

Fora desta versão: limite de adiamentos e regra para dividir ou repassar tarefa.
