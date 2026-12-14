# Plano local — SEO Tenka Group (14/12/2026)

## Diagnóstico e fronteiras
Repositório do site: `C:\Users\Victor\Downloads\Projetos\tenka`; worktree isolada em Temp, base `master` 2b8956b. Checkout principal contém alterações alheias, preservadas. O site usa React/Vite, manifesto `frontend/src/seo/routes.ts`, conteúdo `services.ts`, plugin que gera HTML/sitemap, Vercel rewrites explícitos e catch-all SPA. GA4 já registra `contact_click` e `generate_lead` com `stored`; backend já persiste lead. Não mexer em credenciais nem configuração GA4 externa.

## Decisão
Nesta etapa: corrigir somente promessas/comunicação verificáveis nas páginas existentes de advergame, treinamento VR e contato; registrar medição existente e testar manifesto/sitemap. Não adicionar páginas. FAQ novo fica para revisão, não entra em JSON-LD até aprovado. Preço a partir de R$ 1.000 fica pendente de contexto comercial exato. Google Business Profile somente leitura (ferramenta não disponível neste subagente). O catch-all de Vercel responde 200 e HTML da home para qualquer URL inexistente (confirmado ao vivo em 14/12). Após mapear as rotas dinâmicas de `App.tsx`, substituir o catch-all global por rewrites restritos aos caminhos de painel e links transacionais; Vercel passa a devolver 404 padrão para URL desconhecida. Risco: links dinâmicos não mapeados; mitigação: teste de inventário de rotas e validação local, verificação HTTP real apenas depois da publicação autorizada.

## Contratos e responsáveis
`services.ts` alimenta página renderizada, fallback HTML, schema e `llms-full.txt`; conteúdo precisa ser coerente nos três. `routes.ts` alimenta sitemap e canonical; não editar URL sem redirect explícito. Frontend apenas; backend e serviços externos permanecem inalterados. Erro de URL desconhecida: pendência técnica separada, sem prometer 404 até validar roteamento Vercel.

## Etapas e aceite
1. Ajustar cópia local com fatos aprovados; evitar garantias de prazo/integração/resultado.
2. `npm test`, `npm run build`, inspeção dos HTMLs e sitemap gerados; conferir git diff.
3. Commit só na branch isolada. Sem push, PR, deploy ou ficha Google.
4. Registrar `resultado.json` e pendências de validação visual/navegador e canal TickTick/WhatsApp, indisponíveis neste subagente.
