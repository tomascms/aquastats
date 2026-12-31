# API

FastAPI (Python 3.12) sobre PostgreSQL 18 (Neon) com isolamento por RLS. Corre na Vercel (função Python, região `fra1`; entrada `index.py`).
É a única peça que fala com a base de dados: o site nunca lhe acede diretamente.

## O que faz

- **Autenticação:** registo e login por email (argon2id, bloqueio progressivo, mensagens sem enumeração),
  Google OAuth, repor palavra-passe, convites de equipa, pedidos de papel de treinador.
- **Dados da equipa:** atletas, treinos, tempos (gravação idempotente e ordenada), competições, inscrições,
  resultados, épocas, objetivos, bem-estar, frequência cardíaca.
- **Ficheiros oficiais:** importa Lenex e PDF (SPLASH, regulamentos); a leitura por IA devolve também o
  Markdown e a API valida cada valor contra o texto antes de o aceitar.
- **Integrações:** SwimRankings (recordes), Polar (frequência cardíaca), resultados ao vivo, email (SMTP).
- **Previsões:** ledger imutável das previsões do modelo (o modelo corre no browser; a API guarda e compara).
- **Modelo da rede:** recebe as linhas de treino dos aparelhos (`ml_rede_rows`), treina todas as noites as árvores
  LightGBM com todos os clubes (`POST /api/v1/auth/internal/rede-train`, chamado pelo cron do `aquastats-ai` às
  03:30) e serve o último modelo (`ml_rede_models`). Uma equipa com `teams.ml_rede = false` fica fora do treino. Os
  dados maus de uma equipa têm peso limitado, nenhuma folha fala de menos de 3 atletas, o sono, a recuperação e o
  ginásio só entram de quem os autorizou, e quem se opõe não entra (`domain/rede_train.py`, migração 026).
- **Tarefas internas:** backup, retenção (contas inativas há 3 anos, com aviso) e o treino acima, todas protegidas
  por `CRON_SECRET` e chamadas pelos crons do Worker de IA.

## Estrutura

```
src/app/
  main.py          aplicação, middlewares, arranque
  core/            configuração, sessões, RLS (rls.py, tenant.py), passwords, rate limit, SSRF, idempotência,
                   segurança HTTP, email, observabilidade, verificações de arranque
  domain/          regras: comandos e consultas, Lenex, SPLASH, regulamentos (meet_rules*), SwimRankings, Polar,
                   frequência cardíaca, objetivos, previsões, transferência de atletas
  routes/          auth_routes, data_routes, coach_request_routes, integration_routes
  schemas/         modelos de entrada e saída
db/
  schema.sql       esquema base
  migrations/      001–021, numeradas e aplicadas por ordem (RLS, roles, ledger, índices, precisão do tempo,
                   modelo da rede…); ensaiadas num ramo de staging do Neon antes da produção
scripts/           build_local_db, seed_synthetic, load_test, gestão de credenciais das roles
tests/             pytest (unidade e segurança) e tests/postgres (RLS, cascatas e corridas contra Postgres real)
```

## Isolamento de dados (RLS)

Duas roles de base de dados, sem `BYPASSRLS`:

| Role | Usada por | Pode |
|---|---|---|
| `aquastats_api` | pedidos autenticados | ler e escrever só as linhas da equipa e do utilizador da sessão |
| `aquastats_auth` | registo, login, convites | apenas o necessário para autenticar |

Em cada pedido a API define `app.user_id`, `app.team_id` e `app.role` na transação; as políticas
(`002`, `009`, `010`, `011`) filtram por esses valores. Sem contexto, uma consulta devolve 0 linhas.
Detalhe e limites conhecidos: [../../docs/security/rls.md](../../docs/security/rls.md).

## Correr e testar

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
python scripts/build_local_db.py postgresql://postgres@127.0.0.1:5432/postgres aquastats_demo
cp .env.example .env     # base local; o arranque recusa a base de produção
DATABASE_ENABLE_RLS=true PYTHONPATH=src .venv/Scripts/uvicorn app.main:app --reload --port 8000

.venv/Scripts/python.exe -m pytest tests/ -q     # TEST_ADMIN_DATABASE_URL liga também a suite de RLS
```

Dados de demonstração e passos completos: [README da raiz](../../README.md#run-it-locally-synthetic-data-only).
Deploy, reversão e restauro: [../../docs/runbooks.md](../../docs/runbooks.md).
