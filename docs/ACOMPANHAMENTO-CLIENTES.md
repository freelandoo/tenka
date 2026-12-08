# Acompanhamento de clientes (cadência de contato)

Status: implementado (consulta, pausa/contato manual, rotas `/followup`, aba Acompanhamento, seção `followup` no relatório diário e linha no relatório pessoal). Link dos relatórios: `/painel/projetos?aba=acompanhamento` (exige `PANEL_URL`).

## Objetivo

Mostrar ao cliente que a Tenka está presente. O painel não envia mensagem
sozinho: ele **mede há quanto tempo a Tenka não fala com cada cliente** e avisa
quem precisa de contato, com urgência crescente. Quem manda a mensagem é a
pessoa, pelo celular ou pela inbox.

Dois ritmos, definidos pelo status do projeto:

| Fase do projeto | Status no Kanban | Ritmo esperado | Por quê |
| --- | --- | --- | --- |
| Em produção | `inicio`, `em_andamento` | contato **diário** | Site em construção: resposta tem que ser rápida. |
| Entregue | `finalizado` | contato **a cada 2 semanas** | Pós-entrega: presença, "como está o site?", abrir porta para novos serviços. Semanal era próximo demais (mudado em 08/12/2026). |

## O relógio: "último contato nosso"

Para cada projeto, o relógio é o instante da **última mensagem enviada pela
Tenka** (`wa_messages.direction = 'out'`) em qualquer conversa ligada ao projeto:

- conversas com `wa_conversations.project_id` = projeto (inclui **grupos** do
  cliente, que contam como contato);
- conversa individual cujo telefone bate com o do cliente (últimos 8 dígitos —
  mesma regra de `contactStatusForProject` em `backend/src/whatsapp/repo.ts`).

Mensagem enviada direto do celular também conta: a Evolution devolve o
`fromMe` no webhook e o ingest grava como saída (`ingest.ts`). Ou seja, não muda
nada no jeito de trabalhar — basta mandar a mensagem.

Vínculo automático (sem cadastro manual):

- conversa individual: pelo telefone do projeto **ou** do cadastro do cliente;
- grupo: quando o cliente escreve no grupo, o telefone do participante amarra o
  grupo ao projeto (webhook da Evolution); e a cada 3 h o backend lê os membros
  dos grupos (`fetchAllGroups?getParticipants=true`) e amarra o grupo em que o
  cliente está, mesmo calado. Vínculo existente nunca é trocado; o grupo
  interno nunca vira conversa de cliente;
- a conversa vale para **todos os projetos do mesmo cliente**.

Cliente arquivado ou projeto arquivado não entra no acompanhamento.

Contato fora do WhatsApp (ligação, reunião presencial) é registrado à mão por um
botão **"Registrar contato"** no projeto, que zera o relógio. Isso vira uma
linha em `project_activity` (`action = 'contato_registrado'`), sem tabela nova.

Sinal extra, só informativo: **"cliente aguardando"** quando a última mensagem da
conversa é do cliente (`direction = 'in'`) e ainda não respondemos.

## Faixas de urgência

### Projeto entregue (`finalizado`) — conta em dias corridos

| Dias sem contato nosso | Faixa | Leitura |
| --- | --- | --- |
| 0–12 | em dia | nada a fazer |
| 13 | chegando | "amanhã é dia de falar com este cliente" |
| 14–20 | contatar | hora de mandar mensagem |
| 21–27 | urgente | já passou do ciclo |
| 28–34 | contatar agora | |
| 35+ | crítico | muito tempo sem mensagem |

O relógio começa, no mínimo, na data em que o projeto foi finalizado (última
`project_activity` com `action = 'projeto_finalizado'`), para um projeto recém
entregue não nascer "crítico".

### Projeto em produção (`inicio` / `em_andamento`) — conta em dias úteis

| Dias úteis sem contato nosso | Faixa |
| --- | --- |
| 0 | em dia |
| 1 | contatar |
| 2 | urgente |
| 3+ | crítico |

Dias úteis para fim de semana não disparar alerta na segunda de manhã. Se o
cliente estiver aguardando resposta, o item sobe uma faixa.

## Quem entra na lista

- Projetos não arquivados (`archived_at is null`).
- Projetos com acompanhamento ligado. Um interruptor por projeto,
  **"Pausar acompanhamento"** (ex.: cliente encerrou, pediu espaço), tira o
  projeto da lista sem apagar nada.
- Um cliente com vários projetos aparece **uma vez**, pelo projeto mais
  urgente: a mensagem é para a pessoa, não para o projeto.
- Projeto sem nenhuma conversa ligada aparece numa faixa à parte,
  **"sem conversa vinculada"** — é a ação de vincular o grupo/número, não de
  mandar mensagem.

## Onde fica a listagem

Em **Projetos**, numa nova aba **"Acompanhamento"** (ao lado do Kanban e da
Carteira). Não em Leads: lead é antes da venda; isto é relacionamento com quem
já é cliente.

Cada linha mostra: cliente, projeto, fase (produção/entregue), "último contato
há N dias", faixa (cor), "cliente aguardando" quando houver, e três ações:

1. **Abrir conversa** — vai para a conversa na inbox do Atendimento;
2. **Registrar contato** — para ligação/reunião fora do WhatsApp;
3. **Pausar** — tira do acompanhamento.

Ordenação: mais urgente primeiro; produção antes de entregue na mesma faixa.
Filtro simples: Todos / Em produção / Entregues.

## Nos relatórios (só números)

O relatório é resumido de propósito — o detalhe fica na aba.

**Relatório diário do grupo** (`internal_reminders`): nova seção `followup`.

```
*Acompanhamento*
• 2 clientes entregues para contatar hoje (1 há mais de 14 dias)
• 1 site em produção sem mensagem nossa há 1+ dia útil
Lista: <link do painel>/painel/projetos/acompanhamento
```

Só aparece se houver pelo menos um item. Sem nomes de clientes nem telefones —
mesma regra dos lembretes internos (dados pessoais não entram no resumo).

**Relatório pessoal** (`personalReports/digest.ts`): uma linha com a mesma
contagem, mas filtrada pelos projetos atribuídos à pessoa
(`project_assignees`). Se a pessoa não tem nenhum item, a linha não aparece.

## Como construir (ordem)

1. **Consulta** — uma função no backend (ex.: `backend/src/followup/`) que
   devolve a lista já com faixa calculada. Uma query só: projetos ativos →
   conversas ligadas → `max(sent_at)` das saídas → `max` com o último
   `contato_registrado` e com a data de finalização. Faixa calculada em
   TypeScript, com teste das fronteiras (6/7, 13/14, 27/28 dias; sexta→segunda
   em dias úteis).
2. **Pausa e contato manual** — coluna `projects.followup_paused boolean
   default false` (migration) e rota que grava `contato_registrado` em
   `project_activity`.
3. **Rota** `GET /followup` (lista) e `GET /followup/summary` (contagens), ambas
   reaproveitando a consulta do passo 1.
4. **Aba "Acompanhamento"** em Projetos.
5. **Relatórios** — seção `followup` nos lembretes internos e linha no digest
   pessoal, usando o resumo do passo 3.

Nenhum passo envia mensagem a cliente. O envio continua manual.

## Decisões em aberto

- Os limites (7/14/21/28 dias; 1/2/3 dias úteis) ficam fixos no código na v1.
  Viram configuração só se mudarem com frequência.
- Feriados não entram no cálculo de dias úteis na v1.
- Mensagem pronta sugerida ("Oi, tudo certo com o site?") ao abrir a conversa:
  fica para depois, se a lista provar que é usada.

## Equipe dentro dos grupos

Em grupo, quem responde o cliente muitas vezes é alguém da equipe pelo próprio
celular. Essa mensagem conta como **nossa** (zera o relógio e não gera
"cliente aguardando") quando o número é da equipe:

- marcado no drawer da conversa (Atendimento → clicar no nome da conversa →
  "É da equipe", com o usuário opcional) — tabela `wa_team_numbers`;
- ou verificado no resumo pessoal do usuário (automático);
- o número conectado da Tenka sempre conta.

Cada mensagem de grupo guarda o telefone de quem escreveu
(`wa_messages.sender_phone`); mensagens anteriores a isso não têm autor e
seguem contando como do cliente. Número da equipe também nunca serve para
vincular grupo a projeto.

## Representantes do cliente e vínculo manual

Nem sempre quem fala pelo cliente é o telefone do cadastro (ex.: a dona da
empresa num grupo, enquanto o cadastro tem o telefone comercial). Esses números
são **representantes** do cliente — tabela `client_representatives`, ligada ao
cliente (vale para todos os projetos dele).

- Representante conta como **cliente** em tudo do atendimento: vincula conversa
  individual e grupo (ingestão e sync de 3 h), gera "cliente aguardando" e
  aparece como "Cliente · papel" no drawer da conversa.
- **Cobrança não usa representante**: continua só no telefone do cadastro.
- Exige cliente cadastrado; projeto sem cliente só aceita o vínculo manual da
  conversa.
- Mesmo número em dois clientes é ambíguo: não vincula nada sozinho.
- Número da equipe não pode ser representante.
- Remover representante não desfaz vínculos já feitos.

Ordem do processo:

1. **Automático**: telefone do projeto, do cadastro ou de um representante.
2. **Acompanhamento → "Sem conversa vinculada" → Vincular**: informar o número
   (vira representante e já vincula a conversa dele; grupos entram na sync
   disparada na hora) ou escolher uma conversa/grupo sem projeto.
3. **Atendimento → drawer da conversa**: pessoa "Não identificado" →
   **"É do cliente"** (escolhe o projeto/cliente; se a conversa não tem projeto,
   é vinculada junto). O drawer também vincula, troca (com confirmação) e
   desvincula o projeto da conversa — o automático nunca troca vínculo.
4. **Cliente → Cadastro → Representantes no WhatsApp**: lista, adiciona e remove.

Rotas: `GET/POST /clients/:id/representatives`,
`DELETE /clients/:id/representatives/:id`, `PUT /whatsapp/conversations/:id/project`
(`backend/src/modules/conversationLinks.ts`).


## Responsável principal (08/12/2026)

- Cada projeto tem `projects.lead_user_id`, o "Responsável principal" do
  formulário (antes era só o primeiro da lista de atribuídos e não dava para
  trocar). Migração 0091 preencheu os projetos com o primeiro atribuído e um
  gatilho mantém o campo: quem entra num projeto sem principal vira principal;
  se o principal sai, o próximo atribuído assume.
- O Acompanhamento vira tarefa dele: na mensagem "Projetos e diárias", o bloco
  da pessoa mostra "N clientes para avisar o status do projeto" e uma linha por
  cliente (`statusTask`): em andamento "avisar o status do projeto (N dias
  úteis sem mensagem)"; entregue "perguntar como está o site (N dias sem
  mensagem)". O resumo pessoal no WhatsApp traz a mesma lista, com nomes.
- Some sozinho quando alguém da equipe manda mensagem ao cliente (grupo ou
  privado); não há post-it nem marcação manual.
- Sem responsável: fica na aba Acompanhamento, com o mesmo ritmo, e vira uma
  linha "Sem responsável — N clientes para avisar" no fim da mensagem.
- Projeto ou cliente arquivado continua fora.
