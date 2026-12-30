# Ficha do cliente e Financeiro

Um clique no nome do cliente, em qualquer tela do painel, abre a mesma gaveta com tudo o que a Tenka sabe dele.
A ideia vem da ficha única do Dite Ai: uma ficha só, que começa pelo **agora**, com uma trilha feita de fatos já gravados.

## Problema

Os dados já existiam, espalhados em nove telas. Para saber se um cliente estava em dia, a equipe abria Clientes, Cobranças,
Movimentações, Loja e Atendimento, procurando pelo nome em cada uma.

## Decisão

- Uma rota de leitura, `GET /admin/clients/:id/overview` (só administrador), junta tudo por **id do cliente**.
  Não há tabela nova, cópia de dado nem segunda regra de cobrança: ela reaproveita as consultas das telas de origem.
- Uma gaveta, aberta pelo endereço `?ficha=<id>` sobre a tela atual. Voltar no navegador fecha. O link funciona de qualquer lugar.
- Escrever continua nas rotas que já existiam (cadastro, custos, representantes, cobranças).
- Colaborador não abre a ficha completa: ela mostra dinheiro e conversas. Ele segue com a ficha curta em Projetos > Clientes.

Alternativas descartadas: chamar as nove rotas pelo navegador (lento, e várias só filtram por nome, que se repete);
uma página própria (tira a pessoa do que estava fazendo).

## De onde vem cada dado

| Na ficha | Tabela | Como se liga ao cliente |
|---|---|---|
| Cadastro, representantes | `clients`, `client_representatives` | `client_id` |
| Acesso ao painel, "é da equipe" | `profiles`, `users` | `profiles.client_id` ou e-mail igual |
| O que a pessoa quer | `site_leads` | projeto criado a partir do contato, conversa, ou e-mail igual |
| Projetos e mensalidade | `projects`, `client_services` | `projects.client_id` |
| Diárias | `daily_tasks` | projeto do cliente |
| Entregas e aprovação | `project_reviews` | `client_id` |
| Conversas | `wa_conversations` | projeto, ou telefone do cadastro, do projeto ou do representante |
| Acompanhamento | regra de `followup/followup.ts` | a mesma da tela Acompanhamento |
| Cobrado ou não | regra de `collections/list.ts` e `history.ts` | a mesma da tela Cobranças |
| Movimentações | `FINANCE_FACTS` em `financeLedger.ts` | a mesma da tela Movimentações |
| Custos | `costs` | `client_id` |
| Compras e assinaturas da Loja | `store_orders`, `store_charges`, `store_charge_payments` | `client_id` ou e-mail da compra |
| Histórico | `audit_events` | id do cliente, dos projetos, das diárias, do acesso, ou o vínculo gravado no evento |

## Do começo ao fim

1. **Chegou**: formulário ou WhatsApp cria o contato em Comercial. A ficha mostra a mensagem original e a origem.
2. **Contratou**: "Preparar projeto" cria cliente, projeto e primeira diária. Compra na Loja também cria o cliente.
3. **Pagou**: Asaas, Mercado Pago ou registro manual viram uma movimentação, contada uma vez.
4. **Recebeu**: a entrega vai para o portal; o cliente aprova ou pede ajustes.
5. **Continua**: mensalidade, assinatura da Loja e acompanhamento depois da entrega.

A trilha no alto da ficha mostra a data de cada passo. Ela não move etapa nem grava nada.

## Casos de uso

| Situação | O que a pessoa faz |
|---|---|
| O cliente mandou mensagem | Abre a ficha, vê "Esperando resposta" e abre a conversa |
| "Esse já foi cobrado?" | Resumo diz quanto está em aberto e quando foi avisado; o botão abre a cobrança pronta |
| "Quanto esse cliente dá de resultado?" | Financeiro: recebido, custos e diferença, desde o início |
| "O que foi combinado?" | Conversa: pedido original do contato. Trabalho: projetos e diárias |
| "Ele aprovou?" | Trabalho: última versão, decisão e comentário |
| "Comprou na Loja? Está pagando?" | Financeiro > Loja: assinatura, situação e último pagamento |
| "Quem mexeu nisso?" | Histórico |
| Contato que ainda não é cliente | Continua em Comercial; quando já há cadastro, o contato leva à ficha |

## Regras

- "Em atraso" é cobrança com vencimento anterior a hoje e ainda aberta, mesmo que o provedor ainda não a marque.
- "A receber" não inclui Loja nem Asaas direto, como em Movimentações, para não contar duas vezes.
- Resultado é o recebido líquido menos os custos lançados para o cliente. Custo geral da empresa fica fora.
- "Não avisado" significa que não há registro; quem cobrou por fora precisa marcar em Cobranças.
- Ligação por e-mail ou telefone é indício. Conversa com número ligado a dois clientes não entra pelo representante.

## Financeiro

As sete abas viraram cinco, na ordem do trabalho. Os endereços antigos (`?aba=`) continuam valendo.

| Área | Responde | Reúne |
|---|---|---|
| Movimentações | O que entrou e o que falta entrar | `history` |
| A receber | O que foi combinado e como cobrar | `payments` (contratos), `links` (links de cobrança) |
| A conferir | O que o sistema não resolveu sozinho | `pending` (pendências), `credits` (créditos) |
| Custos | O que saiu | `costs` |
| Resultado | Como foi o mês | `indicators` |

O nome do cliente abre a ficha em Movimentações, Links, Pendências e Créditos.

## Onde mexer

| Assunto | Arquivo |
|---|---|
| Consulta que junta tudo | `backend/src/modules/clientOverview.ts` |
| Trilha, "agora" e textos de situação | `frontend/src/features/clients/profile/rules.ts` |
| Gaveta e seções | `frontend/src/features/clients/profile/` |
| Nome clicável | `frontend/src/features/clients/ClientLink.tsx` |

## Riscos e volta

- A consulta só lê e não há migração: desfazer é reverter o commit. O que se grava pela ficha (cadastro, custo, contato, diária) usa as rotas que já existiam.
- Cliente arquivado abre normalmente, com aviso.
- Cobranças e Acompanhamento calculam a lista inteira para filtrar um cliente. Serve ao volume atual; se a ficha demorar, filtre na consulta.
