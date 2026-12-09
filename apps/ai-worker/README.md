# Worker de IA

Cloudflare Worker que lê documentos de competição (regulamentos e listas em PDF) com Workers AI.
`POST /` com o cabeçalho `x-aquastats-key` e `{ pdf, system, schema }`: converte o PDF em Markdown e um
modelo aberto preenche o esquema. Devolve `{ markdown, data }`; a API valida cada valor contra o Markdown.

Crons (UTC, `JOBS` em `src/index.ts`): `GET /api/v1/health` de 5 em 5 min (mantém a API da Vercel quente, sem
acordar a Neon), backup diário às 02:00, retenção às 03:00 e treino do modelo da rede às 03:30. Precisam dos segredos `EDGE_AUTH_TOKEN` e `CRON_SECRET`
(os mesmos da API); sem eles o job é ignorado.

```bash
npx wrangler deploy      # a partir desta pasta; o segredo AI_KEY vai por `wrangler secret put AI_KEY`
```
