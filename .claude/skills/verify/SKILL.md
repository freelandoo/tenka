---
name: verify
description: How to build, launch and drive the TENKA site (including its 3D scenes) for runtime verification.
---

# Verificação do TENKA

## Build / launch
- `npx tsc -b` — typecheck (tsc project refs).
- `npm run dev` — Vite. **Atenção:** a porta 5173 costuma estar ocupada por outro projeto local; o Vite cai para 5174+. Leia a porta no output antes de abrir o browser.
- `npm run build` — build de produção (o chunk do /games tem ~1.2MB por causa do Three.js; é lazy-loaded, warning esperado).

## Conferir no navegador
- Use o navegador do Claude, não o Playwright. Abra em 390 e 1366 px.
- Rotas principais: `/`, `/tech`, `/studios`, `/games`, `/precos`, `/loja`, `/projetos`. O visual e o que olhar estão na skill `tenka-frontend`.
- O 3D entra por cima da imagem estática em 1 a 2 s; espere cerca de 3 s antes da captura.
- Sem back-end local, loja e links de pagamento mostram o estado de indisponível. Não envie o formulário de contato: ele grava no sistema real.
