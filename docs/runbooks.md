# Runbooks

Comandos oficiais apenas (sem scripts de deploy próprios). Projeto GCP `gen-lang-client-0997549665`, serviço
`aquastats-api` (`europe-west3`), Worker `aquastats-web`, Neon `polished-fog-70080186` (branch `production`).
Qualquer passo em produção só com autorização explícita do dono.

## Objetivos

| Objetivo | Valor | Como se cumpre |
|---|---|---|
| RPO (perda máxima de dados) | 24 h | branch Neon diária `backup-AAAAMMDD`, guardada 7 dias; entre backups, PITR de 6 h |
| RTO (tempo até voltar) | 4 h em horário de treino | restauro por branch (secção Restauro) + nova revisão Cloud Run |
| SLO de disponibilidade | 99 % mensal em `/entrar` e `/api/v1/health` | 2 monitores UptimeRobot de 5 min (secção Monitorização) |

Severidade:

| Nível | Critério | Resposta |
|---|---|---|
| S1 | Site ou API em baixo, dados de outra equipa visíveis, suspeita de violação de dados | Já, a qualquer hora; reverter e seguir "Violação de dados" |
| S2 | Função principal avariada (cronometragem, login) para uma parte dos utilizadores | No próprio dia |
| S3 | Defeito com alternativa, lentidão pontual | Na semana seguinte |

## Deploy pelo GitHub (caminho principal)

O workflow [`deploy.yml`](../.github/workflows/deploy.yml) chama os comandos oficiais diretamente (`opennextjs-cloudflare`,
`wrangler`, `gcloud`), sem scripts próprios. **Só arranca à mão, e esse clique é a aprovação do dono:** no GitHub
Free, um repositório privado não tem *Environments* nem *required reviewers* (só em repositórios públicos ou no
GitHub Enterprise). Só quem tem escrita no repositório pode arrancá-lo, e o GCP só aceita este workflow, em `main`,
arrancado à mão.

1. Fazer merge do PR em `main` e esperar pelo CI verde. Se o CI não estiver verde, o workflow recusa publicar.
2. Se o merge trouxer uma migração, aplicá-la primeiro (ver [Migrações](#migrações)).
3. Abrir **Actions → Deploy → Run workflow** em `main`, marcar **Publicar em produção** e carregar em **Run
   workflow**. Pelo terminal: `gh workflow run deploy.yml -f publicar=true`. Para publicar as três partes, mesmo as
   que não mudaram, marcar também **tudo** (`-f tudo=true`).
4. O workflow publica só as partes que mudaram desde a última publicação com sucesso (API, site, Worker de IA). A
   API vai primeiro; o site só avança se a API não falhar.
5. Cada parte é verificada no fim: a revisão do Cloud Run com 100 % do tráfego tem a etiqueta `commit-sha` deste
   commit; a versão do Worker com 100 % do tráfego tem a *tag* com os 12 primeiros caracteres do commit;
   `https://aquastats.net/api/v1/health` devolve `aquastats-api`; `/entrar`
   devolve 200. Se alguma verificação falhar, o job falha e o resumo da execução diz como reverter.
6. No fim, confirmar no site: login, criar treino, cronometrar, competições.

**Ensaio** (não publica nada): o mesmo **Run workflow** sem marcar **Publicar**, ou `gh workflow run deploy.yml`.
Faz o build do site com `opennextjs-cloudflare build`, `deploy --dry-run` do site e do Worker de IA, e o
`docker build` da imagem da API. Também corre sozinho em cada PR que mexa no `deploy.yml`.

### Configuração (uma vez, pelo dono)

Nenhum valor secreto entra no repositório nem no chat. Cada passo na conta do dono é feito por ele, ou por mim com
`gcloud` só depois de ele escrever "autorizo" para esse passo.

**1. GCP: Workload Identity Federation e conta de serviço** (sem chaves; custo 0 €). Num terminal com `gcloud`:

```bash
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com --project gen-lang-client-0997549665
gcloud iam workload-identity-pools create github --location global --display-name "GitHub Actions" --project gen-lang-client-0997549665
gcloud iam workload-identity-pools providers create-oidc aquastats-privado --location global --workload-identity-pool github --issuer-uri https://token.actions.githubusercontent.com --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" --attribute-condition "assertion.workflow_ref == 'tomascms/aquastats-privado/.github/workflows/deploy.yml@refs/heads/main' && assertion.event_name == 'workflow_dispatch'" --project gen-lang-client-0997549665
gcloud iam service-accounts create github-deploy --display-name "Deploy pelo GitHub" --project gen-lang-client-0997549665
gcloud projects add-iam-policy-binding gen-lang-client-0997549665 --member serviceAccount:github-deploy@gen-lang-client-0997549665.iam.gserviceaccount.com --role roles/run.sourceDeveloper --condition None
gcloud projects add-iam-policy-binding gen-lang-client-0997549665 --member serviceAccount:github-deploy@gen-lang-client-0997549665.iam.gserviceaccount.com --role roles/serviceusage.serviceUsageConsumer --condition None
gcloud iam service-accounts add-iam-policy-binding aquastats-api@gen-lang-client-0997549665.iam.gserviceaccount.com --member serviceAccount:github-deploy@gen-lang-client-0997549665.iam.gserviceaccount.com --role roles/iam.serviceAccountUser --project gen-lang-client-0997549665
gcloud iam service-accounts add-iam-policy-binding github-deploy@gen-lang-client-0997549665.iam.gserviceaccount.com --role roles/iam.workloadIdentityUser --member "principalSet://iam.googleapis.com/projects/445938662978/locations/global/workloadIdentityPools/github/attribute.repository/tomascms/aquastats-privado" --project gen-lang-client-0997549665
```

**PASSO DO DONO (não executado) — OP-11:** restringir o fornecedor também ao id numérico do repositório (impede
que um repositório recriado com o mesmo nome herde o acesso). Obter o id com `gh api repos/tomascms/aquastats-privado --jq .id`
e, com "autorizo", acrescentar `&& assertion.repository_id == '<id do repositório>'` ao `--attribute-condition`
do comando `providers create-oidc` acima; num fornecedor já criado, o mesmo valor com `providers update-oidc`.
Depois, correr o workflow de deploy uma vez para confirmar que a autenticação continua a passar.

Papéis mínimos de deploy a partir do código: Cloud Run Source Developer e Service Usage Consumer no projeto, e
Service Account User só na conta de serviço da API (`aquastats-api@…`). Também Service Account User na conta de build
(`445938662978-compute@developer.gserviceaccount.com`), sem o qual o `gcloud run deploy --source` falha com
`PERMISSION_DENIED` (acrescentado a 21/10). O build usa a conta do Cloud Build que já
hoje faz os deploys. O pool e a conta de serviço já estão escritos no `deploy.yml`. Se o nome de algum mudar, o
`deploy.yml` tem de mudar também.

**2. Cloudflare: token com permissão mínima.** Painel → *Manage Account* → *Account API Tokens* → *Create Token* →
*Custom token*: *Account* → *Workers Scripts* → *Edit*. Se o painel deixar, limitar o token aos Workers
`aquastats-web` e `aquastats-ai`. Não precisa de *Workers Routes*, porque os domínios `aquastats.net` e
`www.aquastats.net` já estão ligados e o deploy não os altera. Copiar o valor do token só para o passo 3.

**Sem o token** (por exemplo, se for revogado): o workflow publica só a API e avisa que o site e o Worker de IA
ficam por publicar; esses saem do PC (ver [Deploy manual](#deploy-manual-alternativa-a-partir-do-pc)). Se um dia o
token for guardado, a primeira publicação pelo GitHub deve marcar **tudo**, porque o workflow só compara com a última
publicação feita por ele.

**3. GitHub: segredo e variável** (Settings → Secrets and variables → Actions):

- *Secrets* → *New repository secret* → `CLOUDFLARE_API_TOKEN` = o token do passo 2.
- *Variables* → *New repository variable* → `CLOUDFLARE_ACCOUNT_ID` = o *Account ID* (painel da Cloudflare,
  página do Worker, lado direito). Não é secreto.

Num repositório privado do GitHub Free, os segredos são do repositório e não de um *Environment*. Só os workflows
deste repositório os leem, e nunca os PRs de *forks* nem do Dependabot.

**4. Primeiro deploy:** fazer um ensaio (`gh workflow run deploy.yml`) e depois publicar com **tudo**
(`gh workflow run deploy.yml -f publicar=true -f tudo=true`). Sem uma publicação anterior, o workflow publica as três
partes.

Se um dia o repositório passar para um plano com *required reviewers* em repositórios privados, basta acrescentar
`environment: production` aos jobs `api`, `web` e `ai` e criar esse Environment com o dono como revisor.

## Deploy manual (alternativa, a partir do PC)

```bash
# API, a partir de apps/api (a revisão nova só recebe tráfego se arrancar)
gcloud run deploy aquastats-api --source . --region europe-west3 --project gen-lang-client-0997549665 --quiet
# Site, a partir de apps/web
npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy
# Worker de IA, a partir de apps/ai-worker
../web/node_modules/.bin/wrangler deploy
```

Se um antivírus intercetar o TLS no PC, `NODE_EXTRA_CA_CERTS` tem de apontar para o certificado dele antes dos
comandos. O deploy pelo GitHub não tem este problema.

Turnstile (login e registo): criar o widget no painel da Cloudflare (Turnstile → Add widget, domínio
`aquastats.net`) e, a partir de `apps/web`, `npx wrangler secret put TURNSTILE_SECRET_KEY` e
`npx wrangler secret put TURNSTILE_SITE_KEY`. Fica ativo no pedido seguinte, sem novo deploy. Em produção a falta do
segredo recusa o login e o registo (503, falha fechada): apagá-lo **não** desliga a verificação; desligá-la exige
uma alteração de código e novo deploy.

Antes de cada deploy, confirmar:

- Web: os segredos `TURNSTILE_SECRET_KEY` e `TURNSTILE_SITE_KEY` existem no Worker (`npx wrangler secret list`).
- API: `COACH_REQUEST_EMAIL` está definida no Cloud Run (`gcloud run services describe`); sem ela os pedidos de conta
  de treinador falham com 503.

Custo 0 €: Cloud Run com `min-instances` 0 e no máximo 3 instâncias, CPU só durante pedidos; Neon suspende o compute
quando parado (0,25–2 CU); orçamento GCP "aquastats 0 EUR" de 1 € com alertas por email a 1 %, 50 %, 100 % e
previsão de 100 % (`gcloud billing budgets list --billing-account=01072B-666958-EE03A3`).

Antes: CI verde, `npx tsc --noEmit`, `npm run lint`, `npm test`, `pytest` (com Postgres), build OpenNext.
Depois: `https://aquastats.net/api/v1/health` → `aquastats-api`; login, criar
treino, cronometrar, competições.

## Reversão

Reverter a API e o site **juntos**: as rotas do responsável mudaram (`GET/POST /auth/guardian/{token}` passou a
`POST /auth/guardian/view|decide`), e com só um dos lados revertido a página do responsável deixa de funcionar.

```bash
gcloud run revisions list --service aquastats-api --region europe-west3 --project gen-lang-client-0997549665
gcloud run services update-traffic aquastats-api --to-revisions <REVISÃO_ANTERIOR>=100 --region europe-west3 --project gen-lang-client-0997549665
cd apps/web && npx wrangler deployments list && npx wrangler rollback
cd apps/ai-worker && ../web/node_modules/.bin/wrangler rollback
```

Depois de uma reversão com `--to-revisions`, o tráfego fica preso a essa revisão e os deploys seguintes não recebem
tráfego (a verificação do workflow falha). Para voltar ao normal: `gcloud run services update-traffic aquastats-api
--to-latest --region europe-west3 --project gen-lang-client-0997549665`.

Modelo de previsão: `npx wrangler secret put ML_CHAMPION` com `atual` (reverte já, sem rebuild); `ML_SHADOW=off`
para parar o desafiante.

## Migrações

1. Ensaiar na branch `staging-hardening` (só esquema): as instruções da migração numa transação.
2. Anotar a hora (ponto de restauro; PITR do plano gratuito = 6 h).
3. Aplicar na produção, numa transação, como `neondb_owner`; registar em `schema_migrations`.
4. Verificar no catálogo (roles, políticas, colunas).

A migração 017 (RGPD) tem de ser aplicada **antes** do deploy da API que a usa: o modelo `User` lê
`terms_version`, `terms_accepted_at` e `inactivity_notice_at`, e sem essas colunas qualquer login falha.

### Migração 018 — PASSO DO DONO (não executado)

`apps/api/db/migrations/018_privacy_rls.sql` só foi testada em Postgres local. Com "autorizo" do dono:

1. Seguir os passos 1–4 acima com a 018 na produção (`br-broad-bread-b1xob6r8`), **antes** do deploy da API:
   o modelo `User` lê `health_consent_version`/`health_consent_at` e o `Athlete` lê `retention_notice_at`; sem
   essas colunas o login e as fichas falham.
   Começar a transação com `SET LOCAL lock_timeout = '5s';`: o `ALTER TABLE users/athletes` pede um lock exclusivo
   breve e, sem limite, fica em fila atrás de uma transação longa a bloquear logins. Se der timeout, repetir mais tarde.
   Fazer o deploy do site logo a seguir ao da API (a página antiga do responsável usa rotas que deixam de existir).
2. Verificar no catálogo: as três colunas novas; `has_table_privilege('aquastats_api', 'audit_logs', 'DELETE')`
   = false; `has_column_privilege('aquastats_auth', 'audit_logs', 'ip_address', 'UPDATE')` = true;
   `has_table_privilege('aquastats_api', 'users', 'UPDATE')` = false; `pg_indexes` tem `athletes_user_idx`,
   `audit_logs_user_idx`, `meet_entries_athlete_idx`, `goals_athlete_idx` e já não tem `time_logs_workout_idx`;
   `pg_policies` de `team_members_team` e `prediction_ledger_team` com o `WITH CHECK` novo, e
   `team_members_coach_update`/`team_members_coach_delete` com `permissive = 'RESTRICTIVE'` (T21).
   A 018 só apaga `time_logs_workout_idx` se existir o índice único `(workout_id, block_id, athlete_id, rep_number)`;
   confirmar antes: `select indexdef from pg_indexes where tablename = 'time_logs' and indexdef like 'CREATE UNIQUE%'`
   mostra essas 4 colunas por esta ordem. Se não mostrar, o índice fica (e a verificação acima falha só nesse ponto).
   Os 4 índices são `CREATE INDEX` simples, sem `CONCURRENTLY` (não corre dentro de uma transação): as tabelas são
   pequenas e o lock de escrita dura segundos; o `lock_timeout = '5s'` acima também os cobre.
3. Depois, deploy da API e do site (a página do responsável passa a usar `POST /auth/guardian/view|decide`).
4. No site: `/api/v1/auth/me` traz `healthConsent`; um nadador ≥ 13 vê a caixa de autorização nas definições,
   marca-a e regista bem-estar; desmarca → "Retirar e apagar".

Efeito para quem já usa: atletas com conta e ≥ 13 anos deixam de poder registar sono/RPE/recuperação/FC até
marcarem a caixa (o que já existe não é apagado); atletas sem data de nascimento conhecida ficam bloqueados até
ela ser indicada.

Limite conhecido: o link do responsável traz o token no caminho (`/responsavel/<token>`), por isso o token aparece nos
registos de pedidos da edge. Passá-lo para um `#fragmento` (que o browser não envia) muda a página e os emails; fica
para quando se mexer nessa página. O token expira e só dá acesso à decisão desse atleta.

## Retenção (contas inativas há 3 anos)

`POST /api/v1/auth/internal/retention` avisa por email as contas a 30 dias de fazer 3 anos sem uso e apaga, pelo
fluxo de eliminar conta, as avisadas há 30 dias que não voltaram a entrar. Um treinador com atletas na equipa não
é apagado (fica no registo como `retention: account ... kept`) e volta a ser tentado 30 dias depois, não todos os dias.
Uma conta sem email nunca é avisada, por isso nunca é apagada por esta regra: são contas geridas pelo treinador, que
seguem o ciclo de vida da equipa (apagadas com o atleta ou a equipa), não a inatividade [confirmar]. Sem `CRON_SECRET` (≥ 32 caracteres) o endpoint
responde 404. Corre uma vez por dia no Cloud Scheduler (3 jobs grátis por conta de faturação):

```bash
# Segredo novo na API (não fica no repositório)
gcloud run services update aquastats-api --region europe-west3 --project gen-lang-client-0997549665 --update-env-vars CRON_SECRET=<segredo>
# Job diário às 04:00 de Lisboa, direto ao Cloud Run (o Origin passa o CSRF; x-edge-auth passa a guarda da edge)
gcloud scheduler jobs create http aquastats-retencao --location europe-west3 --project gen-lang-client-0997549665 \
  --schedule "0 4 * * *" --time-zone "Europe/Lisbon" --http-method POST \
  --uri "https://<URL do Cloud Run>/api/v1/auth/internal/retention" \
  --headers "x-cron-key=<segredo>,x-edge-auth=<EDGE_AUTH_TOKEN>,Origin=https://aquastats.net"
# Ensaio sem efeitos: o mesmo pedido com ?dry=1 devolve as contas que avisaria/apagaria (ids) e não grava nada
# Correr já, e ver o resultado ({"reactivated", "warned", "deleted", "skipped", "athletesWarned",
# "athletesDeleted", "technical": {...}}) nos logs. Também avisa o dono da equipa e apaga atletas sem conta
# 3 anos inativos, e limpa tokens expirados e IPs do registo de atividade com mais de 30 dias.
gcloud scheduler jobs run aquastats-retencao --location europe-west3 --project gen-lang-client-0997549665
```

## Branch diária de backup — PASSO DO DONO (não executado)

`POST /api/v1/auth/internal/backup-branch` (404 sem `x-cron-key` válido ou sem configuração) cria na Neon a branch
`backup-AAAAMMDD` a partir da produção, **sem compute** (0 CU) e com expiração a 7 dias. Falha da Neon → 502 só com
o código. Nada disto foi executado. Com "autorizo" do dono:

1. Criar uma chave da API Neon com o **menor âmbito disponível** e guardá-la no Secret Manager como `NEON_API_KEY`
   (nunca no repositório); na revisão Cloud Run, `NEON_API_KEY` (do Secret Manager), `NEON_PROJECT_ID=<id do projeto Neon>`
   e `NEON_BACKUP_PARENT=br-broad-bread-b1xob6r8`.
2. Confirmar na consola Neon o limite de branches do plano gratuito (produção + staging + 7 backups). Se não couber,
   baixar `KEEP_DAYS` em `apps/api/src/app/domain/backup.py` para 5.
   Antes de ativar o job do Scheduler (passo 3), contar as branches que já existem no projeto (limite do Free: 10,
   incluindo branches de desenvolvimento). Sem folga, o job responde 502 todos os dias.
3. Cloud Scheduler diário às 03:00 de Lisboa (igual ao job de retenção; o Origin passa o CSRF):

```bash
gcloud scheduler jobs create http aquastats-backup --location europe-west3 --project gen-lang-client-0997549665 \
  --schedule "0 3 * * *" --time-zone "Europe/Lisbon" --http-method POST \
  --uri "https://<URL do Cloud Run>/api/v1/auth/internal/backup-branch" \
  --headers "x-cron-key=<CRON_SECRET>,x-edge-auth=<EDGE_AUTH_TOKEN>,Origin=https://aquastats.net"
```

4. No dia seguinte, confirmar na consola Neon que `backup-AAAAMMDD` existe e expira em 7 dias.

## Restauro (PITR)

Consola Neon → *Branches* → *New branch* → *Branch data and schema from a past point in time* → parent
`production`, hora anterior ao incidente → verificar os dados na branch nova → se estiverem certos, *Reset from
parent* ou apontar a API para a branch restaurada (nova revisão Cloud Run com o `DATABASE_URL` dessa branch).
Ensaio (09/10/2026, branch `staging-hardening`, dados sintéticos):

- Às 11:01:30Z foi inserida uma linha de teste em `organizations`, e às 11:01:38Z foi apagada.
- Às 12:39:56Z foi pedida, na consola, uma branch do *parent* `staging-hardening` no instante 11:01:35Z
  (`br-fragrant-star-b10idiu7`, auto-apagada em 1 dia).
- **Resultado: a linha voltou com o mesmo id e a mesma `created_at`; no *parent* continua apagada (0 linhas).**
- A branch ficou pronta em menos de 10 s. Os dados foram verificados por SQL às 12:40:44Z, 48 s depois do pedido,
  incluindo a consulta manual.
- O seletor da consola usa a hora local (Europe/Lisbon, UTC+1) e aceita segundos.
- Limite: o PITR gratuito cobre 6 h. Uma reversão tem de ser decidida dentro dessa janela.

Para além das 6 h (até 7 dias): consola Neon → *Branches* → `backup-AAAAMMDD` (sem compute; criar um endpoint de
leitura/escrita nela) → verificar os dados → se estiverem certos, apontar a API para essa branch (nova revisão Cloud Run
com o `DATABASE_URL` dela) ou copiar só as linhas necessárias. RPO e RTO em "Objetivos".

## Manutenção anual

- **Tempos-base World Aquatics** (`BASE` em `apps/web/src/lib/rankings.ts`): os de piscina longa (50 m) valem até
  31/12; os de piscina curta (25 m) até 31/08. Em **janeiro** (50 m) e em **setembro** (25 m), copiar os valores do
  documento oficial "Points - Base Times" do ano novo, atualizar o comentário com as datas de validade e correr os testes
  do web. Sem isto, os pontos continuam a ser calculados com a tabela antiga.

## Incidentes

| Sinal | Primeiro passo |
|---|---|
| 5xx nos logs `aquastats.request` (`status >= 500`) | Ver o `requestId` nos logs; se começou com um deploy, reverter |
| Dados de outra equipa visíveis | Reverter já a revisão; rodar `SESSION_SECRET`; rever logs de acesso; avisar os afetados |
| Erros de BD em todos os pedidos | Neon em baixo ou sem compute: consola Neon → estado do endpoint (`/health/ready` só responde com `x-edge-auth`, não é público) |
| Cronometragem lenta | Logs: `PUT /times` ms; muitos snapshots em paralelo → mais instâncias (`--max-instances`) |
| Fuga de segredo | Rodar no fornecedor, atualizar o segredo, nova revisão, revogar o antigo; correr gitleaks |

### Violação de dados

1. Conter: reverter a revisão, rodar o segredo envolvido (tabela "Rotação de segredos").
2. Avaliar o risco para os titulares (que dados, quantos, menores?, saúde?) e anotar a hora em que se teve conhecimento.
3. Se houver risco: notificar a CNPD **até 72 h** (art. 33.º do RGPD). Risco elevado: informar os titulares sem demora
   injustificada (art. 34.º); se envolver menores, o responsável parental.
4. Avisar os clubes (responsáveis pelo tratamento) **até 48 h**.
5. Registar em `docs/legal/rascunhos/registo-violacoes.md` (só no repositório privado), mesmo sem notificação.

## Rotação de segredos

Ordem geral: gerar o novo, pô-lo onde é lido, nova revisão/deploy, verificar, revogar o antigo (assim o serviço não
corta). Os valores nunca vão para o repositório. **PASSO DO DONO (não executado)**: todas estas rotações mexem em
produção. Começar pelo Turnstile.

| Segredo | Onde se gera | Onde se põe | Ordem sem cortar | Verificar |
|---|---|---|---|---|
| `TURNSTILE_SECRET_KEY` | Painel Cloudflare → Turnstile → *Rotate secret* (aceita a antiga por algumas horas) | `npx wrangler secret put TURNSTILE_SECRET_KEY` (`apps/web`) e, se a API o lê, `--update-env-vars` no Cloud Run | Pôr o novo, depois deixar caducar o antigo | Login e registo no site passam o desafio |
| `SESSION_SECRET` | `openssl rand -base64 48` | Secret Manager / `--update-env-vars` na API; wrangler secret se o web também o usa | Invalida todas as sessões: fazer fora de horas de treino | Login novo funciona; sessões antigas pedem login |
| `EDGE_AUTH_TOKEN` | `openssl rand -base64 32` | **Os dois lados**: `npx wrangler secret put EDGE_AUTH_TOKEN` (web) e API (`--update-env-vars`) | Pôr na API e no web em seguida; entre os dois há segundos de 403 | `/api/v1/health` 200 pelo site; headers dos jobs do Scheduler atualizados |
| `CRON_SECRET` (≥ 32 car.) | `openssl rand -base64 48` | API (`--update-env-vars`) e `--headers` dos jobs `aquastats-retencao` e `aquastats-backup` (`gcloud scheduler jobs update http`) | API primeiro, depois os jobs | `gcloud scheduler jobs run ...`; sem chave certa o endpoint dá 404 |
| `AI_KEY` | Gerar um valor novo | Worker `aquastats-ai` (`wrangler secret put`) e quem o chama (`AI_WORKER_KEY` na API) | Pôr nos dois, nova revisão | Leitor de PDF funciona (logs sem `own reader failed`) |
| Gemini | Google AI Studio: nova chave, apagar a antiga | `GEMINI_API_KEY` na API | Nova revisão e só depois apagar a antiga | Leitura de provas com fallback |
| Resend | Painel Resend → *API Keys* → nova | Secret Manager / env da API | Nova revisão, depois apagar a antiga | Pedir recuperação de password e receber o email |
| Polar | Polar → definições de desenvolvedor → novo token/segredo de webhook | Env da API | Nova revisão, depois revogar o antigo | Ligação de um relógio de teste; webhook entregue |
| Chave de cifra de tokens | Gerar uma chave nova | Env da API; manter a antiga como chave de leitura até recifrar os tokens guardados | Nunca trocar sem recifrar: tokens antigos ficam ilegíveis | Um token existente lê-se; os novos escrevem-se com a nova |
| Passwords das roles (`aquastats_api`, `aquastats_auth`) | Consola Neon → *Roles* → reset password (ou `ALTER ROLE ... PASSWORD`) | `DATABASE_URL` / `AUTH_DATABASE_URL` da API | Atualizar o URL e a revisão logo a seguir ao reset (há segundos de erros de BD) | `/api/v1/health/ready` e um login |
| `NEON_API_KEY` | Consola Neon → *API keys*, menor âmbito | Secret Manager (`NEON_API_KEY`) | Nova versão do segredo, nova revisão, revogar a antiga | Correr `aquastats-backup` e ver a branch nova |

## Monitorização e alertas

Sem alertas automáticos de erros, por decisão do dono (20/10/2026). A única exceção é a disponibilidade: os emails do
UptimeRobot quando o site ou a API não respondem (abaixo, passo do dono). Os alertas do Cloud Monitoring passam a ser pagos a partir
de 01/09/2027 e o plano grátis da Cloudflare não envia emails por erros dos Workers. Tudo o que existe é gratuito e
sem prazo: logs da API no Cloud Logging (50 GiB/mês grátis) e Workers Logs da Cloudflare. A vigilância é manual:
olhar para os logs depois de cada deploy e quando um treinador se queixar.

Erros no browser: `POST /api/v1/client-errors` (sem sessão; CSRF por Origin, segredo da edge, 10 por minuto por IP
na edge e na API). Guarda só a rota (ids trocados por `:id`, sem query), a mensagem (300 car.) e o stack (2000
car.), com emails e tokens mascarados. Origem: `window` `error`/`unhandledrejection` e os ecrãs `error.tsx` /
`global-error.tsx` (a mensagem leva o `digest` do erro de servidor, que liga aos logs do Worker).

### UptimeRobot — PASSO DO DONO (não executado)

Com "autorizo": criar conta UptimeRobot (plano Free) e 2 monitores HTTP(S) de 5 min: `https://aquastats.net/entrar`
e `<URL da API>/api/v1/health`. **Nunca** `/health/ready` (acorda o Neon e gasta CU-h). Alertas por email ao dono.
O SLO está em "Objetivos".

### Artifact Registry — PASSO DO DONO (não executado)

O deploy a partir do código acumula imagens no repositório `cloud-run-source-deploy`. Com "autorizo", guardar o ficheiro
`cleanup-policy.json` (fora do repositório) e aplicar:

```json
[{"name": "manter-5-recentes", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 5}}]
```

```bash
gcloud artifacts repositories set-cleanup-policies cloud-run-source-deploy --location europe-west3 \
  --project gen-lang-client-0997549665 --policy cleanup-policy.json
```

Verificar também o bucket de fontes `run-sources-*` (consola GCP → Cloud Storage) e apagar fontes antigas à mão se crescer.

### Onde ver

- Logs da API: consola GCP → Logging → `resource.type="cloud_run_revision"
  resource.labels.service_name="aquastats-api"`.
  - Pedidos: `jsonPayload.logger="aquastats.request"`; erros do servidor com `jsonPayload.status>=500`.
  - Erros do browser: `jsonPayload.logger="aquastats.client_error"` (campos `route`, `error`, `stack`).
  - Arranques falhados: `textPayload:"Container called exit"` ou `"probe failed"`.
  - Leitor de IA: `"own reader failed"` / `"own meet reader failed"` (o `aquastats-ai` falhou; o Gemini substitui).
- Pela linha de comandos: `gcloud logging read 'jsonPayload.logger="aquastats.client_error"' --project
  gen-lang-client-0997549665 --freshness 1d --limit 20`.
- Workers: painel Cloudflare → Workers → `aquastats-web` / `aquastats-ai` → Observability (logs persistentes).
- Saúde: `https://aquastats.net/api/v1/health` → `aquastats-api`. A prontidão da BD (`/health/ready`, acorda o Neon) só responde com
  `x-edge-auth`: o site recusa-a (404), não é verificável publicamente; um pedido por minuto gastaria ~183 CU-h/mês.

### Depois de um deploy (5 min)

1. `/entrar` abre; `/api/v1/health` com 200.
2. Logs da API dos últimos 15 min sem `status>=500`, sem `Container called exit` e sem `aquastats.client_error` novos.
3. Workers Logs do `aquastats-web` sem exceções novas.

### Sintomas

| Sintoma | O que fazer |
|---|---|
| Site não abre | `npx wrangler deployments list` (a partir de `apps/web`); se começou com um deploy, `npx wrangler rollback`. Ver Workers Logs do `aquastats-web` |
| API em baixo ou 5xx | Logs `aquastats.request` com `status>=500` → `requestId` → erro. 503 em todos: consola Neon (compute, quota de CU-h). Se começou com um deploy, reverter (ver Reversão) |
| API lenta | Logs: `ms` por `path`; muitos snapshots em paralelo ou Neon a escalar. Ver instâncias no Cloud Run |
| API não arranca | Logs da revisão nova: `validate_settings`/`verify_database_role` recusam arrancar com segredos ou roles errados. Corrigir o segredo ou reverter o tráfego |
| Ecrã "Algo correu mal" | Logs `aquastats.client_error` pela `route`; com `digest`, procurar o mesmo valor nos Workers Logs do `aquastats-web` |
| Leitura de PDFs falha | Logs do `aquastats-ai`; quota do Workers AI (10 000 neurónios/dia no grátis) |
