# Gestão da Tenka · piloto operacional

## Escopo

Base afc7959. A primeira entrega cobre a entrada por perfil, o caminho do atendimento à diária e a conferência de valores até o histórico. O portal conserva sua entrada própria. A interface clara começa em Hoje. As telas administrativas existentes conservam o tema anterior.

## Como ativar e voltar

- Iniciar o backend com o banco local migrado e a variável TENKA_LOCAL_ONLY=true para limitar o acesso à máquina. Usar a URL dessa API no VITE_API_URL do frontend.
- Definir VITE_GESTAO_V2=true no ambiente do frontend e reiniciar o Vite. A entrada normal é /painel. O ambiente de demonstração usa perfis sintéticos e configuração externa ao repositório.
- Desligar a flag e reiniciar o frontend restaura a navegação anterior. O caminho antigo de Diárias continua aceito. Os ajustes nos cálculos e nas consultas independem da flag. Para reverter esses ajustes, restaurar a versão anterior dos dois serviços. Sem migração nova.

## Contratos e testes de aceite

- Gestão e equipe entram em /painel/hoje. A equipe vê os totais das próprias diárias e pode alternar para a equipe. O portal usa /painel/visao-geral. As rotas continuam protegidas na API.
- Hoje usa o quadro de projetos, o intervalo de diárias com atrasos e o histórico financeiro. A produção exclui projetos com data de conclusão ou estado finalizado. A previsão de mensalidades considera o primeiro vencimento quando disponível. A variação anterior ainda depende do estado atual da assinatura.
- O filtro receivable agrupa pending e overdue pelo vencimento do mês. O alerta de prazo não faz baixa nem altera o estado do provedor. O valor recebido usa a data de pagamento e o valor líquido do histórico. Os filtros da tabela preservam os totais gerais.
- Abrir Atendimento, selecionar uma conversa, criar uma diária e confirmar o vínculo sugerido. A descrição da conversa não é copiada. Ao salvar, a conversa permanece aberta. Em Hoje, conferir a tarefa, remarcar ou concluir e comparar com Diárias. Sem provedor configurado, o histórico fica disponível para consulta e a caixa de envio fica oculta.
- Verificar o portal com uma competência recebida e outra pendente, e testar a negativa de acesso a /admin/finance/ledger por cliente e equipe. O portal ignora serviços extras, estornos e projetos arquivados ao listar mensalidades confirmadas.

## Validação e continuidade

- Backend com npm run build e Vitest em src/modules/financeLedger e src/modules/dailySettle. Frontend com npm run build e Vitest em src. Teste adicional local com React, DOM simulado e API real em banco de demonstração para os três perfis e a criação e conclusão de diária.
- Conferir visualmente desktop e celular, foco dos diálogos, teclado e rolagem. Não houve acesso ao navegador nesta sessão. Nenhum envio externo ou cobrança real faz parte do piloto.
- Próximo recorte do plano após a revisão visual do piloto, oportunidade, aceite, conta, projeto e revisão da primeira entrega pelo cliente. A instrumentação de uso, os novos fluxos comerciais e a IA continuam em planejamento.
