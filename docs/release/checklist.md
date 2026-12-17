# Fase final — checklist e registo de progresso

Branch de trabalho: `release/hardening` (derivada de `ml/modelo-estado`, commit `d1ccb2a`).
Este ficheiro é o registo único do progresso (sobrevive a compactações de contexto). Estado: `[ ]` por fazer,
`[~]` em curso, `[x]` feito (com evidência), `[!]` bloqueado/à espera de decisão.

## Decisões do dono (respostas às perguntas iniciais, 06/10/2026)

| Tema | Decisão |
|------|---------|
| Licença | **por preencher** (a resposta veio com o modelo `[proprietária / MIT / Apache-2.0]`) |
| Visibilidade | privado até a Fase G acabar e o scan de segredos estar limpo; passar a público só com nova autorização |
| Autoria | **por preencher** (modelo `[nome real / pseudónimo / nenhum]`); autor git muda só em commits futuros, sem reescrever histórico |
| Staging BD | branch Neon **só de esquema**, criada pela consola no browser com o login do dono; connection string só em `apps/api/.env.staging` (ignorado pelo git) |
| Orçamento | 0 € — parar e perguntar se algo exigir pagamento |
| Role antiga | fica 7 dias **sem uso**, só para reverter; password rodada depois da troca; revogada com autorização |
| URLs públicos | `https://aquastats.net` e o URL do GitHub; `SECURITY.md` usa o *Private vulnerability reporting* do GitHub (sem email pessoal) |

## Fase A — Diagnóstico com medições

- [x] Git: estado de `main`, `ml/modelo-estado`, branches Dependabot, ficheiros por commitar, histórico
- [x] Scan de segredos no histórico (equivalente a gitleaks, por regex; 86 commits)
- [x] Estado real da base de produção (roles, RLS por tabela, migrações registadas) — só leitura
- [x] Configuração do Cloud Run (sem imprimir segredos)
- [x] `npm audit` e `pip-audit`
- [x] pytest da API (linha de base)
- [x] Latências de produção (health, 30 pedidos sequenciais)
- [x] Lighthouse móvel (páginas públicas de produção, mediana de 3)
- [x] Build OpenNext + tamanho dos bundles
- [x] testes web (78, inclui harness ML), tsc, eslint
- [x] axe completo: ver Fase D
- [x] Branch Neon `staging-hardening` (só esquema, 0 linhas) criada pela consola com o login do dono
- [!] Credencial de staging: geração bloqueada pelo classificador de segurança → dono cola em `.env.staging` ou autoriza
- [x] Postgres 16 local (pgserver, só localhost) com espelho do esquema de produção (fingerprint comparado)
- [x] Equipa sintética seed 9001 (32 atletas, 4 épocas, 93 812 tempos) — `.local/`, fora do git
- [x] Latências da API local com dados sintéticos
- [x] Lighthouse móvel nas páginas autenticadas (preview local do Worker)
- [x] Teclado no `/entrar`; ledger vs cascata testado em SQL com ROLLBACK
- [x] Revisão de segurança do código e modelo de ameaças (resumo)
- [x] Revisão de resiliência
- [~] Relatório priorizado (`docs/release/fase-a-diagnostico.md`)
- [x] Push de `release/hardening` (backup dos commits de ML que só existiam no disco)

## Fase B — Segurança e isolamento

- [x] Branch Neon só de esquema (`staging-hardening`, `br-raspy-leaf-b1wvhlo5`)
- [!] `.env.staging` com credencial — à espera do dono (classificador bloqueou a geração por mim)
- [x] Guarda: a API recusa arrancar contra o endpoint de produção fora de `APP_ENV=production` (testado com o
      `.env` real); migrações/DDL também a saltam (`a13df47`)
- [x] `next` 16.3.8 (GHSA-vcvr-r3jv-pc5j) + `eslint-config-next` 16.3.8 — PR #14
- [x] `pyjwt`, `pypdf`, `cryptography`, `fastapi/starlette` atualizados com testes verdes — PR #14; wrangler 4.149.0
      (CVE-2026-96889 do `sharp`, publicado a 09/10)
- [x] CI verde (PR #14): typegen, tsc, lint, testes, build, Postgres 18, pip-audit, npm audit, gitleaks
- [x] Migração 011 (`b90089f`, `084c2ac`): role `aquastats_api` (sem BYPASSRLS/CREATEROLE/CREATEDB, fora de
      `neon_superuser`), GRANTs por tabela, ledger só SELECT/INSERT, timeouts, FORCE RLS, triggers `updated_at`,
      RLS defensiva nas tabelas de autenticação, audit/convites/outbox só para treinadores
- [x] Arranque em produção exige `aquastats_api` e verifica na base que não contorna a RLS
- [x] Políticas por papel: atleta só vê o seu (`app.athlete_id`)
- [x] Suite `tests/postgres` (38 testes, Postgres 16 local): matriz por tabela e ator, rotas entre equipas,
      diferencial role nova = superuser no snapshot, RLS com o código a pedir a equipa errada, fluxos de escrita
      de treinador e atleta
- [x] Ledger pelos caminhos reais (purga de atleta, apagar treino, sair com purga, eliminar conta de atleta e de
      dono): previsões apagadas; a role da API não consegue UPDATE/DELETE nem usar `ledger_maintenance`
- [x] Ensaio no staging Neon (PG 18, como `neondb_owner`): 005–010 OK; 011 falhou ("permission denied to alter
      role" — só superuser mexe em SUPERUSER/REPLICATION) → corrigida e aplicada; catálogo verificado;
      `schema_migrations` 001–011 registadas
- [x] Mesma suite no CI com `postgres:18`
- [x] Role `aquastats_auth` separada (migração 012): a role da API já não contorna a RLS mesmo com a flag
- [x] Login: mensagens uniformes (sem enumeração), password mínima 12
- [x] `next=` rejeita caracteres de controlo; `X-Request-Id` validado; limpeza do `_hits` do rate limit
- [x] Dependabot: triagem feita (7 substituídos pelo #14; 3 majors fechados com razão)
- [x] `docs/security/` (modelo de ameaças, matriz RLS, controlos e limites)

## Fase C — Resiliência, concorrência, escalabilidade

- [x] `PUT /times`: upsert `ON CONFLICT` ordenado por `clientUpdatedAt` (migração 013); antigo: 5/8 gravações
      simultâneas rebentavam e um reenvio atrasado sobrescrevia; chave de idempotência inclui a hora da edição
      (corrige a perda silenciosa 31,40→31,20→31,40)
- [x] Testes de corrida contra Postgres (8 gravações simultâneas, reenvio atrasado, apagar antigo, relógio adiantado,
      6 abas a gravar previsões)
- [x] Seed sintético sem dados futuros (havia 22 210 tempos depois de hoje; números anteriores marcados como tal)
- [x] `/snapshot` (sintético 32×4, RLS ativa): treinador p50 4965→1867 ms, atleta 2689→681 ms; gzip 42,6→4,0 MB;
      janela de 120 dias primeiro (604 ms / 1,28 MB) e histórico depois
- [x] Modelo ML num Web Worker (resultados idênticos, testado); matriz TBT 10 331→610 ms, LCP 21,8→10,0 s
- [x] Ledger: `ON CONFLICT DO NOTHING`
- [x] Resultados ao vivo: 10 s por ficheiro, 25 s por execução, tudo ou nada; timeout Worker→API 30 s (120 s
      uploads) → 504 verificado
- [x] 10 índices duplicados removidos (migração 014)
- [x] Logs JSON em produção + uma linha por pedido (sem query string)
- [x] Ensaio de restauro PITR no staging (09/10): linha apagada recuperada numa branch no instante 11:01:35Z;
      branch pronta em < 10 s, dados verificados 48 s após o pedido (runbooks.md)
- [ ] Arranque a frio: otimizar arranque (gratuito)
- [x] Teste de carga local (`apps/api/scripts/load_test.py`): `PUT /times` p95 375 → 121 ms com leituras pesadas
      (desempenho.md); medido também na Vercel a 17/12/2026, com 30 atletas e 60 telemóveis, sem erros
- [ ] 013/014 no staging Neon
- [x] Histórico pedido 2 s depois da primeira pintura; janela inicial de 42 dias pedida no `<head>`; matriz LCP
      5,6 → 3,8 s, TBT 662 → 40 ms (dados corrigidos; desempenho.md)

## Fase D — Velocidade e acessibilidade

- [x] Logótipos WebP à medida (135+88 → 25+6 KB), sem imagem escondida com prioridade, cache; `_next/image` desligado
- [x] Alvos de toque 44 px no login, contraste do texto pequeno, nome acessível dos links, sem prefetch de 32 atletas
- [x] Movimento reduzido já global; #418 não reproduzido no código atual
- [x] axe-core 4.13 completo (30 páginas × 390/1280 px): 166 nós → 1 (artefacto de transição); leitor de ecrã =
      teste manual, lista em `acessibilidade.md`

- [x] Auditoria de alegações (README, resumos CV, ficha ML): "validado em dados sintéticos, em validação em modo
      sombra"; previsão de provas qualificada; 3,4× sem fonte removido; capturas só com dados sintéticos
- [x] Relatórios de segurança fora de documentos públicos: o resumo CV deixou de descrever a falha ainda aberta em
      produção; `docs/security/` só no repositório privado (rever antes de publicar, ADR 0001)

## Fase E — Dashboards

- [x] "Hoje" do treinador (carga A:C, falta de tempos, bem-estar, só observações, desde o último treino, semana vs anterior)
- [x] Nota de privacidade do atleta; tabelas alternativas nos gráficos de forma e de acerto
- [ ] Roadmap: previsão de provas futuras (exige v1.1 do modelo), comparação por escalão, capacidade vs esperado
- [ ] Por fazer, a partir do mapeamento de 10/10/2026:
  - Carga A:C: só existe como valor e banda; falta o gráfico ao longo do tempo (`lib/ml/load-risk.ts` `ewmaAcwr`;
    mostrar em `/coach/team/[id]` e em `/coach/epoca`).
  - Comparação dia/semana/mês/ano: hoje só há "esta semana vs a anterior" (`components/coach/morning-view.tsx:83`).
    Falta um seletor de período com volume, tempos e presenças.
  - "Devia vs vai fazer": só o volume semanal planeado vs feito (`app/coach/page.tsx:336`). Falta por sessão e por
    atleta.
  - Resumo semanal do atleta: não existe vista dedicada (o treinador tem `coach/team/[id]` "Esta semana").
  - Linha do tempo da época: existe (`components/season/season-planner.tsx`); os mesociclos estão fixos em `[]`
    (`:63`).
  - Regras: sem prescrições ("deve", "recomendado"); sem 0 %/100 % nem probabilidades. Rever o texto "A melhor
    aqui: {weeks} semana(s) a −{drop}%" do taper (`season-planner.tsx:322`), que soa a prescrição. Capturas só
    sintéticas.

## Handoff (para uma conversa nova)

- Branch `release/hardening` (PR #15, pronto, CI verde, **sem merge em main** até autorização). O deploy é sempre
  feito a partir do worktree limpo `../app-deploy` (`git -C ../app-deploy checkout --detach origin/main`).
- Fase G: passo 1 feito (ver abaixo). Os passos 2–9 só com "autorizo o passo N" (`fase-g-plano.md`).
- Itens 4 e 5 feitos (10/10): passwords de `aquastats_api` e `aquastats_auth` aplicadas no staging, login
  verificado (sem BYPASSRLS); `apps/api/.env` aponta para o staging, sem o endpoint de produção.
- PR #15 **não** fundido: a condição "só acessibilidade e Fase E" falha, porque o #15 é a release inteira (249
  ficheiros, migrações 010–014, 36 de ML). À espera de decisão do dono.
- Ambiente local:
  - Postgres pgserver em 127.0.0.1:5544 (`aquastats_prodmirror`, seed 9001 corrigido).
  - API: `bash .local/run-api.sh`; carga: `apps/api/scripts/load_test.py`.
  - Worker local: launch "web-worker-local" (parar antes de `opennextjs-cloudflare build`).
  - axe e Lighthouse: scripts na scratchpad (`lh/axe.mjs`, `lh/auth.mjs`); refazer se a scratchpad se perder.
- Próximo: Fase E (lista acima), depois Fase G passo 2 quando autorizado.

## Fase F — Repositório e README

- [x] README, arquitetura, ADRs 0001–0003, runbooks, CONTRIBUTING, CHANGELOG, SECURITY, templates, LICENSE, resumo CV
- [x] Código e documentos mortos removidos; descrição e tópicos do repositório
- [x] CI: Postgres 18, pip-audit, npm audit, gitleaks (PR #14 verde); CodeQL indisponível em repositório privado gratuito

## Fase G — Produção (só com "autorizo o passo N")

- [x] **Passo 1 (10/10/2026):** o PR #14 entrou em `main` (`be634b0`, só dependências, CI e 2 ajustes de testes,
      verificado com `git diff --stat`). O deploy foi feito de um worktree limpo (`../app-deploy`, HEAD = origin/main).
  - API: revisão `aquastats-api-00028-f2t` (13:33Z, 100 %); `/health` e `/health/ready` com 200; arranque sem erros.
    Os únicos WARNING são 404 de bots em `/` e `/favicon.ico` no URL direto.
  - Web: Worker `a45fc381` (13:35Z); chunk com Next **16.3.8**; `/entrar`, `/termos` e `/privacidade` com 200;
    `wrangler tail` sem exceções.
  - Latências (15 pedidos): `/health` p50 211 → 208 ms, máximo 6 782 → 312 ms; `/entrar` p50 164 → 159 ms.
  - Reversão disponível: revisão `aquastats-api-00027-hm7` e Worker `fa90118b`.
  - Vigilância: tarefa agendada só de leitura para 11/10 às 14:40 (`aquastats-step1-watch-24h`).
- [x] **PR #15 em `main` (10/10):** merge `2745880`, com o CI verde. `CLAUDE.md` e `.claude/` saíram do repositório.
- [x] **Passo 2 (10/10):** migrações 005–014 aplicadas na produção.
  - Ponto de restauro: 14:01:00Z, LSN 0/394ECF0; janela PITR até cerca das 20:01Z.
  - Antes, o mesmo conjunto de 112 instruções foi ensaiado numa branch tirada da produção
    (`br-silent-forest-b1cu2mfw`).
  - Verificado: 14 migrações registadas; RLS forçada em todas as tabelas exceto `schema_migrations`;
    `aquastats_api` e `aquastats_auth` sem login e sem BYPASSRLS; `aquastats_app` mantém BYPASSRLS, por isso a
    API atual não é afetada; `/health/ready` com 200; sem erros nos logs.
- [x] **Passo 3 (11/10):** passwords definidas como `neondb_owner` (ADMIN nas duas roles, sem GRANT temporário),
  uma role de cada vez, por `.local/prod_role_verifier.py apply` (gerada localmente, parametrizada, TLS,
  `log_statement = none`). URLs só em `apps/api/.env.production-roles` (ignorado pelo git).
  - Verificado: `aquastats_api` e `aquastats_auth` entram; `rolbypassrls` e `rolsuper` falsos; 29 tabelas com
    SELECT cada; 0 linhas visíveis sem contexto RLS.
  - Histórico do bloqueio:
- [x] ~~Passo 3:~~ bloqueado pelo classificador ("Permission Grant") no GRANT temporário de ADMIN à
  `aquastats_app`. O script local `.local/prod_role_passwords.py` está pronto. Faltam as regras de permissão.
  - 10/10: `reset_postgres_role_password` (API do Neon) recusa as duas roles: "cannot update password for role
    without password" (HTTP 422), porque foram criadas `NOLOGIN` pela migração 011. Nada foi alterado.
  - 10/10: `ALTER ROLE aquastats_api LOGIN` e `ALTER ROLE aquastats_auth LOGIN` aplicados (como `neondb_owner`,
    que tem ADMIN nas duas). A API do Neon continua a recusar o reset (HTTP 422): o painel do Neon trata-as como
    `no_login` enquanto não tiverem password. Sem password, não há login possível. Reversão: `ALTER ROLE ... NOLOGIN`.
  - 10/10: o script antigo liga-se como `aquastats_app` (Cloud Run), que não tem ADMIN nas roles, e faz commit das
    duas roles juntas. Plano novo: gerar a password localmente e aplicar só o verificador SCRAM-SHA-256 por
    `run_sql` como `neondb_owner`, uma role de cada vez. Bloqueado pelo classificador ("Secret-Store Writes") ao
    criar `.local/prod_role_verifier.py`.
  - 11/10: regras adicionadas; script criado. O Neon recusa o verificador SCRAM por `run_sql` (HTTP 400, "Neon only
    supports being given plaintext passwords"). Nenhuma password aplicada; as roles continuam sem login possível.
- [x] **Passo 4 (11/10):** API `secretmanager.googleapis.com` ativada; conta de serviço `aquastats-api@…` criada;
  segredo `aquastats-api-env` (versão 1, 8 chaves: AI_WORKER_KEY, AUTH_DATABASE_URL, DATABASE_URL, GEMINI_API_KEY,
  GOOGLE_CLIENT_SECRET, POLAR_CLIENT_SECRET, SESSION_SECRET, SMTP_PASSWORD); só essa conta tem `secretAccessor`.
  `apps/api/.env`: SESSION_SECRET, GOOGLE_CLIENT_SECRET e SMTP_PASSWORD (iguais aos de produção) esvaziados; os URLs
  da BD apontam para o staging e ficam. Sem EDGE_AUTH_TOKEN.
- [x] ~~Passo 4:~~ script `.local/prod_secret_bundle.py` pronto. O `EDGE_AUTH_TOKEN` fica para o passo 6, porque a
  API daria 403 até o Worker o enviar.
- [!] **Passo 5 (11/10):** linha de base `/api/v1/health/ready` (15 pedidos): 200, p50 211 ms, máx. 346 ms.
  Deploy sem tráfego a partir de `../app-deploy` (HEAD = origin/main `2745880`) com a conta `aquastats-api`, o segredo
  montado em `/secrets/api.env` e `AQUASTATS_ENV_FILE`: a revisão `aquastats-api-00029-fow` não arrancou
  (`validate_settings`: DATABASE_URL, AUTH_DATABASE_URL e SESSION_SECRET em falta), ou seja, o ficheiro não foi lido.
  O tráfego nunca saiu de `00028-f2t` (100 %). A revisão de diagnóstico foi bloqueada pelo classificador.
- [x] **Passo 5 (11/10), retomado:** a causa não era permissão. O Git Bash converteu o caminho e a revisão ficou com
  `AQUASTATS_ENV_FILE=C:/Program Files/Git/secrets/api.env`. Deploy feito em PowerShell a partir de `../app-deploy`
  (HEAD = origin/main `2745880`): `aquastats-api-00030-nef`, 10 → 50 → 100 %, sem erros; p50 198–206 ms, máx. 212–403 ms
  (um pico isolado de 6,7 s num arranque a frio a 10 %). `00029-fow` apagada; tags `canary`/`rel5` removidas. A revisão
  de diagnóstico não foi precisa (e a `diag5` nunca foi criada: bloqueada pelo classificador).
- [x] **Passo 6 (11/10):** token gerado e enviado sem ser mostrado; primeiro `wrangler secret put EDGE_AUTH_TOKEN` + deploy
  do web a partir de main limpo (versão `8929f16c`), depois o segredo `aquastats-api-env` v2 (v1 + EDGE_AUTH_TOKEN) e a
  revisão `aquastats-api-00036-rob` (10 → 50 → 100 %). Origem direta: 403; `aquastats.net`: 200, p50 188 ms, máx. 212 ms.
- [x] **Passo 7 (11/10):** `ML_CHAMPION=atual`, `ML_SHADOW=on`; `/api/ml-config` → `{"champion":"atual","shadow":true}`.
- [x] Fase E: capturas sintéticas (`docs/img/fase-e-*.jpg`, equipa "Sintético", BD local `aquastats_demo`).

## Passo 9 — agendado para 18/10/2026 10:00 (tarefa `aquastats-passo9-owner`)

- [x] (21/10) Rodar a password de `neondb_owner` (projeto Neon de produção) com `reset_postgres_role_password`; o valor novo
  não é mostrado nem escrito no repo. Atualizar só onde for usado como owner (migrações manuais; a API usa
  `aquastats_api`/`aquastats_auth`, segredo `aquastats-api-env` v2, que não muda).
- [x] (feito antes de 21/10; confirmado no catálogo) Revogar a role antiga `aquastats_app` (BYPASSRLS, usada pela API antes do segredo v2): confirmar nos logs que
  nenhuma ligação a usa há 7 dias, `ALTER ROLE aquastats_app NOLOGIN`, depois `REVOKE` e `DROP ROLE` (irreversível,
  confirmar primeiro).
- [x] (21/10) Verificar `/api/v1/health/ready` (15 pedidos, 200, p50 ~190 ms) e login; apagar `apps/api/.env.owner`.
- Vigilância (passo 8): tarefas `aquastats-vigilancia-24h` (12/10 21:45) e `aquastats-vigilancia-48h-limpeza`
  (13/10 21:45, faz a limpeza final se estiver limpa).

## Natação para o treinador (PR #27, branch `feat/natacao-v2`, 12/10/2026)

- [x] Fase 0: pré-registo do gerador 4.0 (`docs/ml/protocolo.md`)
- [x] Fase 1: `docs/natacao/referencias.md` (fontes datadas; lacunas marcadas)
- [x] Fase 2: gerador 4.0 + invariantes G1–G8; tabela de realismo em `docs/natacao/gerador.md`
- [x] Backtest de confirmação v1.0.1: M1–M3 ✓ (`docs/ml/modelo-atual.md`)
- [x] Fase 3: `docs/natacao/produto-treinador.md`
- [x] Fase 4: perfil do atleta, distribuição de zonas, modelo em "Como se calculou"; testes, tsc, eslint, pytest, build
- [x] Fase 5: indicadores.md, guia-do-treinador.md, ADR 0004, README, CHANGELOG, capturas
- [x] Sinais de treino no "Hoje" (até 8 atletas; falta medir num telemóvel real)
- [x] Análise do treino por série e atleta; plano de prova com parciais-alvo
- [x] Plano de época sintético no seed; bem-estar na demo; conta de atleta ligada a quem treinou por último
- [x] RPE da sessão: 1 toque no calendário do atleta, validado na API (0–10), média de 7 dias no perfil; na demo derivado do treino de cada dia
- [ ] Deploy: só com "autorizo o passo N"
- Demo local: Postgres próprio em 127.0.0.1:5545 (`aquastats_demo`), API 8001, site 127.0.0.1:3002 a partir do
  worktree `../app-demo` (o `next dev` da 3000 e o Postgres da 5544 pertencem a outra sessão; o da 5544 está avariado).
