---
name: tenka-frontend
description: >-
  Direção visual, posicionamento, textos e peças prontas do front-end da Tenka. Use SEMPRE antes de criar, mudar,
  revisar ou planejar qualquer coisa que uma pessoa vê na Tenka: página, seção, botão, menu, rodapé, preço, loja, tela
  de pagamento, texto, título, cor, imagem, animação, objeto 3D, versão de celular. Vale também para pedidos informais
  que não dizem "design" nem "front-end", como "deixa essa parte mais bonita", "ficou vazio", "muda essa frase",
  "coloca um depoimento ali" ou "cria uma página para clínicas", e para o visual do painel interno. Não use para API,
  banco, cobrança, deploy ou teste que não mudam o que aparece na tela.
---

# Front-end da Tenka

A Tenka quer ser reconhecida como a **"Porsche da tecnologia"**: engenharia que se percebe no acabamento, sem alarde.
Quem entra precisa **sentir a transformação**, não só ver imagens dela.

O que o operador pedir hoje vence esta skill. O código vence o que estiver escrito aqui: se divergirem, siga o código e
corrija a skill no mesmo commit.

## 1. Descubra onde você está

| O que muda | Visual | Leia |
|---|---|---|
| Site, loja, link de pagamento, privacidade | Direção nova, `frontend/src/nova/` | este arquivo; [pecas.md](references/pecas.md) antes de escrever código |
| Texto, título, oferta, página ou seção nova | idem | também [direcao.md](references/direcao.md) |
| Cena ou objeto 3D | idem | também `docs/nova-experiencia/ARQUITETURA.md` |
| Painel interno (`/painel`) | Próprio: menu escuro, área clara, de trabalho | só a seção "Painel" abaixo |

As páginas antigas (`HomePage`, `GamesPage`, `MultimidiaPage`, `DesenvolvimentoPage`, `SobrePage` e outras em `src/pages`,
mais `components/hero` e `tabloid/`) são o visual aposentado. O operador não quer mais que o cliente o veja: não copie
nada dali. Só a loja e o pagamento ainda usam a estrutura `tf-`/`lj-`, coberta pela "pele nova" de `store/store.css`.

## 2. Decida antes de codar

Escreva em até quatro linhas, para você mesmo:
1. **Quem chega aqui e o que quer resolver?** Em geral, dono de pequeno ou médio negócio, sem vocabulário técnico.
2. **Qual frase a pessoa leva embora?** Uma por seção.
3. **O que ela faz com a mão?** Arrastar, escolher, ligar. Uma interação que prova a frase; se não provar nada, não ponha.
4. **Que peça existente resolve?** Procure em `pecas.md` e em `Projetos/DOSSIE-MODULOS.md` antes de criar.

Se a seção serviria igual para outra empresa trocando o logo, refaça a ideia antes do código.

## 3. Regras que não mudam

**Forma**
- Cor só pelas variáveis: `--nv-fundo`, `--nv-texto`, `--nv-suave`, `--nv-superficie`, `--nv-linha`, `--nv-cor` (a da divisão, em
  área) e `--nv-tinta` (a versão legível, em texto, traço e foco). Cada página tem a cor de **uma** divisão.
- Uma família, Hanken Grotesk: título em 800, apertado e curto; corpo em 400, até 46 caracteres por linha.
- Hierarquia por tamanho e espaço vazio. Linha fina separa itens; caixa só quando algo é mesmo um objeto à parte.
- Um momento forte por página, em geral o 3D da abertura. O resto fica quieto.
- Projetos reais, gravações e objetos próprios. Nada de banco de imagem nem figura humana em 3D.

**Não use** (é o que faz uma página parecer gerada): etiqueta em maiúsculas sobre o título, números 01/02/03 em lista que não é
sequência, grade de cartões iguais com ícone, degradê decorativo, vidro fosco, sombra cinza em tudo, seta no texto do botão,
seção que surge subindo ao rolar, emoji como ícone.

**Texto**
- Português simples, frase curta, benefício antes da técnica. Botão diz o que acontece: "Conversar sobre meu negócio".
- Nada inventado: número, cliente, depoimento, prêmio, prazo ou resultado só com fonte no repositório ou dita pelo operador.
  Faltou prova? Mostre o projeto ou diga ao operador o que falta. Exemplo ilustrativo é apresentado como exemplo.

**Preço**
- Preço de site aparece **sempre** com `<Planos />`: abre em Mensalidade e permite trocar para Pagamento único.
- Valor nunca é digitado: vem de `pricing/plans.ts` e das frases prontas em `nova/parcelas.ts`.
- Mudar preço exige também uma migração em `backend/migrations`, porque a loja cobra pelo banco.

**Desempenho e acesso**
- `three` só dentro de `nova/cena/`; o layout fala com a cena por `contrato.ts`. Imagem estática primeiro, 3D depois.
- O que se arrasta também funciona por teclado e toque. Alvo de 44 px, foco visível, `prefers-reduced-motion` respeitado.
- Biblioteca nova só com aprovação do operador.

`frontend/src/nova/regras.test.ts` confere sozinho parte disto. Se ele falhar, corrija o código, não o teste.

## 4. Confira antes de dizer que está pronto

1. `npx tsc -b`, os testes da área e `npx vitest run src/nova src/seo`.
2. Abra a página de verdade em **390 px e 1366 px** e olhe a captura: sem rolagem lateral, nada coberto pelo botão do WhatsApp,
   um só `h1`, texto legível. Teste a interação com mouse e teclado.
3. Critique a captura como o operador faria: dá para entender em 5 segundos? O que pode sair? Tire, e olhe de novo.
4. Página nova: rota em `NovaRotas.tsx`, título e descrição em `seo/`, link de algum lugar. Sem isso o Google não a encontra.
5. Diga o que não conferiu. Não envie o formulário de contato em teste: ele grava no sistema real.

## Painel

Na Gestão V2 (padrão; `VITE_GESTAO_V2=false` traz o anterior), todas as telas usam a identidade de Hoje: Hanken Grotesk, superfície clara, menu escuro, verde como cor de ação.
- Cor só pelas variáveis `--panel-*` (definidas em `styles/gestao.css`); gavetas e modais em `gestao-surfaces.css`.
- `gestao-acabamento.css` é o que tira o visual antigo de `panel.css`. Classe nova com cor clara fixa, maiúscula espaçada ou texto
  abaixo de 12px precisa entrar nele, senão aparece errada no fundo claro.
- Tela nova só quando o trabalho é próprio e frequente. Parente de outra vira aba (`tabs` em `layouts/panelNav.ts`); o que se ajusta uma
  vez vai para Configurações; preferência pessoal, para Meu perfil. O operador pediu menos telas.
- Lista primeiro. Gaveta para criar e editar, modal curto só para confirmar. No celular, tabela vira ficha ou rola com a primeira coluna fixa.

Com a flag desligada, vale o painel anterior, escuro. Siga `styles/panel.css` e as peças de `features/panel`
(`PanelOverlay`, `ConfirmDialog`, `ToastContext`), leia `docs/PAINEL.md` e copie o padrão da tela vizinha. Prioridade: achar
rápido, poucos cliques, tela enxuta, todos os estados (vazio, carregando, erro, sucesso).

## Outras skills

Esta decide **o que é a Tenka**; as demais ajudam na execução e perdem em caso de conflito. `impeccable-design-polish` para a crítica
final, `emilkowalski-motion` para uma interação, `seo-aquisicao-de-sites` para página que precisa ser achada no Google. Chame uma
quando houver motivo, não todas.

## Quando o operador corrigir algo

Se a correção vale para as próximas vezes, registre-a aqui ou em `direcao.md` no mesmo commit, em uma linha e com o motivo.
