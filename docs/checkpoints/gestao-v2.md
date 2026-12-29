# Gestão da Tenka · piloto operacional

## Escopo

Base afc7959. A primeira entrega cobre a entrada por perfil, o caminho do atendimento à diária e a conferência de valores até o histórico. O portal conserva sua entrada própria. A experiência V2 estende a identidade de Hoje a Comercial, Projetos, Diárias, Atendimento, Equipe, Financeiro, Clientes, Entregas e às principais telas do portal. Configurações, gestão da loja, algumas telas secundárias e diálogos legados conservam o tema anterior.

## Como ativar e voltar

- Iniciar o backend com o banco local migrado e a variável TENKA_LOCAL_ONLY=true para limitar o acesso à máquina. Usar a URL dessa API no VITE_API_URL do frontend.
- Definir VITE_GESTAO_V2=true no ambiente do frontend e reiniciar o Vite. A entrada normal é /painel. O ambiente de demonstração usa perfis sintéticos e configuração externa ao repositório.
- Desligar a flag e reiniciar o frontend restaura a navegação anterior. O caminho antigo de Diárias continua aceito. Os ajustes nos cálculos e nas consultas independem da flag. Para reverter esses ajustes, restaurar a versão anterior dos dois serviços. A partir da segunda entrega, a API exige a migração 0096 antes de iniciar. A flag só controla a interface. Para voltar à API anterior, manter as colunas e a tabela novas sem apagar dados. Não editar entregas ou vendas convertidas com a API antiga.

## Contratos e testes de aceite

- Gestão e equipe entram em /painel/hoje. A equipe vê os totais das próprias diárias e pode alternar para a equipe. O portal usa /painel/visao-geral. As rotas continuam protegidas na API.
- Hoje usa o quadro de projetos, o intervalo de diárias com atrasos e o histórico financeiro. A produção exclui projetos com data de conclusão ou estado finalizado. A previsão de mensalidades considera o primeiro vencimento quando disponível. A variação anterior ainda depende do estado atual da assinatura.
- O filtro receivable agrupa pending e overdue pelo vencimento do mês. O alerta de prazo não faz baixa nem altera o estado do provedor. O valor recebido usa a data de pagamento e o valor líquido do histórico. Os filtros da tabela preservam os totais gerais.
- Abrir Atendimento, selecionar uma conversa, criar uma diária e confirmar o vínculo sugerido. A descrição da conversa não é copiada. Ao salvar, a conversa permanece aberta. Em Hoje, conferir a tarefa, remarcar ou concluir e comparar com Diárias. Sem provedor configurado, o histórico fica disponível para consulta e a caixa de envio fica oculta.
- Verificar o portal com uma competência recebida e outra pendente, e testar a negativa de acesso a /admin/finance/ledger por cliente e equipe. O portal ignora serviços extras, estornos e projetos arquivados ao listar mensalidades confirmadas.

## Validação e continuidade

- Backend com npm run build e Vitest em src/modules/financeLedger e src/modules/dailySettle. Frontend com npm run build e Vitest em src. Teste adicional local com React, DOM simulado e API real em banco de demonstração para os três perfis e a criação e conclusão de diária.
- Conferir visualmente desktop e celular, foco dos diálogos, teclado e rolagem. Não houve acesso ao navegador nesta sessão. Nenhum envio externo ou cobrança real faz parte do piloto.
- O fluxo de aquisição começa nos 200 contatos recentes do site e do WhatsApp. A instrumentação de uso, IA e campanhas continuam em planejamento.

## Segunda entrega · comercial e revisão

- As rotas /painel/comercial e /painel/entregas usam RequireAdmin. A API usa adminOnly. A equipe usa o painel operacional e a lista por prazo em Projetos. O cliente usa /painel/revisoes com RequireClient e clientOnly. A API não inclui autoria interna, valores ou nomes de outros clientes no retorno das revisões.
- Para iniciar um projeto, selecionar uma proposta ou venda, escolher a conta ou cadastrar cliente, definir valor, entrega, responsável e primeira diária e registrar a confirmação do aceite. A conversão bloqueia a oportunidade, cria o projeto e a diária com as funções do banco e vincula os registros em uma transação. Uma repetição retorna o vínculo existente. Não há emissão de cobrança, criação de usuário ou envio automático.
- Cada publicação guarda uma versão com descrição e link HTTPS opcional, cliente e autor. A revisão seguinte depende da resposta anterior daquele cliente. A resposta só pode ser gravada uma vez. Pedir ajustes exige comentário. A aprovação não muda o status do projeto. A pessoa que publica é responsável por conferir as permissões do material externo.
- Demonstração local com conta Serra Estúdio e projeto Catálogo digital. A versão Estrutura do catálogo está disponível no portal. Aurora fica disponível para praticar a conversão. A aba de custos tem R$ 800 recorrentes e R$ 25 de lançamento único no mês do ensaio. São dados de exemplo.
- Conferir Financeiro, Movimentações, A receber, detalhe e Voltar à lista. Mês, origem e situação ficam na URL. O nome do cliente não entra na URL. Custos compartilha o mês e permite consultar gastos gerais e por cliente.
- Verificações adicionais em src/modules/management, src/modules/leads, src/pages/panel/ReviewsPage.test.tsx, testes de navegação com DOM simulado e chamadas autenticadas em PostgreSQL local. Antes de disponibilizar a outros usuários, revisar as telas de 390 e 1366 px, o acesso aos links dos materiais e os casos de transferência de conta.
