# Cobrança com vários itens, nota fiscal e e-mail

Status: implementado (histórico por cliente; "Montar cobrança" com itens
escolhidos; nota fiscal em PDF; e-mail semi-automático; mês inteiro na lista).

## Decisões

- **Nada é enviado sozinho.** WhatsApp continua pelo `wa.me` ("Abrir no
  WhatsApp"); o envio automático pela Evolution foi descartado. Se precisar,
  o processo é refeito.
- **E-mail é semi-automático**: a tela mostra destinatário, assunto e corpo
  prontos para copiar; a equipe envia pelo próprio e-mail e marca "Enviei por
  e-mail". Sem provedor de e-mail por enquanto.
- **Nota fiscal é só PDF**, até 5 MB.
- **A lista mostra o mês corrente inteiro** (ou os próximos 7 dias, o que for
  mais longe), do mais urgente ao menos urgente.

## Lista de Cobranças

Seções, nesta ordem: Atrasados · Vence hoje · Vence amanhã · Próximos 7 dias ·
**Ainda em <mês>** (vence mais adiante no mês corrente).

"Ainda em <mês>" serve para planejar: não conta como "para avisar hoje". Se a
equipe já avisar um desses clientes, a etapa registrada é `early` ("Aviso
antecipado"), que **não** consome o lembrete de 7 dias — ele volta na hora.

Régua por etapa (`collections/messages.ts`, `stageOf`): `early` (mais de 7
dias), `d7`, `d1` (véspera), `d0` (no dia), `late1`, depois `late7`,
`late14`… (um por semana de atraso).

## Ações em cada cliente

Cada cliente é uma linha compacta (nome, resumo dos itens, valor, prazo).
Na linha ficam só as ações necessárias:

| Ação na linha | O que faz |
| --- | --- |
| Gerar link (só quando falta link) | Link com tudo que está na janela da lista |
| **Montar cobrança** | Escolhe os itens (etapas, mensalidades, serviços de todos os projetos do cliente); já vêm marcados os que vencem em até 7 dias; vira um link só |
| **Nota fiscal** | Anexa o PDF + número à cobrança atual; "Este cliente sempre exige nota fiscal" |
| Abrir no WhatsApp | `wa.me` com o texto; o Evolution confirma quando a mensagem sai |

**Clicar na linha** abre o drawer do cliente: a cobrança atual com abas
**WhatsApp** (texto, Copiar mensagem, Abrir no WhatsApp) e **E-mail**
(copiar destinatário, assunto e corpo; "Enviei por e-mail"), e o histórico
logo abaixo.

Cliente que exige nota fiscal sem nota anexada na cobrança atual: o botão fica
amarelo e a linha mostra "Exige nota fiscal".

## Registro (de fundo)

- `collection_contacts` — uma linha por etapa tratada: `sent_via` =
  `whatsapp` (confirmado pelo Evolution), `manual` (marcado à mão) ou `email`.
- `billing_invoices` — PDF da nota (`bytea`), número, cliente, vencimento e
  etapa em que foi enviada.
- `clients.requires_invoice` — cliente exige nota.

Nada disso aparece na lista; fica no histórico.

## Histórico por cliente

Clique no nome em Cobranças:

- resumo: total enviado, quantas confirmadas pelo WhatsApp, por e-mail e
  marcadas à mão; última; abertas no WhatsApp sem confirmação;
- por vencimento: itens, valor, situação (em aberto / pago / parcial), a
  sequência "1ª, 2ª, 3ª…" com etapa, canal e horário, e as notas fiscais com
  botão Baixar.

## Limites conhecidos

- Uma linha por etapa: se a mesma etapa for enviada por WhatsApp e por
  e-mail, fica registrado o último canal marcado.
- Item que já está em outro link aberto não aparece em "Montar cobrança"
  (evita cobrar duas vezes); para reagrupar, revogue o link em Financeiro.
- Envios anteriores ao registro (antes de "Abrir no WhatsApp" existir) não
  aparecem no histórico.

## Se um dia automatizar

- WhatsApp com anexo: envio de documento pela Evolution (`whatsapp/evolution.ts`).
- E-mail: provedor transacional (ex.: Resend ou SMTP do domínio) com SPF/DKIM;
  chave em variável de ambiente; falha não conclui a etapa.
- Histórico por envio (`collection_sends`) para guardar mais de um canal na
  mesma etapa.
