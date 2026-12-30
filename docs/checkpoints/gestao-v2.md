# Gestão da Tenka · piloto operacional

## Escopo

Base afc7959. A primeira entrega cobre a entrada por perfil, o caminho do atendimento à diária e a conferência de valores até o histórico. O portal conserva sua entrada própria. A experiência V2 estende a identidade de Hoje a Comercial, Projetos, Diárias, Atendimento, Equipe, Financeiro, Clientes, Entregas e às principais telas do portal. A terceira entrega aplica a mesma identidade ao restante das rotas protegidas, à entrada e às superfícies de formulário e confirmação.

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

## Terceira entrega · configurações e formulários

Base 40a940a. A mudança está concentrada no frontend. As permissões e as operações da API continuam as mesmas. A interface V2 usa a flag existente. O comportamento de foco, a correção de status das integrações e a preservação de dados ao atualizar clientes também beneficiam a interface anterior. Para desfazer todo este lote, reverta o commit da terceira entrega. Não há migração adicional.

### Decisões e caminhos de conferência

- Em /painel/admin/configuracoes, conferir cada integração independentemente. A existência da instância do WhatsApp não comprova conexão. Falha na consulta oferece nova tentativa só para aquele serviço. Lembretes da operação abre o Atendimento. Meu perfil leva a /painel/configuracoes. A equipe pode abrir /painel/configuracoes?aba=lembretes. O cliente só recebe os campos pessoais.
- Em Usuários, filtrar pelo acesso e abrir o cadastro. Na auditoria, conferir os detalhes de um evento sem perder a consulta. A Loja separa Catálogo, Assinaturas e Taxas. O editor de produtos da vitrine pública conserva sua apresentação. O editor dos slides anteriores salva no navegador e não publica na página inicial.
- A tela de origem permanece montada durante as edições. O [portal do React](https://react.dev/reference/react-dom/createPortal) evita recortes pelo contêiner de origem. O painel lateral serve para edição e o modal curto para confirmação. A base existente usa [inert](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inert) nas camadas de fundo e segue o [padrão de teclado do W3C](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). Conferir Tab nos dois sentidos, Escape, foco inicial e de retorno, bloqueio da rolagem e movimento reduzido.
- Alterar uma diária, projeto, serviço, custo, cliente, usuário, produto, oportunidade ou entrega. Ao fechar, continuar a edição preserva os campos. O descarte exige uma escolha explícita. No Comercial, voltar da preparação retorna à oportunidade. O aviso cobre as ações de fechar dos formulários tratados, sem interceptar recarga ou fechamento do navegador.
- Custos mantém o contexto para lançamentos consecutivos. Conferir o valor em centavos, a recorrência e o cliente quando a lista é recarregada. O teste de regressão usa um serviço simulado.

### Evidências e pendências

O build do frontend passou, com aviso de tamanho de pacotes. A execução completa em src passou nos 431 testes existentes naquele momento. O recorte posterior passou em 10 testes, incluindo o novo caso de custo. Outros 35 testes passaram com a flag desligada. Dez fluxos adicionais com DOM simulado, perfis sintéticos e API local passaram, incluindo filtro de acesso, detalhes da auditoria, rascunhos, revisão e login. Nenhum envio a clientes, cobrança ou pareamento externo foi feito.

O navegador estava indisponível para captura. Conferir a renderização em 390 e 1366 px, o teclado virtual, contraste, rolagem e ações junto à área segura. Repetir no navegador real a troca entre confirmação e formulário antes de liberar a V2.

## Quarta entrega · revisão visual no navegador

Fecha a pendência de renderização das entregas anteriores. Só frontend, sem migração nova. A flag continua decidindo o que aparece. Para desfazer, reverta este commit.

- `styles/gestao-acabamento.css` remove o que restava do visual escuro: etiquetas em maiúsculas, texto abaixo de 12px, cores claras fixas e sombras pesadas. É importado antes de `gestao.css`, que guarda as exceções.
- Celular: botão da conta visível, sombra do menu fechado removida, menu fechado fora da ordem do teclado, quadro de projetos com título inteiro e rolagem lateral, usuários e clientes em ficha, áreas de toque de 44px.
- Carregamento e login claros, título da aba por tela, notificações e menu da conta claros.
- "Meu perfil" saiu do menu lateral da equipe e ficou no menu da conta. Os contatos do site saíram de Clientes, porque Comercial já os reúne.

Conferido no navegador em 390 e 1366px, com gestão, equipe e cliente: todas as rotas, abas do Financeiro, Loja, Atendimento e Equipe, e as gavetas principais. Medidos largura, contraste, tamanho de texto e um só `h1`. Busca (Ctrl+K), Escape e retorno do foco na Nova diária conferidos. Testes: 433 do frontend e 15 dos módulos do servidor. Builds do frontend com a flag ligada e checagem de tipos do servidor passaram.

Não conferido: aparelho físico, teclado virtual, WhatsApp e Google conectados, loja com produtos cadastrados e envio real de qualquer formulário.

## Quinta entrega · menos telas

Pedido do operador: rever a necessidade de cada tela, juntar as parentes e melhorar uso e layout. O menu da gestão passou de 14 para 9 itens; o da equipe, de 4 para 3; o do cliente, de 6 para 4. Só frontend, atrás da mesma flag, sem migração. Para desfazer, reverta este commit.

| Tela | Decisão | Motivo |
| --- | --- | --- |
| Visão geral (administração) | Saiu; `/painel/admin` leva a Hoje | Repetia o menu em cartões. Mensalidades ativas foi para Hoje |
| Hoje | Adapta-se ao papel | Na gestão, "Pede atenção" reúne contatos novos, cobranças, ajustes pedidos e clientes sem documento. A equipe vê as próprias diárias |
| Clientes e Usuários | Um item, Pessoas, com duas abas | São cadastros de gente. Seguem separados por dentro porque nem todo cliente tem login |
| Diárias e Equipe | Um item, Diárias, com Semana e Carga da equipe | A carga é a leitura das mesmas diárias |
| Indicadores financeiros | De Equipe para Financeiro | É assunto de dinheiro e só a gestão vê |
| Projetos e Entregas | Um item, Projetos, com duas abas (gestão) | Toda entrega é de um projeto |
| Lembretes da equipe | De Atendimento para Configurações | Ajusta-se uma vez. A lista vem primeiro e a edição abre na gaveta. Os pessoais seguem em Meu perfil |
| Conexões do WhatsApp e Google | De Atendimento para Configurações | Idem. Atendimento só avisa quando o número está desconectado |
| Site e Auditoria | Abas de Configurações | Uso raro |
| Atendimento, Comercial, Financeiro e Loja | Ficam | Cada uma tem trabalho próprio e frequente |
| Portal: Meus projetos e Revisões | Um item, Projetos | Meu perfil fica no menu da conta |

Como funciona: `panelNav.ts` guarda itens e abas (`tabs`); `PanelLayout` desenha as abas no topo; a busca lista tudo. Nenhum endereço mudou. `/painel/atendimento?aba=lembretes` e o retorno do Google (`?google=`) seguem para Configurações.

Decisão em aberto: a aba Site edita os slides da página inicial aposentada e salva só no navegador. Não tem efeito no site atual e pode ser apagada com a aprovação do operador.

Conferido no navegador em 390 e 1366px: 19 telas da gestão, a gaveta de lembrete e 6 telas do cliente, sem rolagem lateral, e Hoje da equipe em 1366px. Não conferido: aparelho físico, WhatsApp e Google conectados, lembrete salvo de verdade.

## Publicação · 29/12/2026

Publicado a pedido do operador em duas etapas: servidor e migração 0096 (`7f8c9cc`), conferidos no ar, e depois o painel, ligado por padrão em `features/panel/gestao.ts`.

Para voltar ao painel anterior: definir `VITE_GESTAO_V2=false` na Vercel e publicar de novo, ou reverter o commit que ligou o painel. O estado anterior completo está na tag `painel-antigo`. A migração só acrescenta colunas e uma tabela, então não precisa ser desfeita.

Falhas conhecidas, anteriores a este trabalho: dois testes de `financeClientLinks.test.ts` falham perto do fim do mês, também na versão antiga.

## Ficha do cliente e Financeiro em cinco áreas · 29/12/2026

Pedido do operador: clicar numa pessoa e ver tudo dela cruzado, e um Financeiro melhor organizado. Publicado a pedido dele. Desenho, origem dos dados e casos de uso em `docs/FICHA-DO-CLIENTE.md`. Sem migração.

Conferido em banco de demonstração, 390 e 1366px: as seis seções, abrir pelo Financeiro, busca, Cobranças, conversa e Comercial, voltar do navegador, cliente vazio, descarte de rascunho e registro de contato. Não conferido: clientes reais, aparelho físico e envio de cobrança.

Para desfazer, reverta o commit que criou a ficha.

## Revisão visual do painel · 30/12/2026

Base 46fd427 na branch `codex/tenka-gestao-revisao-visual`. A gestão de demonstração está em [5199/local](http://127.0.0.1:5199/local) com a API 8199 que inclui a ficha do cliente. A prévia 5198 usa outra base de demonstração e uma API anterior sem o resumo da ficha. Foi usada para [equipe](http://127.0.0.1:5198/local/equipe) e [cliente](http://127.0.0.1:5198/local/cliente). Não há instalação, migração ou alteração de API.

### Decisão e integração

1. **Navegação e leitura.** As áreas financeiras e a pesquisa usam a mesma definição de abas. A busca separa ações, clientes e páginas, aceita setas e Enter e preserva os limites de perfil. A falha na lista de clientes deixa as páginas pesquisáveis. As abas quebram linha no celular e a diária mantém a semana ativa visível.
2. **Dados em telas estreitas.** As movimentações usam a mesma tabela, com cada linha organizada em uma ficha no celular. As colunas de contratos se adaptam ao espaço disponível. A quebra de linha evita cortar nomes, etapas e notificações. Quadros, semanas e painéis em sequência mantêm rolagem interna quando necessária. Critério baseado em [refluxo de conteúdo da WCAG](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html).
3. **Formulários.** O painel lateral compartilhado oferece botão de fechar, retorno de foco e confirmação para alterações pendentes. Nota fiscal, conciliação e novo link usam esse padrão na gestão V2. A seleção de cliente ignora respostas antigas e permite nova tentativa em caso de falha. A etapa vazia oferecida ao abrir o plano deixa de provocar gravação por si só. Mantida a divisão automática com valores. O mês de reativação é inicializado antes da interação.
4. **Verificação e recuperação.** A revisão não muda cálculo financeiro, regras de acesso ou contratos de gravação. Para desfazer a interface, reverta o commit desta revisão. A flag existente continua disponível para alternar a interface.

### Evidência local

- `npm run build` em frontend passou, incluindo Innovation Week. O empacotador ainda avisa sobre arquivos acima de 500 kB.
- `node node_modules/vitest/vitest.mjs run src --maxWorkers=3` passou com 461 testes em 77 arquivos. O ambiente simulado ainda emite o aviso sobre canvas. Uma execução intermediária expôs falha intermitente em “Usar próximo ciclo”. A suíte passou após ajustar a inicialização do mês.
- Chrome isolado com dados de demonstração. Galeria local fora do Git com 77 pares de capturas em 1366 e 390 px e três detalhes móveis, 157 imagens decodificadas. Sem transbordamento horizontal do documento nos pares. Abas financeiras e notificações também conferidas em 320, 360 e 768 px.
- Verificados busca com teclado, navegação por perfil, abas da ficha e do financeiro, confirmação de descarte e retorno com dados, validação de diária e reabertura do plano sem duplicar etapas. O rascunho de teste do Catálogo da oficina ficou com a entrada original após remover as linhas vazias de teste. O indicador de rascunho pode continuar visível nessa base.
- [Contraste mínimo](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) como referência. A medição simples de RGB gerou falso positivo no quadro de projetos com `color(srgb)` (14,7 para 1 após conversão). A amostra laranja do editor de slides antigos preserva as cores do conteúdo, inclusive texto branco pequeno a 3,8 para 1. Essa amostra não é usada pela página inicial atual.
- Limites da revisão incluem aparelho físico, todas as combinações de dados e permissões, integrações externas, envio de mensagens, ativação de cobranças e produção.
