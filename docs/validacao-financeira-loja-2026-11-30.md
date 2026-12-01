# Validação técnica: Financeiro, Loja e lembretes

Data: 30/11/2026. Escopo: leitura do código atual e testes locais, sem cobrança,
mensagem a cliente, acesso a dados de produção ou validação visual de telas.
O arquivo `diagnostico-comercial-financeiro.md` já existente é um rascunho
anterior, de 17/11; este relatório reavalia os pontos materiais no código atual.

## Resultado direto

O fluxo que o operador quer é: cadastrar cliente, projeto e serviço uma vez;
gerar uma cobrança com descrição, valor, vencimento e método explícitos; entregar
um link Tenka para pagar; conciliar pelo provedor; atualizar financeiro e
lembretes sem novo lançamento manual. A Loja fica com o catálogo e as vendas
Mercado Pago. O Financeiro administra contratos, custos e cobranças, com Pix
via Asaas e cartão de crédito via Mercado Pago.
O código ainda não oferece esse percurso como uma única operação.

## Caminhos atuais confirmados no código

| Caminho | Origem do registro | Provedor e retorno | Destino atual |
| --- | --- | --- | --- |
| Produto avulso da Loja | `products` → `store_orders` → `store_charges` | Checkout Mercado Pago; webhook e conciliação atualizam `store_charge_payments` | Pedido/portal; não cria cobrança ou contrato Asaas |
| Assinatura da Loja | `products` → pedido → `store_charges(kind='subscription')` | `preapproval` Mercado Pago com cartão e pagamentos por ciclo | Pedido/portal; não cria `project_subscriptions` |
| Etapa ou parcela de projeto | Projeto/plano → `project_payments` | Checkout ou cobrança Asaas, com link após sincronização | Carteira/projeto; webhook Asaas atualiza pagamento |
| Mensalidade e serviços | `project_subscriptions`/`client_services` → `subscription_payments` → lote | Agendador e worker Asaas por competência | Carteira/projeto; webhook/conciliação atualizam pagamento |
| Lembretes | Leitura de pagamentos, lotes, loja, tarefas e custos | Envio pela instância WhatsApp Tenka | Resumo diário ou semanal; não cria nem altera cobrança |

Fontes: `backend/src/store/checkout.ts`, `store/payments.ts`, `store/portal.ts`,
`finance/monthlyScheduler.ts`, `modules/finance.ts`, `reminders/receipts.ts` e
`frontend/src/pages/panel/admin/AdminFinancePage.tsx`.

## Achados por prioridade

### P0 — Mudança para Pix pode interromper a mensalidade

`PUT /projects/:id/recurring-billing` aceita `PIX`, mas atualiza
`project_subscriptions.billing_type` para `CREDIT_CARD` sem considerar o método
selecionado (`backend/src/modules/finance.ts`, trecho da atualização de
`project_subscriptions`). O agendador, em
`backend/src/finance/monthlyScheduler.ts`, só escolhe uma assinatura quando o
método e o vencimento da assinatura coincidem com os ajustes centrais do
cliente. Após mudar a configuração central para Pix, essa assinatura pode
ficar fora da seleção sem erro explícito. A implementação precisa manter a
configuração coerente e emitir alerta quando houver divergência; exige teste
Postgres com a transição cartão → Pix antes de qualquer alteração em produção.

### P0 — Autorização de cartão Asaas atual não serve ao fluxo decidido

`backend/src/modules/cardAuthorizations.ts` devolve `sandboxOnly: true`, só
anuncia tokenização quando `asaasEnvironment === 'sandbox'` e responde 503 ao
POST de tokenização em produção. Portanto, o novo link Tenka de autorização
do cartão não pode ser apresentado como fluxo operacional de produção. Com a
decisão posterior do operador, cartão automático do Financeiro deve usar a
assinatura Mercado Pago; esta autorização Asaas não pode ser acionada nesse
novo caminho. Pagamentos já existentes precisam de migração explícita.

### P1 — Loja e Financeiro não compartilham contrato de recorrência

O pagamento da Loja cria cliente e acesso ao portal, mas `linkBuyerToPortal` não
cria vínculo financeiro com `project_subscriptions`/`client_services`. O painel
financeiro resume projetos, mensalidades e custos; a receita de assinaturas
Mercado Pago não participa dessa visão. Registrar manualmente a mesma
hospedagem no Financeiro pode criar segunda recorrência. A ponte futura deve
ter identidade de contratação e provedor responsável explícitos, com trava
contra duas cobranças vivas para o mesmo serviço e competência.

### P1 — “Receita do mês” na Carteira é previsão, não caixa recebido

`frontend/src/features/team/financeService.ts::summarize` atribui valor de
projeto ao mês de `due_date` e soma mensalidades ativas, sem consultar
pagamentos. Já `backend/src/reminders/receipts.ts` usa pagamentos confirmados.
São métricas diferentes. O Financeiro precisa rotular projeção/contratado e
recebido separadamente; o lembrete de crescimento não deve usar o valor
projetado da Carteira como recebimento.

### P1 — “Migração necessária” não diz qual ação executar

Em `frontend/src/features/projects/components/SubscriptionList.tsx`, a etiqueta
é exibida quando `linkIssue === 'assinatura-fixa-existente'`. A origem, em
`backend/src/modules/cardAuthorizations.ts::hasFixedSubscription`, é uma
assinatura fixa Asaas não cancelada **ou** Checkout Asaas de hospedagem ainda
aberto. `ProjectServicesSection.tsx` explica a causa com mais precisão.
Recomendação: trocar a etiqueta por “Assinatura ou Checkout Asaas já ativo” e
oferecer diagnóstico e próxima ação, sem cancelar nada automaticamente.

### P2 — Totais históricos da Loja podem mudar após atualização do pagamento

`recordPayment` atualiza `store_charge_payments.updated_at` quando o status
muda. `reminders/receipts.ts` usa esse campo para datar o pagamento aprovado.
O mesmo registro pode sair de uma semana ou mudar de status após estorno.
Isso representa o estado líquido conhecido agora, não uma série contábil
imutável. Para comparação auditável, guardar a data de aprovação e eventos de
estorno em campos próprios e testar conciliação tardia.

## Fluxo proposto antes de alterar a emissão

1. **Cadastro único:** cliente → projeto/contrato ou produto vendido. Serviço
   recorrente guarda descrição, valor, frequência, início, vencimento e provedor
   responsável. Descrição da cobrança é derivada desse registro, com complemento
   editável por competência, sem recadastrar o cliente todo mês.
2. **Cobrança rastreável:** competência ou parcela tem ID próprio, fonte,
   provedor, método, valor, vencimento, descrição exibida ao cliente e estado.
   Reemitir/corrigir mantém o mesmo vínculo e registra o motivo; não cria uma
   segunda cobrança viva.
3. **Link Tenka:** página pública associada a essa cobrança mostra o que está
   sendo pago, valor, vencimento e estado. O checkout hospedado no provedor
   recebe a cobrança já registrada. O retorno do navegador não marca como pago;
   webhook e conciliação confirmam o pagamento.
4. **Mensalidade:** para Pix, gerar cada competência pelo Asaas a partir do
   contrato. Para cartão automático, autorizar uma assinatura Mercado Pago e
   registrar localmente cada ciclo confirmado pelo provedor. Uma exceção Pix
   em um mês exige tratar a competência correspondente da assinatura do cartão
   antes de emitir Pix, para impedir cobrança dupla. A troca permanente de
   método só vale depois de confirmar o estado das cobranças já abertas.
5. **Visão única:** Financeiro mostra previsto, a receber, recebido e custos
   como números distintos, incluindo vendas da Loja com a origem Mercado Pago.
   O mesmo pagamento não pode ser somado uma vez pela Loja e outra pelo Asaas.
6. **Lembretes:** consultar o mesmo fato financeiro confirmado; manter
   pagamento, recebível, custo cadastrado e previsão como medidas distintas.

### Etapas de implementação e aceite

| Etapa | Entrega | Aceite técnico |
| --- | --- | --- |
| 0. Segurança e histórico | Inventariar pagamentos antigos sem alteração; corrigir divergência de método/vencimento e filtros que ocultam histórico; identificar conflito Loja × Financeiro | Pagamentos existentes aparecem sem duplicação; teste Postgres da mudança de método não omite competência |
| 1. Cadastro e descrição | Descrição própria da mensalidade; etapas usam a descrição do projeto com o nome da etapa, sem repetição de cadastro | Mensalidade antiga sem descrição tem ação clara; toda cobrança mostra um descritivo; reemissão auditada |
| 2. Jornada de cobrança | Link Tenka com descrição, valor e estado; Pix no Asaas, cartão avulso ou automático no Mercado Pago | Link mostra o item certo; webhook confirma; retorno do navegador sozinho não baixa; assinatura MP não aciona worker Asaas |
| 3. Loja e visão financeira | Exibir método/provedor e histórico paginado, consolidar MP, ligar contratação da Loja sem acionar Asaas por engano | Venda da Loja aparece uma vez; hospedagem vendida não gera outra assinatura; arquivados consultáveis |
| 4. Lembretes e operação | Unificar fatos usados pelos resumos e tratar troca de método; testes de estorno, atraso, lote e conciliação tardia | Diário e semanal usam valores confirmados; troca não gera cobrança dupla |

## Decisão do operador em 30/11/2026 e fluxo resultante

- No Financeiro, **Pix usa Asaas** e **cartão de crédito usa Mercado Pago**.
  “Débito” nesta conversa significa cobrança automática recorrente no cartão
  de crédito. Cartão de débito avulso e débito automático bancário/Pix
  Automático podem ser modalidades futuras, mas não são sinônimos dessa
  recorrência nem devem ser exibidos como operacionais sem integração e teste.
- **Cadastro único:** cliente + projeto/contrato + item cobrado (serviço ou
  parcela), com descrição, valor, periodicidade, vencimento e método. Produto
  da Loja mantém o catálogo; se vender serviço recorrente, o contrato financeiro
  aponta para a assinatura Mercado Pago já criada, sem abrir outra cobrança.
- **Link Tenka:** uma cobrança local nasce primeiro; a página explica item,
  competência, valor, vencimento e estado. Ao escolher Pix, cria/mostra a
  cobrança Asaas. Ao escolher cartão avulso, abre Checkout Mercado Pago. Para
  cartão recorrente, o cliente autoriza uma assinatura Mercado Pago e o MP
  realiza os ciclos seguintes. A escolha não deve criar duas cobranças ativas.
- **Confirmação:** webhook mais conciliação do provedor dono atualizam a mesma
  identidade de cobrança/ciclo. Retorno do navegador não prova pagamento.
  O Financeiro separa previsto, aberto, recebido e estornado, com origem
  Asaas/Mercado Pago. Os lembretes consomem esses mesmos fatos confirmados.
- **Troca de método:** distinguir exceção de um mês da troca permanente. Antes
  de oferecer Pix para um ciclo já incluído em assinatura MP, verificar se a
  cobrança do cartão foi criada, tentada ou paga; ajustar/pausar/cancelar a
  assinatura conforme a capacidade real do MP e registrar a transição. Só
  depois emitir Pix para a competência livre. Uma mudança permanente também
  precisa preservar o histórico e impedir dois provedores cobrando o mesmo mês.

O código atual ainda não tem este roteamento no Financeiro. Seu agendador e
worker tratam a recorrência como cobrança Asaas e usam autorização de cartão
Asaas; a integração de assinatura MP existe somente na Loja. Portanto esta
seção descreve a implementação planejada, não uma função disponível hoje.

## Fluxos completos para confirmação antes da implementação

### 1. Cadastro e descrição da cobrança

- No projeto, separar a descrição geral do projeto da **descrição da
  mensalidade**. Exemplo: título “Hospedagem do site” e descrição “Hospedagem,
  domínio e manutenção mensal do site da empresa”. A descrição aparece no
  Financeiro e no link Tenka, junto da competência (ex.: dezembro/2026).
- Valor, vencimento e frequência continuam no mesmo cadastro. A cobrança de
  etapa usa a descrição geral do projeto seguida do nome da etapa; uma
  descrição específica da etapa, quando cadastrada, tem prioridade. Em
  projetos antigos sem descrição geral, usa o título real do projeto com o
  nome da etapa. Serviços adicionais e produtos da Loja preservam seus
  próprios descritivos. Quando o cliente escolhe o método, esse texto fica
  fixo para a cobrança, mesmo que o projeto seja editado depois.
- É permitido salvar um cadastro antigo como rascunho incompleto. É proibido
  **ativar nova mensalidade** sem a descrição própria, não vazia e validada
  no backend. Para etapas, o descritivo é derivado dos dados reais do projeto
  e da etapa, sem obrigar a repetir o texto em cada parcela.
- Se a mensalidade existente não tiver descrição, ao clicar em **Ativar** no
  Financeiro o projeto abre diretamente no formulário de edição, na seção
  Mensalidade, com o campo destacado e foco nele. Enquanto estiver vazio,
  clicar em Ativar repetirá esse caminho. Depois de salvar, volta ao
  Financeiro e permite a emissão.
  O bloqueio vale também para o agendador/worker, com alerta operacional;
  cobranças já emitidas não são apagadas ou reescritas.

### 2. Escolha de pagamento no link Tenka

- O operador cadastra uma obrigação única com cliente, item, competência,
  valor, vencimento e descrição. A página Tenka exibe esses dados antes de
  oferecer as formas de pagamento, sem nomes de provedores para o cliente.
  Para mensalidade, a opção principal se chama
  **“Cartão de crédito com cobrança automática”**; a outra é **“Pix”**.
- Pix cria/abre cobrança Asaas daquela competência. Cartão de crédito avulso
  abre Checkout Mercado Pago; a modalidade automática abre autorização de
  assinatura Mercado Pago, que passa a ser responsável pelos ciclos futuros.
  Só uma modalidade pode ter cobrança ativa para a mesma obrigação/ciclo.
- Cartão de débito avulso, débito bancário e Pix Automático são modalidades
  distintas. Só devem aparecer como opções de pagamento quando suas integrações
  e condições reais estiverem habilitadas e testadas; cadastro de método não
  equivale a autorização para cobrança automática.

### 3. Registro financeiro, painel e lembretes

- Para cada competência, manter uma linha de obrigação e os eventos de
  pagamento vinculados, preservando ID do provedor, meio utilizado, valor,
  data efetiva, status, estornos e origem (Loja ou Financeiro). O painel
  mostra valor, data, status e método; o provedor fica registrado para
  conciliação, sem precisar ocupar a listagem. Históricos sem prova do método
  mostram “Não identificado”.
- O painel distingue **previsto**, **a receber**, **recebido**, **atrasado** e
  **estornado**, sem somar pedido e pagamento duas vezes. A página do cliente
  passa de pendente a pago somente após webhook ou conciliação confirmada;
  retorno do navegador não altera o status. Baixa manual exige origem,
  comprovante/referência e registro do operador, sem fingir confirmação do
  provedor. Os lembretes diário/semanal leem os mesmos fatos financeiros.
- O histórico deve ter filtro por competência, status, cliente e provedor,
  paginação e acesso a projetos arquivados. A visão resumida não deve ser a
  única forma de recuperar pagamentos antigos.

### 4. Transição de clientes existentes e histórico

- Fazer inventário somente de leitura antes de alterar emissão: contratos sem
  descrição, cobranças já abertas, assinaturas Asaas ativas, assinaturas MP da
  Loja, recebimentos antigos e competências com mais de um registro. Comparar
  banco, eventos de webhook e conciliação do provedor por identificador; não
  marcar como pago com base apenas em cadastro ou lembrança.
- Há causas possíveis de invisibilidade no código atual: `SubscriptionList`
  prioriza autorização de cartão antes de mostrar os pagamentos e ainda tenta
  configurar `CREDIT_CARD` automaticamente ao carregar; a consulta mensal
  exige o mês selecionado e exclui projetos arquivados; a tabela técnica
  mostra apenas as 30 primeiras mensalidades de uma resposta limitada a 300.
  Isto **não comprova** perda de dados. A causa real depende do inventário da
  base e da comparação com os provedores.
- Preservar `legacy_paid` e demais baixas históricas. Corrigir filtros e
  vínculos comprovadamente errados, com trilha de auditoria e sem duplicar
  pagamentos. Se algum método/provedor antigo não puder ser provado, exibir
  “Não identificado” e oferecer revisão manual documentada.
- Implantar primeiro o diagnóstico e a edição da descrição; depois habilitar
  a regra que bloqueia novas emissões. Para assinaturas externas já ativas,
  identificar a próxima cobrança do provedor e o procedimento de transição
  antes de bloquear/agendar qualquer ciclo. Um contrato existente não pode
  sumir silenciosamente da fila.

### 5. Troca de método

- **Troca permanente cartão → Pix:** localizar a assinatura Mercado Pago e
  o ciclo atual; confirmar se houve cobrança, tentativa ou pagamento; encerrar
  ou pausar a recorrência conforme o estado real; registrar o marco da troca;
  só então começar as próximas competências no Asaas. O histórico do cartão
  permanece como cartão.
- **Pix excepcional para um mês:** só emitir se aquele ciclo puder ser retirado
  com segurança da recorrência do cartão. Se o MP já iniciou a cobrança ou o
  estado é incerto, deixar o caso em revisão e impedir emissão concorrente.
- **Pix → cartão automático:** cobrar o Pix já emitido ou resolver seu
  cancelamento primeiro; coletar autorização do cartão no MP; definir a
  primeira competência do MP sem sobrepor o Pix. A autorização pendente não
  aparece como pagamento recebido.

### Critérios de aceite da implementação

1. Ao ativar uma mensalidade antiga sem descrição, o operador chega ao campo
   destacado no projeto, sem redigitar cliente, valor ou vencimento.
2. Nenhum caminho de emissão, inclusive automático, produz nova cobrança sem
   descritivo; o bloqueio é visível e não apaga cobranças anteriores.
3. Cada pagamento confirmado aparece uma vez no histórico com competência,
   valor, data, método e provedor quando conhecidos, inclusive em projeto
   arquivado; a ausência de evidência aparece como “Não identificado”.
4. Uma troca de método não cria cobrança Asaas e Mercado Pago para o mesmo
   ciclo. Lembretes e indicadores usam o mesmo registro confirmado.

## Início da implementação em 30/11/2026

- Corrigida no código a precedência visual: uma mensalidade já registrada
  aparece mesmo quando a autorização do cartão Asaas está ausente ou falha.
  Consultar a lista não cria mais link nem muda automaticamente o método para
  cartão Asaas. Alterar o vencimento preserva o método da assinatura; a
  configuração central deixou de forçar `CREDIT_CARD` em assinaturas Pix.
- Criada consulta paginada de mensalidades para o Financeiro, com filtros por
  mês, cliente e status, incluindo projetos arquivados. Ela lê os registros
  existentes e não cria pagamentos.
- A conexão CLI com o projeto Railway `tenka` permitiu conferir a base de
  produção em transações `READ ONLY`, sem consultar nomes de clientes nem
  alterar dados. Há 28 registros em `subscription_payments`: 15 `legacy_paid`,
  1 `received`, 1 `overdue`, 7 `pending` e 4 `cancelled`. Os 16 registros
  pagos/recebidos continuam presentes, com data; todos pertencem a projetos
  não arquivados e todos esses projetos estão hoje com a mensalidade inativa.
  Há zero autorizações em `card_authorizations`, condição que escondia o status
  dos pagamentos na listagem principal anterior. A tabela técnica mostrava
  apenas 30 linhas e não servia como histórico pesquisável.
- Duas competências de projetos contêm duas linhas cada; ambas são cobranças
  Asaas canceladas, não pagamentos pagos duplicados. A base possui 14
  `project_subscriptions`, todas com `service_name` vazio; uma está ativa.
  Por isso, a trava de nova emissão sem descrição exige primeiro disponibilizar
  a edição e tratar esse contrato ativo de modo explícito.
- A consulta de produção mostrou que a única assinatura ativa é externa,
  gerenciada pelo Asaas (`app_managed=false`), sem descrição. A Tenka não
  consegue impedir por si só a próxima cobrança dessa assinatura já ativa.
  Antes de migrá-la, é necessário conferir a próxima competência no provedor
  e resolver a transição sem cobranças duplicadas.
- O formulário do projeto agora pede a descrição da mensalidade na criação,
  armazena-a em `project_subscriptions.service_name` e abre diretamente nesse
  campo quando o operador tenta ativar uma mensalidade antiga sem descrição.
  A lista financeira sinaliza os cadastros pendentes.
- Os caminhos de criação, ativação, reativação, entrega do projeto e geração
  manual do Checkout exigem descrição. O agendador local coloca em erro uma
  mensalidade ativa sem descrição antes de materializar nova cobrança. Nenhum
  pagamento antigo foi recriado ou alterado.
- O link Tenka e o roteamento Pix/Asaas e cartão/Mercado Pago ainda não foram
  implementados. A descrição já fica registrada para esse fluxo futuro;
  não se deve afirmar que ela aparece hoje no Checkout do cliente.

## Evidência de validação nesta sessão

- Backend: 344 testes passaram; 6 testes Postgres ficaram pulados pela guarda
  que exige banco de teste isolado.
- Frontend: 348 testes passaram na execução paralela; dois testes do formulário
  de projeto falharam sob carga (um timeout e uma digitação parcial). O arquivo
  isolado foi reexecutado e seus 7 testes passaram. Nenhum código foi alterado.
- O teste Postgres documentado não rodou: `docker info` não encontrou o daemon
  Docker e `backend/finance-test.env` não existe. Nenhum teste usou dados de
  produção ou chamou provedores reais.
- Nenhuma tela foi validada visualmente, conforme o pedido do operador.
- No lote da descrição: compilação do backend e checagem de tipos do frontend
  passaram; 344 testes de backend passaram, 7 testes de integração Postgres
  ficaram pulados; 357 testes de frontend passaram. A execução inicial dos
  testes de interface detectou dois fixtures de projeto sem descrição que
  passaram a ser inválidos; os fixtures foram atualizados e a suíte completa
  foi reexecutada com sucesso.

## Referências de capacidade dos provedores

Asaas documenta Checkout hospedado com Pix e cartão de crédito:
<https://docs.asaas.com/docs/faq-do-asaas-checkout>. Para o modelo de
mensalidade, distinguir cobrança Pix por ciclo de autorização para Pix
Automático: <https://docs.asaas.com/docs/diferen%C3%A7a-entre-pix-autom%C3%A1tico-e-assinaturas-1>.
Mercado Pago documenta Checkout Pro com cartão de crédito/débito e Pix:
<https://www.mercadopago.com.br/developers/pt/docs/woocommerce/payments-configuration/checkout-pro>.
Essas capacidades não comprovam que todas estejam habilitadas nas contas Tenka.

## Etapa 2, primeira entrega: cobranças avulsas de projeto

- Para etapas de projeto pendentes, o Financeiro prepara um link
  Tenka estável. A página pública mostra item, descrição, valor, vencimento e
  estado. O cliente escolhe Pix (cobrança Asaas) ou cartão de crédito avulso
  (Checkout Mercado Pago); o nome do provedor não aparece como opção na página.
- O link escolhe um único método. A criação de cartão concorrente não repete a
  preferência; uma resposta incerta do Mercado Pago fica retida para revisão,
  pois uma preferência duplicada permitiria dois pagamentos. O retorno do
  navegador não dá baixa. Webhook assinado e conciliação usam o mesmo vínculo
  `project_payments`; avisos repetidos, valor menor, estorno integral/parcial e
  baixa anterior por outro meio têm tratamento específico.
- A emissão automática antiga de Checkout Asaas para novas etapas foi suspensa.
  Cobranças Asaas já existentes e parcelamentos mantêm os fluxos anteriores.
  O worker usa o mesmo descritivo derivado no link e na cobrança Pix.
- **Etapa 2, mensalidades:** após a entrega, a Tenka cria um link próprio com
  descritivo e primeiro vencimento. O cliente escolhe Pix ou cartão de crédito
  com cobrança automática. A primeira cobrança Pix é individual no Asaas e o
  agendador avança para a competência seguinte; cartão autoriza uma assinatura
  Mercado Pago e cada pagamento autorizado alimenta `subscription_payments`.
  O retorno do navegador não confirma pagamento. Webhook assinado e conciliação
  consultam o provedor. A escolha é travada para impedir emissões concorrentes.
- Novos projetos entregues não criam Checkout Asaas de hospedagem. Contratos e
  Checkouts Asaas já emitidos continuam no fluxo anterior. Links novos recusam
  assinatura Asaas, fatura, lote ou Checkout em aberto na mesma competência.
  Edição de cliente, descrição ou vencimento do contrato vinculado ao link fica
  bloqueada para preservar a cobrança que o cliente recebeu.
- Cancelar cartão no painel cancela a assinatura no provedor antes de encerrar
  a recorrência local. Arquivar um projeto com assinatura MP ativa exige esse
  cancelamento. Pagamento duplicado ou de valor divergente é retido em
  `finance_subscription_payment_conflicts` para revisão, sem somar duas receitas.
- Testes de código e migração PGlite cobrem link estável, descrição obrigatória,
  Pix único, autorização MP, competência, estorno e bloqueio de duplicata. A
  validação visual foi dispensada pelo operador; não houve cobrança real nem
  teste de ponta a ponta em conta dos provedores. A transição dos contratos
  ativos de um método para outro continua na etapa 4.

## Etapa 3: Loja e visão financeira

- A Administração agora consulta fatos financeiros de projeto, mensalidade e
  Loja em uma listagem paginada, filtrável por mês, cliente, origem e status.
  Projetos arquivados permanecem na consulta. Cada pagamento da Loja usa seu
  próprio ID; se o mesmo ID Mercado Pago também estiver vinculado a uma
  obrigação financeira, a listagem não o conta duas vezes.
- Os totais mensais separam valor previsto pelo vencimento, valor a receber,
  recebimentos confirmados pela data do pagamento e custos do período.
  A parcela da Loja aparece dentro de "Recebido" e também como detalhamento,
  sem ser somada de novo. Estornos parciais registrados no Financeiro reduzem
  o valor líquido recebido. Filtros de cliente/origem/status alteram o histórico;
  os totais são gerais do mês selecionado. Compras da Loja sem vencimento entram
  no recebido após confirmação, não no previsto contratual.
- Novas confirmações do Mercado Pago guardam tipo de pagamento e data de
  aprovação observados. Registros antigos sem método comprovado aparecem como
  "Não identificado". A data de registro da última atualização é usada no
  histórico de vendas antigas quando a data de aprovação não foi preservada.
- Assinaturas pagas na Loja podem ser associadas, por um administrador, a um
  projeto do mesmo cliente. A associação exige ausência de mensalidade
  financeira ativa, assinatura Asaas existente ou link Tenka de mensalidade.
  Quando existe uma associação ativa, ativação/reativação da mensalidade pelo
  Financeiro e criação de novo link da mensalidade são bloqueadas. A Loja
  continua cobrando pelo Mercado Pago; a associação não cria cobrança Asaas.
  Quando uma venda recorrente do mesmo cliente ainda não foi associada a um
  projeto, a Tenka também segura uma nova ativação financeira até que o
  administrador faça a associação correta. Se o pedido ainda não recebeu
  `client_id` porque o conjunto não foi pago por inteiro, a busca usa o e-mail
  único do cliente já cadastrado. Pedido sem cliente identificável continua
  aguardando o vínculo do portal.
- Testes PGlite cobrem os três tipos de receita, histórico arquivado, método
  desconhecido e proteção da associação Loja/projeto. Testes da Loja cobrem a
  idempotência da data e método observados. Não houve validação visual nem
  transação real nos provedores. Estornos lançados depois da aprovação alteram
  o estado líquido conhecido; trilha contábil de eventos e lembretes ficam na
  etapa 4.

## Etapa 4: lembretes e troca de método

- O Financeiro ganhou abas: **Visão de pagamentos** (área de trabalho, aberta
  por padrão) e **Histórico financeiro** (consulta consolidada paginada). O
  histórico deixou de ficar acima da visão principal.
- Recebido do Histórico, resumo diário e resumo semanal usam a mesma regra
  (`backend/src/finance/receipts.ts`): data efetiva do pagamento, cobrança
  consolidada paga contada uma vez (sem repetir os itens), estornos parciais
  descontados, Loja pela data de aprovação e pagamento Mercado Pago já
  vinculado a projeto/mensalidade sem soma dupla. Mensalidade `confirmed`
  conta como recebida em todos os pontos; "a receber" não a repete.
- Estorno parcial do Mercado Pago na Loja fica registrado em
  `store_charge_payments.refunded_amount_cents` (migração 0058) e o pagamento
  continua aprovado pelo valor líquido.
- Troca de método da mensalidade (gestão da mensalidade no projeto):
  - Cartão → Pix: suspende emissões, cancela a assinatura MP, confirma o
    cancelamento no provedor e concilia os ciclos. Ciclo em aberto, incerto
    ou na competência nova deixa a troca **em revisão** e nada é emitido.
  - Pix → cartão: exige que os Pix emitidos estejam pagos/estornados no
    Asaas antes de gerar o link de autorização.
  - Só depois é criado um novo link Tenka restrito ao método escolhido, a
    partir da competência informada. O link antigo é revogado; avisos
    tardios da assinatura antiga não reativam a mensalidade. Toda troca fica
    em `finance_subscription_method_changes` com motivo e operador.
- Pix excepcional para um único mês do cartão não é automático: exige revisão.
- Validação: compilação backend/frontend, 377 testes de backend e testes de
  frontend das áreas financeiras passaram. Sem validação visual, sem
  transação real nos provedores e sem teste Postgres via Docker.

## Fila do Asaas: um destino para cada acontecimento

Leitura da produção em 30/11/2026 (transação somente leitura): 44 avisos
parados e 6 operações esgotadas. Nenhum era falha de cobrança da Tenka.

| Acontecimento | Tratamento |
| --- | --- |
| Pix recebido direto na chave (30 avisos, 15 pagamentos) | Vira registro "Pix direto" e entra no Recebido do Histórico. O pagador vem do Asaas; se o CPF/CNPJ ou o cliente do Asaas bate com um cadastro, o cliente já aparece identificado. Ações: confirmar cliente, atribuir a projeto, criar cliente com os dados do pagador, arquivar. |
| Assinatura criada fora da Tenka (10 avisos, 2 assinaturas) | Um item por assinatura ("Mensalidade sem cliente atribuído" quando não há cadastro). Ações: vincular, cancelar no Asaas (encerra a assinatura e remove as cobranças em aberto), arquivar. A decisão vale para os meses seguintes. |
| Cobrança criada à mão no Asaas (4 avisos, 2 cobranças) | Registro com o status atualizado pelos avisos seguintes. Ações: vincular, cancelar no Asaas se estiver em aberto, arquivar. |
| Aviso sem efeito ou de evento que a Tenka não usa | Arquivado automaticamente. Cobrança removida no Asaas sai sozinha das pendências. |
| Operação esgotada cujo pagamento já foi cancelado/pago, ou projeto arquivado | Encerrada automaticamente com o motivo registrado. |
| Checkout Asaas de etapa que falhou (caminho desligado na etapa 2) | Encerrado; a etapa volta a poder receber o link Tenka. |
| Atualização de assinatura com vencimento já passado | O próximo vencimento avança mês a mês até a primeira data válida antes de ir ao Asaas. |

- As pendências ficam na aba **Pendências** do Financeiro, com link
  "Abrir no Asaas" em cada item. Cancelar exige motivo e só é registrado
  depois que o Asaas aceita. Resultado incerto do provedor continua indo
  para o aviso do topo; ele não é decidido automaticamente.
- Referência no formato da Tenka sem alvo continua tentando (pode ser
  corrida com a emissão). Assinatura do Asaas só vira externa quando não há
  ativação em andamento.
- Link de pagamento: quando falta e-mail ou CPF/CNPJ no cadastro, a página (revisado: ver abaixo)
  pede o dado e grava no cliente. Só preenche campo vazio; nunca sobrescreve.
- A migração 0059 devolve os 44 avisos à fila uma vez para serem
  registrados pelo novo fluxo.
- Pendente de decisão do operador após o deploy: cancelar a assinatura de
  R$ 79 e as cobranças de R$ 1.000 e R$ 200 pela aba Pendências (o operador
  autorizou). A assinatura antiga ativa do Asaas, em erro por vencimento
  passado, precisa de nova sincronização manual na gestão da mensalidade.
- Revisão de segurança: o e-mail do cadastro liga comprador da Loja ao
  portal do cliente (`store/portal.ts`). Por isso o e-mail informado no link
  público vale só para aquela cobrança (`contact_email` do link, migração
  0060) e vira sugestão na aba Pendências; só entra no cadastro quando a
  equipe salva. O CPF/CNPJ continua preenchendo apenas campo vazio, depois
  das checagens de disponibilidade do link.

## Conciliação de Pix recebido direto

Cruzamento em produção (30/11/2026, somente leitura): parte dos Pix diretos
já tinha baixa manual de mesmo valor na mesma data, e um Pix pagava uma
etapa e uma mensalidade juntas. Contar o Pix e a baixa duplicava o Recebido.

- **Conciliar** (aba Pendências) mostra o cliente: projetos, etapas e
  mensalidades em aberto e baixas manuais dos últimos 60 dias ainda sem
  comprovante. O valor do Pix é dividido em linhas (migração 0062,
  `external_payment_allocations`):
  - *já registrado*: o Pix vira comprovante de uma baixa existente;
  - *quitar*: dá baixa local em etapa ou mensalidade em aberto, na data do Pix;
  - *mensalidade não registrada*: cria a competência paga;
  - *avulso*: receita do próprio Pix, sempre ligada a um projeto.
  A soma precisa fechar com o valor; cada registro só pode ser comprovado
  por um pagamento. Cobrança já emitida no Asaas/Mercado Pago (ou link com
  método escolhido) não é quitada aqui: recebe baixa pelo fluxo próprio e
  depois entra como *já registrado*, para o provedor não seguir cobrando.
- Recebido: Pix ainda não conciliado aparece como "a conciliar", fora do
  total (Histórico e lembretes). Depois de conciliado, só a parte avulsa
  conta pelo Pix; o resto conta pelo registro que ele comprovou.
- Poucos cliques: a conciliação abre com a combinação que fecha o valor já
  marcada ou, sem sugestão e com um único projeto, com o valor inteiro como
  avulso dele. Escolher o cliente ou criar cliente → criar projeto (já
  preenchido com cliente, nome, valor e descrição) leva direto à conciliação.
  A pendência só sai da lista quando o Pix é conciliado com projeto (ou
  arquivado como informação).
- A migração 0062 devolve para "a conciliar" os Pix que tinham sido apenas
  confirmados antes desta versão (o cliente escolhido é mantido).

## Conciliação: casos mistos e organização do código

- Um Pix pode quitar etapa em aberto, etapa **cancelada no Asaas** (paga por
  fora), competência de mensalidade (com reajuste do valor daqui pra frente,
  exceto mensalidade cobrada automaticamente no provedor), **serviço
  recorrente novo** (ex.: domínio anual, com o próximo vencimento já
  agendado) e avulso. O valor do Asaas é fixo; as linhas é que fecham com ele.
- Projeto criado a partir do Pix nasce com Entrada paga e Restante em aberto.
  O cliente escolhido no formulário passa a ser o do Pix (o CPF pode ser da
  pessoa e o projeto, da empresa). Projeto com valor e sem etapas ganha, na
  conciliação, o botão "Entrada paga + restante em aberto".

Organização:

| Camada | Onde | Responsabilidade |
| --- | --- | --- |
| Ingestão | `backend/src/finance/externalPayments/ingest.ts` | aviso do Asaas → registro externo, identificação do cliente |
| Contexto | `.../externalPayments/context.ts` | leitura do que o cliente tem |
| Regras por linha | `.../externalPayments/lineHandlers.ts` | um tratador por tipo (etapa, mensalidade, competência nova, serviço novo, avulso) |
| Orquestração | `.../externalPayments/reconcile.ts`, `startProject.ts` | transação, soma fechada, alocações, encerramento |
| Rotas | `backend/src/modules/financeExternalPayments.ts`, `clientContactSuggestions.ts` | validação e delegação |
| Tela | `frontend/src/features/finance/reconcile/` | `model.ts` (regras puras), `useReconcile.ts` (estado), componentes |

## Pagamento parcial de etapa e ajuste do valor do projeto

- Conciliação: ao quitar uma etapa, o operador informa quanto foi pago. Se
  for menos, a etapa fica com o valor pago e nasce "Saldo de <etapa>" em
  aberto, sem vencimento. O que já foi pago não muda.
- "Alterar valor do projeto" (plano de pagamentos): etapas pagas e cobranças
  emitidas no provedor ficam como estão; a diferença sai ou entra nas etapas
  em aberto locais, da última para a primeira (zeradas são removidas; aumento
  sem etapa aberta vira "Saldo"). Recusa valor abaixo do pago ou que exigiria
  mexer em cobrança emitida. Descarta rascunho salvo do plano.
  Código: `backend/src/finance/planAdjustments/` (conta pura em `adjustValue.ts`).
- Etapa cancelada no Asaas com outro Pix de mesmo valor nas Pendências mostra
  esse Pix e fica fora da sugestão automática, para cada pagamento comprovar
  a etapa certa.
- O editor do plano não conta etapa cancelada: entrada paga por fora só entra
  no "restante a combinar" depois de conciliada.

## Diferença da etapa paga em parte, desfazer conciliação e composição do mês

- Etapa paga em parte: o operador escolhe o que houve com a diferença —
  fica em aberto ("Saldo de <etapa>"), já foi paga antes (saldo pago na data
  informada) ou não será cobrada (a etapa e o valor do projeto diminuem).
  O saldo de um saldo mantém o nome "Saldo de <etapa>".
- Desfazer conciliação (Histórico financeiro, linha do Pix conciliado): as
  etapas voltam ao status anterior (aberta ou cancelada), o saldo criado volta
  para a etapa, mensalidade/serviço criados são removidos, reajuste de
  mensalidade volta ao valor anterior e o Pix volta a "a conciliar". Cada
  linha nova guarda o "antes" (`external_payment_allocations.undo`, migração
  0065); conciliações anteriores são reconstruídas por regra (saldo criado no
  mesmo instante, etapa paga localmente após cancelamento). Recusa se algo
  mudou depois; saldo conciliado por outro Pix pede desfazer esse primeiro.
- Lista de Mensalidades: a composição do mês usa o que foi lançado (inclusive
  mensalidade inativa com pagamento registrado) e nomeia cada cobrança
  (mensalidade ou serviço). Serviço anual só aparece na competência em que
  vence.

## Mensalidades item a item (etapa 1 do link de cobrança)

- Projeto com vários itens recorrentes mostra "N de M ativos"; ao abrir a seta,
  cada item (mensalidade, serviços) tem a situação no mês (pago, a receber,
  pausado, "não vence neste mês · próximo em <mês>") e o próprio Ativar/Pausar.
  Itens que não vencem no mês aparecem em cinza e não somam.
- Ativar pela lista é **só acompanhamento** (`tracking_only`, migração 0066):
  o item aparece a receber todo mês, mas o agendador não gera cobrança no
  provedor. Mensalidade já cobrada pelo provedor (assinatura Asaas, link com
  método escolhido, Loja) abre a gestão própria. Serviços criados pela
  conciliação de Pix (ex.: domínio anual) também são só acompanhamento; antes
  disso o agendador os cobraria sozinho no vencimento.
- Serviço pausado não entra em nenhuma previsão (`serviceCountsInCompetence`).

## Link de cobrança do cliente — fase 1

Decisões do operador (01/12/2026): o link fica aberto até ser revogado; Pix
de cada parcela gerado 7 dias antes do vencimento (fase 2); juros do cartão
parcelado por conta do cliente; parcelamento só de etapas de um mesmo projeto;
no Pix parcelado o cliente escolhe a quantidade de parcelas e o dia (5, 10,
15 ou 20).

Fase 1 (no ar):
- Aba **Links de cobrança**: "Novo link" → cliente → só as cobranças dele que
  podem entrar (etapas e mensalidades em aberto sem cobrança no provedor, fora
  de outro link aberto, e mensalidades/serviços "só acompanhamento" do mês
  atual e do próximo, lançados em aberto ao gerar o link) → gerar e copiar.
- Página do cliente `/pagar/<token>`: itens e total; **Pix** gera uma cobrança
  consolidada no Asaas com o total (`client_billing_batches`, PIX, vencimento
  em 3 dias) e mostra o copia-e-cola/QR; **cartão** abre o checkout do Mercado
  Pago com os itens, até 12x com juros do cliente. A escolha fica travada.
- Confirmação: Pix pelo aviso da cobrança consolidada (já existente); cartão
  pelo aviso do Mercado Pago (`finance-client-link:<id>`), quitando todos os
  itens na data da aprovação; conciliação periódica busca aviso perdido.
  Valor abaixo do total ou segundo pagamento vira "revisão" na linha do tempo.
- Linha do tempo por link: criado, aberto (no máximo a cada 10 min), escolha,
  Pix gerado, pago (com parcelas do cartão), revogado.
- Revogar libera os itens; com Pix já gerado no Asaas fica bloqueado.
- Código: `backend/src/finance/clientLinks/`, rotas em
  `backend/src/modules/financeClientLinks.ts`, tela em
  `frontend/src/features/finance/clientLinks/` e `pages/ClientLinkPaymentPage.tsx`.

## Link de cobrança do cliente — fase 2 (Pix parcelado)

- Ao gerar o link, a equipe define o máximo de parcelas no Pix (padrão 6x;
  "sem parcelamento" desliga). Só vale quando todos os itens são etapas do
  mesmo projeto.
- O cliente escolhe a quantidade de parcelas e o dia (5, 10, 15 ou 20) e vê o
  calendário antes de confirmar. A 1ª parcela vence no próximo dia escolhido
  com pelo menos 3 dias de prazo; as seguintes, no mesmo dia dos meses
  seguintes. O centavo que sobra da divisão vai na 1ª.
- Ao confirmar, as etapas do link ficam canceladas como "substituídas pelo
  parcelamento" (`REPLACED_BY_INSTALLMENTS`) e o projeto ganha "Parcela i/N"
  com os vencimentos escolhidos. Nada pago é alterado.
- O Pix de cada parcela é gerado no Asaas 7 dias antes do vencimento, pelo
  mesmo fluxo de cobrança de etapa (QR na própria etapa), a cada ciclo do
  worker. A página do cliente vira "Seus pagamentos" com as parcelas, o Pix
  de cada uma quando pronto e a data em que o próximo fica disponível.
- Linha do tempo: escolha (parcelas, dia, 1º vencimento), Pix de cada parcela
  gerado, cada parcela paga e o link pago ao fim.
- Revogar fica bloqueado enquanto houver Pix de parcela gerado e em aberto;
  revogado antes disso, as parcelas continuam no projeto (o acordo vale).
- Código: `backend/src/finance/clientLinks/installments.ts` (calendário puro
  testado), migração 0068.

## Link de cobrança do cliente — fase 3 (próximos meses)

- Depois que o link é pago, a página do cliente mostra "Próximos meses":
  - **Mensalidade** "só acompanhamento": botão que abre o link da mensalidade
    já existente (`/mensalidade/<token>`), onde o cliente escolhe **Pix todo
    mês** (Asaas, pelo agendador) ou **cartão com cobrança automática**
    (assinatura no Mercado Pago). O link começa na competência seguinte à
    última lançada. Ao escolher, a mensalidade deixa de ser só acompanhamento.
    Se houver assinatura antiga direto no Asaas, pede revisão da equipe.
  - **Serviço recorrente** (ex.: domínio anual): "Receber o Pix a cada
    vencimento" liga a cobrança do Asaas no vencimento (sai de só
    acompanhamento, cobrança Pix). Cartão automático para serviço não existe
    na Tenka e ficou fora.
- A criação do link de mensalidade virou função compartilhada
  (`backend/src/finance/monthlyLinks.ts`), usada pelo projeto e pelo link do
  cliente. Linha do tempo registra as escolhas.

## Link do mês (envio manual) e "Ativar" direto

- **Entregue** = projeto com `finalized_at` **ou** na coluna Finalizado. Antes,
  6 projetos em Finalizado sem `finalized_at` travavam o link da mensalidade.
  Nenhum dado foi reescrito; só a regra mudou.
- **Ativar** em Mensalidades ativa direto como "só acompanhamento"; **Gerenciar**
  abre as opções antigas (Pix pelo agendador, cartão, cobrança no Asaas).
- **Link do mês**: 7 dias antes do vencimento o worker (a cada 10 min) junta num
  link só a mensalidade e os serviços "só acompanhamento" do cliente
  (`backend/src/finance/clientLinks/monthly.ts`). Ativar com vencimento em até
  7 dias já gera na hora. Cada cobrança entra em no máximo um link automático
  (`finance_auto_link_keys`, migração 0069); se a equipe revogar, o sistema não
  gera outro sozinho.
- **Envio ao cliente é manual** (sem disparo pelo Evolution). Em Mensalidades,
  ao lado do item: **Link do mês** (copia) + situação (não enviado / enviado /
  aberto pelo cliente) + **Marcar enviado**. A aba Links de cobrança separa
  **Para enviar**, **Cobrar de novo** (enviado e vencido), **Aguardando
  pagamento** e **Encerrados**.
- **Lembrete interno diário**: nova seção "Links de cobrança para enviar" (só
  contagens e o link `?aba=links`, sem nomes). Lembretes já existentes precisam
  ligar a seção na configuração.
- Testes: `financeClientLinks.test.ts` (link do mês uma vez só e marcar
  enviado), `billingLinks.test.ts` (seção do lembrete), `recurringItems.test.ts`
  (ativar gera o link e o agendador não lança nada).
- **Ajuste (sem Gerenciar):** em Mensalidades fica só **Ativa/Inativa**. Ativar
  já gera o link do próximo vencimento (mesmo a mais de 7 dias) e, ao lado,
  aparecem os ícones **copiar** e **abrir** + **Marcar enviado**. Sem link
  aberto, o ícone de corrente gera na hora e já copia. O modal de gestão só abre
  quando a mensalidade é cobrada pelo provedor (assinatura Asaas, cartão). Links
  abertos por projeto: `GET /projects/monthly-links`; gerar na hora:
  `POST /projects/:id/monthly-link` (devolve o aberto, se houver).

## Atendimento → Cobranças (régua manual)

- Nova aba **Atendimento → Cobranças** (admin): uma linha por cliente com tudo
  que vence em até 7 dias ou já venceu (etapas de projeto, mensalidades,
  serviços e cobranças consolidadas). Cartão com cobrança automática só entra
  depois de vencer. Ordem: Atrasados, Vence hoje, Vence amanhã, Próximos 7 dias.
- **Régua** (`backend/src/collections/messages.ts`): 7 dias antes, véspera,
  dia, 1 dia de atraso e, a partir de 7 dias, uma por semana. Texto fixo por
  etapa; a equipe ajusta no WhatsApp se quiser. Botões: Copiar mensagem, Abrir
  no WhatsApp (wa.me com o texto), Marcar enviado (some até a próxima etapa,
  `collection_contacts`, migração 0070) e Gerar link quando algum item não tem.
- **Asaas**: lembretes ao cliente desligados, só o recibo (`PAYMENT_RECEIVED`)
  fica. O worker configura cada cliente do Asaas uma vez, inclusive os que já
  existiam (`asaas_customer_notifications`).
- **Relatório das 8h** (só números): seção "Cobranças de clientes" com
  quantos avisar por etapa e o link `?aba=cobrancas`; "A receber" separado em
  projetos e mensalidades/serviços; nova "Recorrência atual" (mensalidades +
  serviços convertidos para valor mensal e quantidade de clientes).
- **Mensalidades** fica só com Ativa/Inativa. **Links de cobrança** (Financeiro)
  sem "Marcar enviado": Abertos e Pagos/revogados, linha do tempo em destaque, e
  "Novo link de cobrança" abre em modal escolhendo o cliente.
- **Usabilidade de Cobranças:** "Abrir no WhatsApp" é a ação principal; copiar,
  gerar link e ver mensagem viraram ícones. A mensagem abre numa prévia em modal
  com as mesmas ações. O clique registra `opened_at` (migração 0071); quando o
  Evolution recebe a mensagem que saiu para o telefone do cliente depois do
  clique (últimos 8 dígitos), o envio é confirmado sozinho (`sent_via =
  whatsapp`). Sem essa confirmação, a linha pergunta **Enviei / Não enviei**.
- Itens e mensagem agrupados por **mês de referência e vencimento**
  ("Setembro/2026 — venceu em 10/09"), para cliente e equipe entenderem atrasos
  longos.
- Frontend em `features/collections/` (service, Row, Actions, MessagePreview,
  View). Modal padrão ganhou `size="fluid"` (largura pelo conteúdo, sem rolagem
  lateral), usado no novo link de cobrança e na prévia da mensagem.

## Relatórios internos: diário e semanal completos

- Cada seção mora em `backend/src/reminders/sections/` (operations: cobranças,
  projetos, diárias, acompanhamento; finance: a receber, recorrência,
  recebimentos, custos, vitrine; commercial: vendas, leads) e declara se entra
  no diário, no semanal ou nos dois (`contracts.ts` → `sectionCadences`).
  `report.ts` monta diário e semanal para worker, teste e prévia.
- Diário (só números de cliente; nomes só da equipe): cobranças por faixa de
  atraso em clientes (30+, 8–30, até 7, hoje, próximos 7, para avisar hoje),
  projetos (andamento, começando, finalizados ontem/no mês, prazo vencido),
  diárias (feitas ontem, para hoje, atrasadas, por pessoa), leads (clientes
  novos e formulários de ontem, clientes ativos), recorrência própria.
- Semanal (segunda 08:00, semana encerrada): crescimento semanal + cobranças
  (avisos, confirmados pelo WhatsApp, 30+ dias), projetos, diárias por pessoa,
  vendas (ligações, primeiros contatos, projetos vendidos e valor, vitrine),
  leads e recorrência.
- Migração 0072: o resumo da manhã ganhou as seções novas e foi criado o
  "Resumo semanal" no mesmo grupo (ligado se o diário estiver ligado).
- **Diário curto (01/12, pedido por áudio):** o resumo da manhã cabe em ~6
  linhas — cobranças para fazer hoje (e quantos em atraso), link da lista,
  tarefas para hoje/atrasadas por pessoa e o vencido. Cada seção tem versão
  `compact` (uma ou duas linhas); seções sem ela viram uma linha só. Migração
  0073 deixa o resumo da manhã com `billing_links`, `agenda` e `receivables`;
  projetos, leads, recorrência e vendas ficam no semanal.
- **Relatórios curtos v2 (01/12):** diário e semanal no mesmo formato — uma
  linha por seção, valores redondos e sem link. Diário: cobrança urgente,
  projetos, tarefas (total e por pessoa), a receber e recorrência. Semanal:
  recebido x semana anterior, cobrança, projetos, diárias por pessoa,
  recorrência e vendas. Leads/formulários/clientes ativos saíram (migração
  0074). O formato longo (render por seção e texto antigo do semanal) foi
  removido; cada seção só tem `compact`.
