# Lembretes internos

Cada configuração é independente: nome, frequência (`daily` ou `weekly`), dias ISO
(segunda 1 a domingo 7), hora local, fuso IANA, seções e conversa de grupo. Pode
haver várias configurações, inclusive para o mesmo grupo. Nenhuma é criada ou
ativada pela migração. A ativação futura exige grupo da instância conectada e
autorização de administrador. A configuração armazena o ID da conversa, não o
nome mutável do grupo.

## Indicadores e regras

| Seção | Definição de v1 | Fonte |
| --- | --- | --- |
| `agenda` | Tarefas por `day` e `row_key` (`planejamento`/`execucao`); atraso = planejamento com `day` anterior à data local, sem duplicar nas tarefas de hoje. Execução é o registro de feito. No semanal, “levadas adiante” conta o que era da semana encerrada e seguiu para outra. | `daily_tasks`, `daily_task_carries` |
| `receivables` | Parcelas e mensalidades com vencimento na data, ainda não pagas/canceladas; distinguir hoje, vencidas e futuras. Para cobrança consolidada de cliente, contar o lote uma vez em vez de somar também as cobranças componentes. | `project_payments`, `subscription_payments`, `client_billing_batches` |
| `receipts` | Pagamentos confirmados/recebidos. Mostrar separadamente “pagamento ocorrido hoje” (data do pagamento) e “registrado hoje” (momento em que a Tenka recebeu ou gravou a confirmação), quando ambas as datas forem confiáveis. Separar projeto, mensalidade e loja. Não contar criação de cobrança como dinheiro recebido; estorno não entra como recebimento positivo. | pagamentos locais/Asaas e `store_charge_payments` |
| `costs` | Lançamento único pertence à data `incurred_on`; recorrência pertence à competência, respeitando início, `ends_on`, frequência e `cost_occurrence_exceptions`. “Custo cadastrado hoje” usa `created_at`; “custo mensal previsto” é projeção da competência, não débito efetivo. Guardar o valor apurado em cada resumo para comparar com o próximo dia, indicando alterações de cadastro ou competência sem chamá-las de gasto. | `costs`, `cost_occurrence_exceptions` |
| `store` | Pedido pago conta uma vez por `store_orders.id` quando passa a `paid`; ciclos recorrentes posteriores são pagamentos, não novas compras. | `store_orders`, `store_charges`, `store_charge_payments` |
| `weekly_growth` | Comparar semanas fechadas de segunda a domingo, no fuso configurado. Crescimento financeiro v1 = variação dos recebimentos confirmados e não estornados; custos, receita recorrente e projetos concluídos aparecem como linhas separadas, sem virar uma pontuação inventada. Exibir valor anterior, atual e variação; se base anterior for zero, mostrar “sem base de comparação”, nunca porcentagem infinita. | agregados das fontes acima |

Dinheiro em centavos inteiros. Indicadores devem trazer fonte e instante de
apuração. Zero significa consulta bem-sucedida sem ocorrência; indisponível deve
ser `null`, nunca zero. Uma falha financeira não pode virar um resumo que afirme
“R$ 0 recebido”. Dados pessoais e links de pagamento não entram no resumo.
As consultas da etapa 2 precisam escolher a coluna de data válida para cada
origem (manual, Asaas, Mercado Pago) e testar reemissão, lote consolidado,
estorno e conciliação tardia antes de produzir totais. Quando não houver data
confiável, o indicador fica indisponível em vez de receber uma data presumida.

## Implementação por etapas

Etapa 2 implementou `POST /internal-reminders/preview` (admin): recebe `date`
opcional, `timeZone` e `sectionKeys`, e devolve o snapshot da consulta junto do
texto. A prévia é somente leitura. O snapshot fica na resposta; o histórico
persistente é criado na entrega. “Registrado hoje” para pagamentos de
projeto/mensalidade ainda não é mostrado: as tabelas atuais não guardam de forma
uniforme a data da transição para pago. A loja usa a data de atualização do
pagamento aprovado, que pode refletir conciliação tardia.

Etapa 3 criou a lista e o formulário de múltiplos lembretes no Atendimento.
O administrador pode escolher grupo da conexão atual, dias, hora, fuso e seções;
salvar, editar, duplicar, pausar e solicitar prévia do diário. `GET/POST
/internal-reminders`, `PUT /internal-reminders/:id`, `POST
/internal-reminders/:id/duplicate` e `POST /internal-reminders/:id/pause` são
administrativos. O servidor confere o JID na lista atual antes de vincular um
novo grupo. Todos os registros novos, inclusive cópias, começam desativados.
Não existe endpoint de ativação nesta etapa.

Etapa 4 implementou a ativação administrativa, o worker diário e o histórico.
As rotas administrativas novas são `POST /internal-reminders/:id/activate` e
`GET /internal-reminders/history` (últimas 50 ocorrências).
Ativar exige WhatsApp conectado, grupo ainda presente na instância da Tenka e
uma configuração coerente com a frequência. Editar um lembrete ativo o pausa para
revisão. Todos os registros criados nas etapas anteriores continuam desativados;
o deploy não ativa nem envia nada sozinho.

O worker verifica cada lembrete no seu fuso a cada 30 segundos. A tabela
`internal_reminder_deliveries` reserva uma ocorrência agendada única por lembrete e data
local antes de chamar a Evolution, guarda snapshot e texto e registra `sent`,
`failed` ou `uncertain`. Outra réplica ou reinício não envia a mesma ocorrência
duas vezes. Uma falha após iniciar o envio é incerta e não recebe retry
automático, porque a Evolution pode ter aceitado a mensagem sem devolver
confirmação. O histórico expõe esse estado ao administrador. Uma ocorrência
com mais de 60 minutos de atraso é marcada como falha, sem disparar um resumo
da manhã fora de hora. Ativação depois do horário só começa no próximo dia
elegível; dias inteiros perdidos durante uma indisponibilidade não são repostos.

Etapa 5 acrescentou a prévia, a ativação e o envio da comparação semanal. O
resumo usa as duas últimas semanas completas no fuso do lembrete, sempre de
segunda a domingo. A linha principal soma recebimentos confirmados de projetos,
mensalidades, lotes consolidados e loja, sem somar os componentes de um lote
pago duas vezes e descontando estornos registrados nos pagamentos locais.
Mensalidades recebidas, custos cadastrados e projetos finalizados aparecem
separadamente. Se uma fonte falhar, sua linha fica indisponível; se a semana
anterior tiver valor zero, a mensagem mostra a variação absoluta e omite a
porcentagem. Projetos finalizados são contados por projeto distinto com evento
`projeto_finalizado` na semana. Custos cadastrados usam a data de criação do
cadastro, não a data do gasto. Pagamentos da loja usam a atualização do registro
aprovado, que pode mudar após conciliação; o resumo representa o estado apurado
no momento, sem reconstruir um histórico contábil imutável.

Cada lembrete salvo tem o botão **Enviar teste**. Ele envia imediatamente ao
grupo configurado, mesmo com o agendamento pausado, usando os dados reais da
data local atual ou das duas últimas semanas encerradas. O texto começa com
`🧪 TESTE — envio manual`. O teste é registrado no histórico como `test`, não
consome a ocorrência agendada e aceita no máximo um envio por lembrete a cada
60 segundos. O endpoint administrativo é `POST /internal-reminders/:id/test`.
Um resultado incerto não é reenviado automaticamente; confira o grupo antes de
acionar um novo teste.

O fluxo real exige a conexão WhatsApp da Tenka e um grupo selecionado; nenhum
teste automatizado envia mensagens para grupos.
