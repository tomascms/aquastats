# Estado atual (29/12/2026, versão 1.2.0)

## Em produção

| Parte | Onde |
|---|---|
| API | Vercel `aquastats-api` (`fra1`), função Python |
| Site | Worker Cloudflare `aquastats-web` (`aquastats.net`) |
| Worker de IA | Worker Cloudflare `aquastats-ai`: leitura de PDFs (Workers AI) e crons |
| Base de dados | Neon `polished-fog-70080186`, branch `production`, migrações até à 021 (versão 1.2.0) |
| Crons | No `aquastats-ai`, em UTC: API acordada (de 5 em 5 min), backup (02:00), retenção (03:00), treino do modelo (03:30) |

A versão publicada de cada parte é a do último *Deploy* no GitHub Actions; cada execução regista o commit.

A API corre com as roles `aquastats_api` e `aquastats_auth`, com a RLS ativa e sem BYPASSRLS. A role antiga
`aquastats_app` já não existe, e a password de `neondb_owner` foi rodada a 21/10. Custo: 0 € (Vercel Hobby e planos
gratuitos da Cloudflare e da Neon).

## Como operar

Tudo em [`runbooks.md`](runbooks.md). Resumo:

- **Publicar:** Actions → Deploy → Run workflow em `main`, com **Publicar** marcado (o arranque manual é a
  aprovação do dono). Só arranca com o CI verde, publica só as partes que mudaram (API, site, Worker de IA) e
  verifica cada uma no fim. O deploy a partir do PC fica como alternativa (secção "Deploy manual").
- **Depois de cada deploy:** a lista de 5 minutos em "Monitorização e alertas" (health, logs sem 5xx nem
  `aquastats.client_error` novos).
- **Retenção:** ensaio sem efeitos com `?dry=1` (ver runbook); os resultados de cada dia ficam nos logs da API.
- **Reverter, restaurar, migrar:** secções "Reversão", "Restauro (PITR)" e "Migrações" do runbook.

## Por decisão do dono

- Sem alertas automáticos pagos; a vigilância é manual, pelos logs.
- Orçamento 0 €; qualquer custo novo para e pergunta primeiro.
- Produção só com "autorizo" explícito.
- Sem *Environment* com revisor no GitHub (o plano gratuito não o tem em repositórios privados): o arranque manual do
  workflow é a aprovação.
- PR do Dependabot da web (#48) fechado: o `@opennextjs/cloudflare` ≥ 1.20.10 traz um `glob` vulnerável; o
  Dependabot volta a propor quando houver correção.
- Orçamentos de $0 no GitHub (Actions, Codespaces, Packages, Git LFS, IA) com uso bloqueado: nunca há cobrança;
  se os 3 000 min grátis do Actions acabarem, o CI para até ao mês seguinte.

## Passos do dono

Os passos ainda por fazer estão marcados no [`runbooks.md`](runbooks.md) com "PASSO DO DONO".

## Trabalho futuro

Lista completa em [`roadmap.md`](roadmap.md) ("Melhorias futuras"). Fora deste fecho: revisão jurídica dos textos
RGPD, revisão metodológica por um treinador de alto nível ou pela FPN, piloto com clubes reais, alertas pagos,
inglês e espanhol, integrações (Garmin, Apple, FORM).
