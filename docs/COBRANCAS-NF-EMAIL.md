# Cobrança com vários itens, nota fiscal e e-mail

Status: passos 1–3 implementados (histórico por cliente; "Montar cobrança" com itens escolhidos; nota fiscal em PDF anexada à cobrança e opção "cliente exige nota"). Passos 4–5 pendentes. Decidido: a nota é só PDF.

## Objetivo

Em Atendimento → Cobranças, cobrar um cliente num gesto só:

1. escolher **quais itens** entram na cobrança (um ou vários);
2. anexar a **nota fiscal**, quando o cliente exige;
3. enviar por **WhatsApp e/ou e-mail**;
4. deixar tudo **registrado em histórico**, sem poluir a tela, e consultável
   clicando no nome do cliente.

Nada é enviado sozinho: todo envio continua sendo um clique da equipe.

## O que já existe (e será reaproveitado)

| Peça | Onde | Uso aqui |
| --- | --- | --- |
| Régua de cobrança (7 dias antes, véspera, dia, 1 dia de atraso, depois semanal) | `collections/messages.ts` (`stageOf`) | Continua definindo *quando* cobrar |
| Lista por cliente com todos os itens a vencer/vencidos | `collections/list.ts` | Base da tela de montar a cobrança |
| Link do cliente com **vários itens** (Pix/cartão) | `finance_client_links` + `finance_client_link_items` | Cada cobrança montada vira um link |
| "Abrir no WhatsApp" + confirmação pelo Evolution | `collection_contacts` (`opened_at`, `sent_via`) | Continua como canal manual |
| Envio pelo número da Tenka (texto) | `whatsapp/evolution.ts` (`sendText`) | Ganha envio de documento (PDF da NF) |
| Arquivo no banco (`bytea`) | `products.thumbnail` | Mesmo padrão para o arquivo da NF |

Não existe hoje: envio de e-mail (nenhum provedor configurado), guarda de
arquivos e histórico por envio (`collection_contacts` guarda só a etapa).

## Fluxo na tela

Na linha do cliente em Cobranças, botão **Cobrar** abre o painel lateral da cobrança:

1. **Itens** — lista com caixas de seleção de tudo que está em aberto do
   cliente (etapas de projeto, mensalidades, serviços), já marcados os que
   vencem até 7 dias. Desmarcar tira da cobrança. Total atualiza na hora.
2. **Link** — ao confirmar os itens, gera um link do cliente com exatamente
   esses itens (reusa `createClientLink`). Se já existe link aberto com os
   mesmos itens, reaproveita em vez de criar outro.
3. **Nota fiscal (opcional)** — campo "Anexar nota fiscal" (PDF; XML opcional),
   e número da nota opcional. Só aparece em destaque para cliente marcado como
   "exige nota fiscal" (opção no cadastro do cliente); para os outros fica
   recolhido.
4. **Enviar por** — WhatsApp, E-mail, ou os dois:
   - *WhatsApp pela Tenka*: um clique envia a mensagem com o link e, se houver,
     o PDF da nota como documento, pelo número conectado.
   - *Abrir no WhatsApp* (como hoje): abre o app com o texto; a nota vai à mão.
     Uma caixa "Enviei a nota fiscal junto" registra isso.
   - *E-mail*: envia para o e-mail do cliente (editável antes de enviar), com
     o link no corpo e a nota em anexo.
5. **Confirmar envio** — fecha a etapa da régua (o cliente sai da lista até a
   próxima etapa) e grava o histórico.

## Registro (de fundo)

Duas tabelas novas; nada disso aparece na lista, só no histórico.

`collection_sends` — **um registro por envio**:

| Coluna | Conteúdo |
| --- | --- |
| `client_id`, `due_date`, `stage` | Qual cobrança e qual etapa da régua |
| `link_id` | Link enviado (itens e valor ficam nele) |
| `channel` | `whatsapp_tenka`, `whatsapp_manual` ou `email` |
| `recipient` | Telefone ou e-mail usado |
| `invoice_id` | Nota anexada, se houver |
| `invoice_marked` | "Enviei a nota junto" no envio manual |
| `status`, `error` | `sent`, `failed`, `uncertain` (provedor não respondeu) |
| `sent_by`, `sent_at` | Quem e quando |

`billing_invoices` — **arquivo da nota**: `client_id`, `link_id`, número
opcional, nome, tipo, tamanho, conteúdo (`bytea`, até 5 MB), quem anexou, quando.

`collection_contacts` continua como marcador de "etapa concluída"; qualquer
canal confirmado conclui a etapa.

## Histórico por cliente

Clicar no **nome do cliente** em Cobranças abre a aba "Cobranças de <cliente>":

- resumo: quantas cobranças enviadas no total, por canal, e a última;
- linha do tempo por vencimento, uma linha por envio, por exemplo:
  - 1ª cobrança · 7 dias antes · WhatsApp (confirmado) · 24/11 10:02 · NF anexada
  - 2ª cobrança · véspera · e-mail · 30/11 09:15
  - 3ª cobrança · 1 dia de atraso · WhatsApp manual · 02/12 08:40
- itens e valor de cada link enviado; baixar a nota anexada;
- pagamento confirmado aparece no fim da linha do tempo do vencimento.

"1ª, 2ª, 3ª…" é a ordem dos envios naquele vencimento, independente do canal.

## E-mail

- **Provedor**: precisa de um serviço de e-mail transacional (sugestão: Resend
  ou SMTP do domínio da Tenka) com o domínio verificado (SPF/DKIM), para não
  cair em spam. Chave fica em variável de ambiente, nunca no banco.
- **Remetente**: `cobranca@<domínio>` com *reply-to* para o e-mail da equipe.
- **Modelo**: assunto "Cobrança Tenka · <mês> · <valor>", corpo com itens,
  vencimento, botão do link e aviso da nota em anexo.
- **Falha**: o envio fica `failed` no histórico e a etapa **não** é concluída.
- Sem e-mail no cadastro do cliente, a opção aparece desativada com o motivo.

## Como construir (ordem)

1. **Histórico**: tabela `collection_sends`, gravação nos envios que já existem
   (Abrir no WhatsApp / Marcar enviado) e aba por cliente. Já entrega o "como
   está a cobrança de cada cliente".
2. **Itens escolhidos**: painel "Cobrar" com seleção de itens gerando o link.
3. **Nota fiscal**: `billing_invoices`, anexo no painel, caixa "Enviei a nota
   junto" no envio manual, opção "exige nota fiscal" no cliente.
4. **WhatsApp pela Tenka com anexo**: envio de documento pela Evolution.
5. **E-mail**: provedor, modelo e envio com anexo.

## Decisões em aberto

- Qual provedor de e-mail e qual domínio/remetente (depende de conta e DNS).
- A nota é sempre PDF, ou PDF + XML?
- Um ou vários e-mails por cliente (ex.: financeiro + responsável)?
- Envio pelo número da Tenka com anexo substitui o "Abrir no WhatsApp" ou
  convive com ele (sugestão: convivem).
