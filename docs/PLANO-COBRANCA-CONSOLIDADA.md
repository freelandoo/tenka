# Plano — cobrança consolidada do cliente (painel + página de pagamento)

Status: **implementado em 2026-12-02** (aprovado com acréscimos do usuário):
- topo "Como funciona" na primeira tela; o cliente escolhe o **dia do vencimento**
  (5, 10, 15 ou 20), que vale para o Pix parcelado e para as próximas mensalidades
  (`project_subscriptions.due_day`, só para as que estão em acompanhamento e sem
  vencimento central do cliente, por causa da armadilha P3);
- cartão destacado como "mais prático" (cobrança automática das próximas mensalidades,
  ativada logo depois do pagamento) e aviso: para desativar, basta mandar mensagem no
  grupo do WhatsApp;
- link do cliente passa a repassar a taxa do cartão (só nas etapas), até 6x.
- Pix parcelado com mensalidade junto: parcela só as etapas; a mensalidade/serviço do link vai para
  um link próprio (como o link do mês). A página mostra o quadro "quanto você paga em cada mês" e o
  "o que acontece agora" de cada forma; a etapa aparece como "descrição do projeto — etapa".
Data: 2026-12-02 · Base: `master` em `c2c61e5`.

## 1. O caso do Rafael Henrique: por que veio uma linha só

**Não são dois itens no sistema; é um item só, e o valor está certo.**

- O que aparece em "Montar cobrança" é o projeto como título (**RH climatização**)
  e, embaixo, a mensalidade dele: **"Hospedagem e tráfego orgânico"**, **R$ 60**.
- "Hospedagem e tráfego orgânico" é o **nome do plano de hospedagem**, um produto
  único de R$ 60/mês (`frontend/src/pricing/plans.ts:60` → `HOSTING = { monthly: 60,
  label: 'Hospedagem e tráfego orgânico' }`). O "tráfego orgânico" é o site
  preparado para o Google, que já vem na hospedagem. Não é um segundo serviço
  com preço próprio.
- A mensalidade de um projeto é **uma linha por projeto** (`project_subscriptions`,
  `unique (project_id)`), com descrição livre (`service_name`). Os candidatos do link
  (`backend/src/finance/clientLinks/candidates.ts`) mostram
  `nome da mensalidade + mês` com o valor da mensalidade. Nada é somado nem juntado.
- **Ponto não verificado:** o banco local não respondeu, então não consegui
  conferir os dados de produção do Rafael. Se ele tiver **outra** cobrança em
  aberto que não apareceu, as causas que o código prevê são estas: (a) já está em
  outro link aberto, (b) já foi emitida no Asaas ou no Mercado Pago, ou (c) é um
  serviço adicional (`client_services`) que vence depois do mês que vem. Nesses
  casos ela some da lista, de propósito, para não cobrar duas vezes. Hoje a tela
  só diz isso quando **nada** aparece.

**O problema real é de leitura, não de cálculo:** o nome junta duas palavras com
vírgula, o título do projeto vem colado e não há nenhum aviso de que algo ficou de
fora. Isso faz parecer que dois itens viraram um.

## 2. Um pagamento só ou dois?

| | **Um pagamento só (recomendado)** | Dois pagamentos |
|---|---|---|
| Para o cliente | Um link, um Pix, um comprovante | Dois links/Pix: mais chance de pagar só um |
| Clareza | Depende da tela mostrar cada item, e é isso que este plano resolve | Natural: cada link é um item |
| Taxa do cartão | Incide só nos itens avulsos (regra atual de `applyCardFee`) | Igual |
| Pix parcelado | Hoje só para etapas do mesmo projeto (ver §4) | Permite parcelar a etapa e pagar a mensalidade à parte |
| Baixa no painel | Já existe: lote (`client_billing_batches`) baixa cada item | Duas conciliações |
| Risco | Se um item muda, o link inteiro precisa ser refeito (`itens-alterados`) | Menor acoplamento |

**Recomendação: um pagamento só**, com cada item visível e o total no fim. O que já
existe (link do cliente, Pix consolidado no Asaas, checkout no Mercado Pago com
vários itens) já funciona assim. Falta deixar claro na tela.

## 3. Página do cliente (`/pagar/:token`): maquete

Exemplo com dois itens. Os valores foram calculados com as funções atuais e uma
taxa de cartão de 4,98% (o valor de teste; a taxa real vem da configuração
`store_card_fee`).

```
┌──────────────────────────────────────────────────────────────┐
│ PAGAMENTO TENKA                                              │
│ Suas cobranças                                               │
│ Rafael Henrique Dias dos Santos                              │
│                                                              │
│ O QUE ESTÁ SENDO COBRADO                                     │
│ ──────────────────────────────────────────────────────────── │
│ RH climatização                                              │
│   Etapa final do site               vence 10/12   R$ 650,00  │
│   Hospedagem e tráfego orgânico                              │
│   · dezembro/2026 (mensal)          vence 10/12   R$  60,00  │
│ ──────────────────────────────────────────────────────────── │
│ Total                                              R$ 710,00 │
│                                                              │
│ COMO VOCÊ PREFERE PAGAR?                                     │
│                                                              │
│ ( ) Pix à vista                                    R$ 710,00 │
│     Um Pix só, com tudo acima.                               │
│                                                              │
│ ( ) Pix em 6x, todo dia 10                                   │
│     1ª de R$ 118,35 + 5x de R$ 118,33     total   R$ 710,00  │
│     Sem acréscimo. O Pix de cada parcela aparece aqui        │
│     7 dias antes do vencimento.                              │
│                                                              │
│ ( ) Cartão em até 6x                               R$ 744,07 │
│     Etapa R$ 650,00 + taxa do cartão 4,98% = R$ 684,07       │
│     Mensalidade R$ 60,00 (sem taxa)                          │
│     Ex.: 6x de R$ 124,02 (prévia sem juros)                  │
│     Juros do parcelamento, se houver, aparecem no            │
│     Mercado Pago antes de confirmar.                         │
│                                                              │
│ [ Continuar ]                                                │
└──────────────────────────────────────────────────────────────┘
```

Com o caso real do Rafael (só a mensalidade de R$ 60):

```
│ RH climatização                                              │
│   Hospedagem e tráfego orgânico                              │
│   · dezembro/2026 (mensal)          vence 10/12    R$ 60,00  │
│ Total                                               R$ 60,00 │
│ ( ) Pix à vista                                     R$ 60,00 │
│ ( ) Cartão                                          R$ 60,00 │
│     Mensalidade sem taxa do cartão.                          │
```

Regras da maquete (todas já existem no código; a tela só passa a mostrá-las):

- **Itens agrupados por projeto**, com o mês de referência e o vencimento. Hoje o
  item chega como texto único "Projeto · Nome MM/AAAA".
- **Pix à vista**: o total. É o lote consolidado no Asaas, como hoje.
- **Pix parcelado**: o calendário de `installmentSchedule`. O centavo que sobra vai
  na 1ª parcela, e as datas são as do dia escolhido (5, 10, 15 ou 20). A linha
  mostra o total para o cliente não precisar somar.
- **Cartão**: taxa só no avulso (`applyCardFee`/`grossUp`), mensalidade cheia.
  A prévia das parcelas é **sem juros**, porque os juros quem calcula é o Mercado
  Pago e o código não tem essa tabela. Não vou inventar esse valor (ver §5).

## 4. O que muda no código

### Página do cliente
1. `publicClientLink` (`clientLinks/checkout.ts`) devolve cada item com `projectName`,
   `label`, `period`, `dueDate` e `kind`, separados em vez de concatenados, e um
   bloco `options` calculado no servidor: `pix` (total), `pixInstallments` (prévias
   de 2x até o máximo) e `card` (`feeCents`, `totalCents`, prévia por parcela).
   A tela só exibe o que recebe; não faz conta.
2. `ClientLinkPaymentPage.tsx`: lista agrupada por projeto, total, e as três
   opções acima como radio com valor ao lado. Hoje são três botões sem valor.

### Divergência a corrigir: cartão no link do cliente não cobra a taxa
- A Loja repassa a taxa (`applyCardFee`) e limita a 6x. O link do cliente
  (`createClientLinkCheckout`) manda os valores cheios ao Mercado Pago, com até
  **12x** e **sem taxa**. A proposta é usar a mesma regra da Loja (taxa só nos
  itens avulsos, até 6x), com a taxa como linha própria no checkout.
  **Precisa da sua decisão**, porque muda o valor que o cliente paga no cartão.

### Pix parcelado com mensalidade junto
- Hoje o Pix parcelado só aparece se **todos** os itens forem etapas do mesmo
  projeto. Com a mensalidade junto, a opção some.
- Proposta: parcelar só as etapas e somar a mensalidade à 1ª parcela. A tela
  mostra isso ("1ª parcela inclui a mensalidade de dezembro").
  Alternativa: manter como está. **Decisão sua.** Não está na maquete acima: lá
  o 6x é só ilustrativo do total.

### Painel ("Montar cobrança", `NewClientLink.tsx`)
- Mostrar cada item com **nome, mês, vencimento e valor**, como hoje, mais um
  rodapé "**Não entram aqui:**" que lista as cobranças do cliente que estão em
  outro link aberto ou já emitidas (com o motivo e onde revogar). Isso responde
  ao "cadê o outro item?". Requer `listCandidates` devolver também os excluídos,
  com o motivo.
- **Prévia do que o cliente vai ver** antes de "Gerar link": o mesmo bloco de
  opções (Pix à vista, Pix em Nx, cartão com taxa), vindo do mesmo cálculo do
  servidor.
- Sugestão de cadastro (opcional): quando a hospedagem leva serviços que o
  cliente percebe como separados, cadastrar o extra como serviço adicional
  (`client_services`), que vira uma linha própria com valor próprio. Não é preciso
  mudar o schema.

### Fora do escopo
- Juros reais do cartão: a API de parcelas do Mercado Pago
  (`/v1/payment_methods/installments`) pode simular, mas é uma integração nova.
  Só se você quiser.
- Mensagem do WhatsApp/e-mail: já lista item por item com o total.

## 5. Perguntas para decidir antes de implementar

1. Aprovar **um pagamento só** com a tela da §3?
2. O link do cliente passa a **repassar a taxa do cartão** como a Loja, até 6x?
3. **Pix parcelado com mensalidade**: a mensalidade entra na 1ª parcela, ou fica
   como hoje (sem parcelamento quando há mensalidade)?
4. O Rafael tinha mesmo outra cobrança em aberto? Se sim, qual? Isso confirma
   se o rodapé "Não entram aqui" resolve o caso.

## 6. Validação prevista (depois de aprovado)
- Testes unitários: prévia de opções (Pix 6x = 118,35 + 5 × 118,33 para R$ 710;
  cartão = 684,07 + 60,00 com 4,98%), itens excluídos com o motivo.
- Teste do componente `ClientLinkPaymentPage` (itens, total, opções).
- `visual-qa-playwright` na página `/pagar/:token` em celular e desktop.
