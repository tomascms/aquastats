# Runbooks

Comandos oficiais apenas (sem scripts de deploy próprios). API no projeto Vercel `aquastats-api` (região `fra1`,
plano Hobby), Workers `aquastats-web` e `aquastats-ai`, Neon `polished-fog-70080186` (branch `production`). O Google
Cloud deixou de ser usado em 11/11/2026 (fim do período grátis).
Qualquer passo em produção só com autorização explícita do dono.

## Objetivos

| Objetivo | Valor | Como se cumpre |
|---|---|---|
| RPO (perda máxima de dados) | 24 h | branch Neon diária `backup-AAAAMMDD`, guardada 7 dias; entre backups, PITR de 6 h |
| RTO (tempo até voltar) | 4 h em horário de treino | restauro por branch (secção Restauro) + novo deploy Vercel com o `DATABASE_URL` restaurado |
| SLO de disponibilidade | 99 % mensal em `/entrar` e `/api/v1/health` | 2 monitores UptimeRobot de 5 min (secção Monitorização) |

Severidade:

| Nível | Critério | Resposta |
|---|---|---|
| S1 | Site ou API em baixo, dados de outra equipa visíveis, suspeita de violação de dados | Já, a qualquer hora; reverter e seguir "Violação de dados" |
| S2 | Função principal avariada (cronometragem, login) para uma parte dos utilizadores | No próprio dia |
| S3 | Defeito com alternativa, lentidão pontual | Na semana seguinte |

## Deploy pelo GitHub (caminho principal)

O workflow [`deploy.yml`](../.github/workflows/deploy.yml) chama os comandos oficiais diretamente (`opennextjs-cloudflare`,
`wrangler`, `vercel`), sem scripts próprios. **Só arranca à mão, e esse clique é a aprovação do dono:** no GitHub
Free, um repositório privado não tem *Environments* nem *required reviewers* (só em repositórios públicos ou no
GitHub Enterprise). Só quem tem escrita no repositório pode arrancá-lo, e o token da Vercel só existe como segredo deste
repositório.

1. Fazer merge do PR em `main` e esperar pelo CI verde. Se o CI não estiver verde, o workflow recusa publicar.
2. Se o merge trouxer uma migração, aplicá-la primeiro (ver [Migrações](#migrações)).
3. Abrir **Actions → Deploy → Run workflow** em `main`, marcar **Publicar em produção** e carregar em **Run
   workflow**. Pelo terminal: `gh workflow run deploy.yml -f publicar=true`. Para publicar as três partes, mesmo as
   que não mudaram, marcar também **tudo** (`-f tudo=true`).
4. O workflow publica só as partes que mudaram desde a última publicação com sucesso (API, site, Worker de IA). A
   API vai primeiro; o site só avança se a API não falhar.
5. Cada parte é verificada no fim: o deploy da Vercel leva `commit=<sha>` nos metadados e
   `https://aquastats-api.vercel.app/api/v1/health` responde (403 "Origem não autorizada." sem o segredo da edge); a versão do Worker com 100 % do tráfego tem a *tag* com os 12 primeiros caracteres do commit;
   `https://aquastats.net/api/v1/health` devolve `aquastats-api`; `/entrar`
   devolve 200. Se alguma verificação falhar, o job falha e o resumo da execução diz como reverter.
6. No fim, confirmar no site: login, criar treino, cronometrar, competições.

**Ensaio** (não publica nada): o mesmo **Run workflow** sem marcar **Publicar**, ou `gh workflow run deploy.yml`.
Faz o build do site com `opennextjs-cloudflare build`, `deploy --dry-run` do site e do Worker de IA, e o
import da API (`python -c "import index"`) com as dependências de `requirements.txt`. Também corre sozinho em cada PR que mexa no `deploy.yml`.

### Configuração (uma vez, pelo dono)

Nenhum valor secreto entra no repositório nem no chat. Cada passo na conta do dono é feito por ele, ou por mim com
`vercel`/`wrangler` só depois de ele escrever "autorizo" para esse passo.

**1. Vercel: conta, projeto, Blob e variáveis** (plano Hobby, 0 €, uso não comercial; se os limites forem
ultrapassados a Vercel pausa o projeto, não cobra). Pelo dono, no painel da Vercel:

- Criar o projeto `aquastats-api` **sem** ligar o Git (o `vercel.json` desliga deploys por Git), *Root Directory*
  `apps/api`, região `fra1`. Ou, a partir de `apps/api`: `npx vercel@65.4.0 link`.
- *Storage* → *Create* → *Blob*, acesso **privado**, ligado ao projeto. Cria `BLOB_READ_WRITE_TOKEN` no projeto.
- *Settings* → *Environment Variables* (Production): as mesmas variáveis que a API tinha no Cloud Run
  (`DATABASE_URL` e `AUTH_DATABASE_URL` com o endpoint **pooled** da Neon, `SESSION_SECRET`, `EDGE_AUTH_TOKEN`,
  `CRON_SECRET`, `AI_WORKER_URL`, `AI_WORKER_KEY`, `GEMINI_API_KEY`, `RESEND_API_KEY`, `COACH_REQUEST_EMAIL`, Polar,
  chave de cifra de tokens, `NEON_API_KEY`/`NEON_PROJECT_ID`/`NEON_BACKUP_PARENT`, `ENVIRONMENT=production`).
- *Account Settings* → *Tokens* → token com âmbito só nesta equipa, para o passo 3.
- *Settings* → *General*: anotar *Project ID* e *Team ID* (não são secretos).

**2. Cloudflare: token com permissão mínima.** Painel → *Manage Account* → *Account API Tokens* → *Create Token* →
*Custom token*: *Account* → *Workers Scripts* → *Edit*. Se o painel deixar, limitar o token aos Workers
`aquastats-web` e `aquastats-ai`. Não precisa de *Workers Routes*, porque os domínios `aquastats.net` e
`www.aquastats.net` já estão ligados e o deploy não os altera. Copiar o valor do token só para o passo 3.
Depois, os segredos dos Workers (a partir de `apps/web` e de `apps/ai-worker`): `npx wrangler secret put
BLOB_READ_WRITE_TOKEN` no `aquastats-web` (o mesmo valor do Blob); `EDGE_AUTH_TOKEN` e `CRON_SECRET` no `aquastats-ai`
(os mesmos da API; servem os crons).

**Sem o token** (por exemplo, se for revogado): o workflow publica só a API e avisa que o site e o Worker de IA
ficam por publicar; esses saem do PC (ver [Deploy manual](#deploy-manual-alternativa-a-partir-do-pc)). Se um dia o
token for guardado, a primeira publicação pelo GitHub deve marcar **tudo**, porque o workflow só compara com a última
publicação feita por ele.

**3. GitHub: segredo e variável** (Settings → Secrets and variables → Actions):

- *Secrets* → *New repository secret* → `CLOUDFLARE_API_TOKEN` = o token do passo 2; `VERCEL_TOKEN` = o token do
  passo 1.
- *Variables* → `VERCEL_ORG_ID` = *Team ID* e `VERCEL_PROJECT_ID` = *Project ID* (passo 1).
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
# API, a partir de apps/api (o deploy só passa a produção se o build terminar)
npx vercel@65.4.0 deploy --prod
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
- API: `COACH_REQUEST_EMAIL` está definida na Vercel (`npx vercel@65.4.0 env ls`); sem ela os pedidos de conta
  de treinador falham com 503.

Custo 0 €: Vercel Hobby (acima dos limites o projeto é pausado, não cobrado) e Neon suspende o compute quando
parado (0,25–2 CU). Limites que a arquitetura contorna:

- Corpo de pedido de 4,5 MB na Vercel: o `aquastats-web` estaciona corpos de upload acima de 4 MB no Blob privado e
  envia à API só o endereço (`x-aquastats-body-blob`). A API lê-o com `BLOB_READ_WRITE_TOKEN` e apaga-o logo a seguir,
  antes de o processar; o Worker volta a apagá-lo no fim (segunda tentativa). Se os dois falharem, fica em `uploads/`:
  ver "Uma vez por mês" em Monitorização.
- Rate limit: na edge, com os bindings `RL_*` do `apps/web/wrangler.jsonc` (os mesmos escalões da API, por minuto e
  por localização da Cloudflare); o da API continua como segunda barreira por instância.
- Arranque a frio: o `aquastats-ai` faz `GET /api/v1/health` de 5 em 5 min (não acorda a Neon).

Antes: CI verde, `npx tsc --noEmit`, `npm run lint`, `npm test`, `pytest` (com Postgres), build OpenNext.
Depois: `https://aquastats.net/api/v1/health` → `aquastats-api`; login, criar
treino, cronometrar, competições.

## Reversão

Reverter a API e o site **juntos**: as rotas do responsável mudaram (`GET/POST /auth/guardian/{token}` passou a
`POST /auth/guardian/view|decide`), e com só um dos lados revertido a página do responsável deixa de funcionar.

```bash
cd apps/api && npx vercel@65.4.0 ls aquastats-api && npx vercel@65.4.0 rollback <URL_DO_DEPLOY_ANTERIOR>
cd apps/web && npx wrangler deployments list && npx wrangler rollback
cd apps/ai-worker && ../web/node_modules/.bin/wrangler rollback
```

Depois de um `vercel rollback`, os deploys seguintes já não passam sozinhos a produção. Para voltar ao normal:
`npx vercel@65.4.0 promote <URL_DO_DEPLOY_NOVO>`.

Modelo de previsão: `npx wrangler secret put ML_REDE` com `off` (desliga a camada da rede e os ecrãs passam à base, sem
rebuild); `npx wrangler secret delete ML_REDE` volta a ligá-la.

## Migrações

1. Ensaiar na branch `staging-hardening` (só esquema): as instruções da migração numa transação.
2. Anotar a hora (ponto de restauro; PITR do plano gratuito = 6 h).
3. Aplicar na produção, numa transação, como `neondb_owner`; registar em `schema_migrations`.
4. Verificar no catálogo (roles, políticas, colunas).

A migração 017 (RGPD) tem de ser aplicada **antes** do deploy da API que a usa: o modelo `User` lê
`terms_version`, `terms_accepted_at` e `inactivity_notice_at`, e sem essas colunas qualquer login falha.

Estado em 2026-12-09: produção e `staging-hardening` têm até à 021 (`schema_migrations`). A 020 e a 021 foram aplicadas
nesse dia (ponto de restauro da produção: 11:02:48 UTC); a 021 deixou as 2 equipas de teste com `ml_rede = false`.

A migração 023 segue a ordem habitual (antes do deploy): dá à `aquastats_auth` o direito de limpar o browser
(`user_agent`) do registo de atividade aos 30 dias, como já faz ao IP. Sem ela, a retenção diária falha.

A migração 022 é a exceção à ordem habitual: aplica-se **depois** do deploy da API. Só apaga linhas (`outbox_events`,
`saga_instances` e `saga_logs`, que guardavam o email de cada registo e que nada lia). A API anterior ainda as escreve,
por isso aplicada antes deixaria para trás o que fosse escrito entre as duas. Repetir não tem efeito.

A migração 024 apaga essas três tabelas. Aplica-se depois da 022, com a API da PR #99 ou mais recente no ar (em
produção desde 29/12/2026). Uma API anterior ainda escreve nelas em cada registo e falharia. Voltar a uma API dessas
obriga a recriar primeiro as três tabelas: `apps/api/db/schema.sql`, mais as permissões e políticas das migrações
002 e 011. Repetir não tem efeito.

A migração 025 (`usage_counters`) aplica-se **antes** do deploy da API que conta os limites (ordem habitual). Sem a
tabela, essa API deixa passar tudo e escreve `usage counter unavailable` nos logs, mas a retenção diária falha.

A migração 026 (escolhas sobre o modelo comum, em `users` e `parental_consents`) aplica-se também **antes** do deploy da API
que as lê: sem as colunas, as contas deixam de abrir. Só acrescenta colunas; a API anterior ignora-as.

### Migração 018 — aplicada (os passos ficam como referência)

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

Efeito para quem já usa: atletas com conta e ≥ 13 anos deixam de poder registar sono/recuperação/FC até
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
responde 404. Corre todos os dias às 03:00 UTC pelo cron do Worker `aquastats-ai` (`JOBS` em
`apps/ai-worker/src/index.ts`; precisa dos segredos `EDGE_AUTH_TOKEN` e `CRON_SECRET` nesse Worker, iguais aos da API).
O resultado (`{"reactivated", "warned", "deleted", "skipped", "athletesWarned", "athletesDeleted", "technical": {...}}`)
fica nos logs da API. Também avisa o dono da equipa, apaga atletas sem conta 3 anos inativos e limpa tokens expirados
e IPs do registo de atividade com mais de 30 dias. Ensaio sem efeitos: o mesmo pedido com `?dry=1` devolve as contas
que avisaria/apagaria (ids) e não grava nada. Correr à mão (valores fora do repositório):

```bash
curl -X POST "https://aquastats-api.vercel.app/api/v1/auth/internal/retention?dry=1" \
  -H "x-cron-key: $CRON_SECRET" -H "x-edge-auth: $EDGE_AUTH_TOKEN" -H "Origin: https://aquastats.net"
```

## Modelo da rede: clube do piloto no treino — PASSO DO DONO (só se a equipa do piloto já existia antes da 021)

`POST /api/v1/auth/internal/rede-train` treina o modelo da rede todas as noites (cron `30 3 * * *` UTC do
`aquastats-ai`) só com as equipas com `teams.ml_rede = true`. A migração 021 põe `false` em **todas** as equipas que já
existem quando corre (as de teste do dono); as criadas depois entram com `true`. Se a equipa do piloto já existia
quando a 021 correu, o treino ignora-a em silêncio (`trained: false`) e o piloto mede só a base. Com "autorizo" do dono,
depois de aplicar a 021 (secção Migrações):

1. Ver as equipas: `select id, name, ml_rede from teams where deleted_at is null;`
2. Se a equipa do piloto tem `ml_rede = false`: `update teams set ml_rede = true where id = '<id da equipa do piloto>';`
   (só essa; as de teste ficam de fora).
3. Correr o treino à mão (valores fora do repositório):

   ```bash
   curl -X POST "https://aquastats-api.vercel.app/api/v1/auth/internal/rede-train" \
     -H "x-cron-key: $CRON_SECRET" -H "x-edge-auth: $EDGE_AUTH_TOKEN" -H "Origin: https://aquastats.net"
   ```

4. A resposta tem de dizer `"trained": true` (com `n` reps e `seconds`). `"trained": false` com "Menos de 200 reps com
   alvo" quer dizer que o servidor ainda não tem linhas suficientes da equipa (os aparelhos dos treinadores enviam-nas
   quando o histórico carrega): repetir no dia seguinte, até dar `true`. Nas noites seguintes a resposta do cron fica
   nos logs do `aquastats-ai` (`job /api/v1/auth/internal/rede-train: 200 {...}`).
5. Na página interna `coach/interno/piloto`, a coluna "Gravadas pela rede" tem de passar de 0 na semana a seguir ao
   primeiro `trained: true`. Se só "Gravadas pela base" sobe, a camada da rede não está a correr: voltar ao passo 1.

## Modelo comum: um atleta sem conta pede para ficar de fora

Quem tem conta decide nas Definições («Os teus dados»). Por um atleta sem conta escreve o próprio, o responsável ou o clube
(política de privacidade). Com "autorizo", na consola do Neon, e a partir da noite seguinte deixa de contar no treino:

```sql
update athletes set extra = coalesce(extra, '{}'::jsonb) || '{"modelOut": true}' where id = '<id do atleta>';
```

Um clube inteiro: `update teams set ml_rede = false where id = '<id da equipa>';`. As previsões continuam nos dois casos.

## Branch diária de backup — PASSO DO DONO (não executado)

`POST /api/v1/auth/internal/backup-branch` (404 sem `x-cron-key` válido ou sem configuração) cria na Neon a branch
`backup-AAAAMMDD` a partir da produção, **sem compute** (0 CU) e com expiração a 7 dias. Falha da Neon → 502 só com
o código. Nada disto foi executado. Com "autorizo" do dono:

1. Criar uma chave da API Neon com o **menor âmbito disponível** (nunca no repositório) e pô-la nas variáveis da
   Vercel: `NEON_API_KEY`, `NEON_PROJECT_ID=<id do projeto Neon>` e `NEON_BACKUP_PARENT=br-broad-bread-b1xob6r8`.
2. Confirmar na consola Neon o limite de branches do plano gratuito (produção + staging + 7 backups). Se não couber,
   baixar `KEEP_DAYS` em `apps/api/src/app/domain/backup.py` para 5.
   Antes de ativar o cron (passo 3), contar as branches que já existem no projeto (limite do Free: 10,
   incluindo branches de desenvolvimento). Sem folga, o job responde 502 todos os dias.
3. O cron `0 2 * * *` (UTC) do `aquastats-ai` já chama o endpoint todos os dias. Sem `NEON_API_KEY` na API responde
   404 e nada acontece; ativa-se ao pôr as três variáveis do passo 1 e fazer novo deploy da API.
4. No dia seguinte, confirmar na consola Neon que `backup-AAAAMMDD` existe e expira em 7 dias.

## Restauro (PITR)

Consola Neon → *Branches* → *New branch* → *Branch data and schema from a past point in time* → parent
`production`, hora anterior ao incidente → verificar os dados na branch nova → se estiverem certos, *Reset from
parent* ou apontar a API para a branch restaurada (variável `DATABASE_URL` da Vercel com o endpoint dessa branch e novo deploy).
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
leitura/escrita nela) → verificar os dados → se estiverem certos, apontar a API para essa branch (`DATABASE_URL` da
Vercel com o endpoint dela e novo deploy) ou copiar só as linhas necessárias. RPO e RTO em "Objetivos".

## Manutenção anual

- **Tempos-base World Aquatics** (`BASE` em `apps/web/src/lib/rankings.ts`): os de piscina longa (50 m) valem até
  31/12; os de piscina curta (25 m) até 31/08. Em **janeiro** (50 m) e em **setembro** (25 m), copiar os valores do
  documento oficial "Points - Base Times" do ano novo, atualizar o comentário com as datas de validade e correr os testes
  do web. Sem isto, os pontos continuam a ser calculados com a tabela antiga.

## Incidentes

| Sinal | Primeiro passo |
|---|---|
| 5xx nos logs `aquastats.request` (`status >= 500`) | Ver o `requestId` nos logs; se começou com um deploy, reverter |
| Dados de outra equipa visíveis | Reverter já o deploy; rodar `SESSION_SECRET`; rever logs de acesso; avisar os afetados |
| Erros de BD em todos os pedidos | Neon em baixo ou sem compute: consola Neon → estado do endpoint (`/health/ready` só responde com `x-edge-auth`, não é público) |
| Cronometragem lenta | Logs: `PUT /times` ms; muitos snapshots em paralelo → painel Vercel (duração e instâncias da função) e CPU do compute na Neon |
| Fuga de segredo | Rodar no fornecedor, atualizar o segredo, novo deploy, revogar o antigo; correr gitleaks |

### Violação de dados

1. Conter: reverter o deploy, rodar o segredo envolvido (tabela "Rotação de segredos").
2. Avaliar o risco para os titulares (que dados, quantos, menores?, saúde?) e anotar a hora em que se teve conhecimento.
3. Se houver risco: notificar a CNPD **até 72 h** (art. 33.º do RGPD). Risco elevado: informar os titulares sem demora
   injustificada (art. 34.º); se envolver menores, o responsável parental.
4. Avisar os clubes (responsáveis pelo tratamento) **até 48 h**.
5. Registar em `docs/legal/rascunhos/registo-violacoes.md` (só no repositório privado), mesmo sem notificação.

## Rotação de segredos

Ordem geral: gerar o novo, pô-lo onde é lido, novo deploy, verificar, revogar o antigo (assim o serviço não
corta). Os valores nunca vão para o repositório. **PASSO DO DONO (não executado)**: todas estas rotações mexem em
produção. Começar pelo Turnstile.

| Segredo | Onde se gera | Onde se põe | Ordem sem cortar | Verificar |
|---|---|---|---|---|
| `TURNSTILE_SECRET_KEY` | Painel Cloudflare → Turnstile → *Rotate secret* (aceita a antiga por algumas horas) | `npx wrangler secret put TURNSTILE_SECRET_KEY` (`apps/web`) e, se a API o lê, variável na Vercel | Pôr o novo, depois deixar caducar o antigo | Login e registo no site passam o desafio |
| `SESSION_SECRET` | `openssl rand -base64 48` | Variável da API na Vercel; wrangler secret se o web também o usa | Invalida todas as sessões: fazer fora de horas de treino | Login novo funciona; sessões antigas pedem login |
| `EDGE_AUTH_TOKEN` | `openssl rand -base64 32` | **Os dois lados**: `npx wrangler secret put EDGE_AUTH_TOKEN` (web) , API (Vercel) e `aquastats-ai` (crons) | Pôr na API e no web em seguida; entre os dois há segundos de 403 | `/api/v1/health` 200 pelo site; logs do `aquastats-ai` sem `job ...: 403` |
| `CRON_SECRET` (≥ 32 car.) | `openssl rand -base64 48` | API (Vercel) e `npx wrangler secret put CRON_SECRET` no `aquastats-ai` | API primeiro, depois o Worker | Retenção com `?dry=1` (secção Retenção); sem chave certa o endpoint dá 404 |
| `AI_KEY` | Gerar um valor novo | Worker `aquastats-ai` (`wrangler secret put`) e quem o chama (`AI_WORKER_KEY` na API) | Pôr nos dois, novo deploy | Leitor de PDF funciona (logs sem `own reader failed`) |
| Gemini | Google AI Studio: nova chave, apagar a antiga | `GEMINI_API_KEY` na API | Novo deploy e só depois apagar a antiga | Leitura de provas com fallback |
| Resend | Painel Resend → *API Keys* → nova | Variáveis da API na Vercel | Novo deploy, depois apagar a antiga | Pedir recuperação de password e receber o email |
| Polar | Polar → definições de desenvolvedor → novo token/segredo de webhook | Env da API | Novo deploy, depois revogar o antigo | Ligação de um relógio de teste; webhook entregue |
| Chave de cifra de tokens | Gerar uma chave nova | Env da API; manter a antiga como chave de leitura até recifrar os tokens guardados | Nunca trocar sem recifrar: tokens antigos ficam ilegíveis | Um token existente lê-se; os novos escrevem-se com a nova |
| Passwords das roles (`aquastats_api`, `aquastats_auth`) | Consola Neon → *Roles* → reset password (ou `ALTER ROLE ... PASSWORD`) | `DATABASE_URL` / `AUTH_DATABASE_URL` da API | Atualizar o URL e a revisão logo a seguir ao reset (há segundos de erros de BD) | `/api/v1/health/ready` e um login |
| `BLOB_READ_WRITE_TOKEN` | Vercel → *Storage* → Blob → rodar o token | API (Vercel, no projeto ligado) e `npx wrangler secret put BLOB_READ_WRITE_TOKEN` (`apps/web`) | Novo deploy da API, depois o Worker; uploads > 4 MB falham entre os dois | Importar um PDF grande |
| `NEON_API_KEY` | Consola Neon → *API keys*, menor âmbito | Variável `NEON_API_KEY` na Vercel | Valor novo, novo deploy, revogar a antiga | No dia seguinte, ver a branch `backup-AAAAMMDD` nova |

## Monitorização e alertas

Sem alertas automáticos de erros, por decisão do dono (20/10/2026). A única exceção é a disponibilidade: os emails do
UptimeRobot quando o site ou a API não respondem (abaixo, passo do dono). O plano grátis da Cloudflare não envia
emails por erros dos Workers. Tudo o que existe é gratuito: logs da API na Vercel (*Logs* do projeto; retenção curta
no Hobby) e Workers Logs da Cloudflare. A vigilância é manual:
olhar para os logs depois de cada deploy e quando um treinador se queixar.

Erros no browser: `POST /api/v1/client-errors` (sem sessão; CSRF por Origin, segredo da edge, 10 por minuto por IP
na edge e na API). Guarda só a rota (ids trocados por `:id`, sem query), a mensagem (300 car.) e o stack (2000
car.), com emails e tokens mascarados. Origem: `window` `error`/`unhandledrejection` e os ecrãs `error.tsx` /
`global-error.tsx` (a mensagem leva o `digest` do erro de servidor, que liga aos logs do Worker).

### UptimeRobot — PASSO DO DONO

Criar conta UptimeRobot (plano Free) e um monitor HTTP(S) de 5 min: `https://aquastats.net/api/v1/health`. Passa pelo
Worker do site e chega à API, por isso avisa se um dos dois cair. **Nunca** `/health/ready` (acorda o Neon e gasta
CU-h). Alertas por email ao dono. O SLO está em "Objetivos".

### Limites diários (planos grátis)

A API conta, na tabela `usage_counters`, o que os planos grátis racionam, para que uma só conta não gaste o dia de todos.
Os valores estão em `apps/api/src/app/core/usage.py`; os dias são em UTC.

| O quê | Limite | O que acontece a seguir |
|---|---|---|
| Emails, no total | 90 por dia (o Resend grátis dá 100) | Não saem mais; `email not sent` nos logs |
| Emails que não são para entrar na app | param aos 60 do dia | Confirmar a conta, repor a palavra-passe e autorizar menores continuam até aos 90 |
| Emails para o mesmo endereço | 5 por dia | Os seguintes não saem. Não se aplica à caixa que recebe os pedidos de treinador |
| Leituras de IA por equipa | 30 por dia, cerca de metade da quota do Workers AI. Uma leitura = 12 linhas de resultados; um regulamento conta 4 | Fica o que o leitor local encontrar; se não ler nada, a pessoa é avisada |
| Ficheiros, SwimRankings e sincronizações à mão, por pessoa | 30 pedidos por minuto e 300 por dia (cada ficheiro usa 2 ou 3) | 429, com o tempo de espera |

Ver o que se gastou hoje: `select kind, scope, n from usage_counters where window_start >= current_date order by n desc;`.
Libertar um limite num caso justificado (com "autorizo"): apagar a linha correspondente.

### Onde ver

- Logs da API: painel Vercel → `aquastats-api` → *Logs* (ou `npx vercel@65.4.0 logs <URL_DO_DEPLOY>`).
  - Pedidos: `jsonPayload.logger="aquastats.request"`; erros do servidor com `jsonPayload.status>=500`.
  - Erros do browser: `jsonPayload.logger="aquastats.client_error"` (campos `route`, `error`, `stack`).
  - Arranques falhados: erros de *function invocation* no deploy novo.
  - Leitor de IA: `"own reader failed"` (regulamentos: o `aquastats-ai` falhou e o Gemini substitui) e
    `"own meet reader failed"` (PDFs de resultados e listas: não há substituto; fica o que o leitor de texto do Splash
    encontrou).
- Workers: painel Cloudflare → Workers → `aquastats-web` / `aquastats-ai` → Observability (logs persistentes).
- Saúde: `https://aquastats.net/api/v1/health` → `aquastats-api`. A prontidão da BD (`/health/ready`, acorda o Neon) só responde com
  `x-edge-auth`: o site recusa-a (404), não é verificável publicamente; um pedido por minuto gastaria ~183 CU-h/mês.

### Depois de um deploy (5 min)

1. `/entrar` abre; `/api/v1/health` com 200.
2. Logs da API dos últimos 15 min sem `status>=500`, sem falhas de arranque e sem `aquastats.client_error` novos.
3. Workers Logs do `aquastats-web` sem exceções novas.

### Uma vez por mês (2 min)

Vercel → *Storage* → Blob → pasta `uploads/`: só deve ter uploads a decorrer, de segundos. Um ficheiro com mais de
1 hora escapou aos dois apagamentos (log da API `parked upload not deleted`): apagá-lo. São PDFs de resultados com
nomes de menores ou ficheiros de frequência cardíaca.

### Sintomas

| Sintoma | O que fazer |
|---|---|
| Site não abre | `npx wrangler deployments list` (a partir de `apps/web`); se começou com um deploy, `npx wrangler rollback`. Ver Workers Logs do `aquastats-web` |
| API em baixo ou 5xx | Logs `aquastats.request` com `status>=500` → `requestId` → erro. 503 em todos: consola Neon (compute, quota de CU-h). Se começou com um deploy, reverter (ver Reversão) |
| API lenta | Logs: `ms` por `path`; muitos snapshots em paralelo ou Neon a escalar. Ver a duração das funções no painel Vercel; arranques a frio se o cron de 5 min parou |
| API não arranca | Logs do deploy novo: `validate_settings`/`verify_database_role` recusam arrancar com segredos ou roles errados. Corrigir a variável ou reverter (ver Reversão) |
| Ecrã "Algo correu mal" | Logs `aquastats.client_error` pela `route`; com `digest`, procurar o mesmo valor nos Workers Logs do `aquastats-web` |
| Leitura de PDFs falha | Logs do `aquastats-ai`; quota do Workers AI (10 000 neurónios/dia no grátis); limite diário da equipa (Limites diários) |
| Um email não chegou | Logs `email not sent` (limite diário) ou `Falha a enviar email`; painel do Resend |
