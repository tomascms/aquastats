# Aquastats

[![CI](https://github.com/tomascms/aquastats/actions/workflows/ci.yml/badge.svg)](https://github.com/tomascms/aquastats/actions/workflows/ci.yml)
[![CodeQL](https://github.com/tomascms/aquastats/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/tomascms/aquastats/security/code-scanning)
[![Licença: proprietária](https://img.shields.io/badge/licen%C3%A7a-propriet%C3%A1ria-lightgrey)](LICENSE)

**English:** [README.md](README.md)

Gestão de uma equipa de natação para o treinador e os atletas: construtor de treinos, cronometragem em matriz
na beira da piscina, competições e análise de prova, época e carga, objetivos, bem-estar, frequência cardíaca,
recordes e um modelo de previsão de tempos. Feito para o telemóvel, em português europeu com inglês completo.

Site: <https://aquastats.net> · [Documentação](docs/README.md) · Código público para consulta, licença proprietária ([ADR 0001](docs/adr/0001-licenca-e-autoria.md)).

| "Como correu o treino?" | Cronometragem | "Porque correu assim?" | Atleta |
|---|---|---|---|
| ![O que aconteceu neste treino?](docs/img/mobile-session.webp) | ![Matriz de cronometragem](docs/img/mobile-matrix.webp) | ![Análise de prova](docs/img/mobile-race.webp) | ![Página do atleta](docs/img/mobile-swimmer.webp) |

Capturas de um ambiente local com uma **equipa sintética** (nomes "Sintético N"), nunca dados reais.

## Estado do projeto

| Parte | Estado |
|---|---|
| Site e API | Em produção (Cloudflare Workers + Vercel + Neon), a 0 € |
| Isolamento de dados | RLS ativa, duas roles sem `BYPASSRLS`, origem da API fechada ao Worker |
| Modelo de previsão | `rede@1.0` é o único modelo visível; o piloto de janeiro de 2027 é a primeira medição com tempos reais |
| Testes | API (250 testes, 100 deles contra Postgres real) e site (519 testes de lógica e do modelo), tudo no CI |
| Acessibilidade | auditada com axe-core; o que só um leitor de ecrã valida está em [docs/release/acessibilidade.md](docs/release/acessibilidade.md) |

## O problema e para quem

Um treinador cronometra dezenas de repetições por treino, com o telemóvel numa mão e o cronómetro na outra, e
depois quer saber quem está em forma, quem está sobrecarregado e o que esperar na próxima prova. Os atletas
querem ver a sua evolução e os objetivos sem expor os dados aos colegas.

## O que faz

- **Treinos e cronometragem:** séries por bloco, grupos, cronometragem tecla a tecla com fila offline; cada
  gravação é idempotente e ordenada pela hora da edição no dispositivo (sem corridas entre dois treinadores). Um
  tempo pode ser escrito à centésima, à décima ou ao segundo, e a app guarda essa precisão em vez de fingir que é
  exato.
- **Duas comparações por tempo, depois do treino:** face ao que o atleta costuma fazer e face ao que o modelo
  esperava nesse dia (forma e disponibilidade, que uma média não vê). Cada uma diz mais rápido, dentro ou mais lento.
- **Em papel:** o plano do treino sai em PDF para a beira da piscina e, depois do treino, os tempos também.
- **Competições:** inscrições, resultados, ficheiros oficiais (Lenex/PDF, leitura assistida por IA) e
  resultados ao vivo; análise de prova (parciais, frequência, distância por braçada).
- **Treino — "Como correu o treino?":** uma frase de conclusão, "✓ Correu bem" e "→ A melhorar" com o dado, o
  que coincidiu (sono, ginásio, carga) e uma opção para a próxima; cada série num cartão com média, tempo devido,
  regularidade e reps. Cada atleta é comparado com a sua variação normal, com a certeza em palavras.
- **Evolução — "Está a melhorar?":** por tipo de série, as últimas 2 semanas contra as 6 anteriores.
- **Carga — "Como reage este atleta?":** carga, cansaço (esforço, sono, recuperação) e tempos por semana.
- **Prova — "Porque correu assim?":** tempo e diferença ao recorde pessoal, reação e parciais lado a lado com o
  recorde, ritmo de prova e, para o treinador, polimento e preparação.
- **Época:** macrociclos, distribuição de zonas por fase, simulação de polimento.
- **Atleta:** o último treino e as provas escritos para ele (um ponto forte, um foco), objetivos, recordes,
  bem-estar, e uma nota clara sobre o que o treinador vê.

Porquê assim, com as fontes: [docs/natacao/benchmark-visualizacao.md](docs/natacao/benchmark-visualizacao.md) e
[docs/natacao/guia-do-treinador.md](docs/natacao/guia-do-treinador.md). O modelo de previsão está resumido mais
abaixo.

## Estrutura do repositório

```
aquastats/
├── apps/
│   ├── web/          Site (Next.js 16): UI do treinador e do atleta, proxy para a API, modelo de previsão
│   ├── api/          API (FastAPI): regras de negócio, autenticação, RLS, importação de ficheiros oficiais
│   └── ai-worker/    Worker de IA (Cloudflare): lê PDFs de competição e corre as tarefas noturnas
├── docs/             Arquitetura, decisões (ADR), segurança, runbooks, modelo de ML, histórico da release
├── .github/          CI (testes, auditorias, gitleaks), modelos de issue e PR, política de segurança
├── docker-compose.yml  Serviços locais opcionais (Postgres, Redis)
└── CHANGELOG.md
```

Cada app tem o seu README com a estrutura interna e os comandos: [web](apps/web/README.md) ·
[api](apps/api/README.md) · [ai-worker](apps/ai-worker/README.md). O índice da documentação está em
[docs/README.md](docs/README.md).

## Como funciona, em quatro passos

1. **O treinador monta o treino** no construtor: blocos, séries, repetições, distância, intensidade, tempo de
   saída, material (barbatanas, palas…), estilo, parciais. O treino pode ser escrito em texto para o grupo.
2. **À beira da piscina, cronometra na matriz** (atletas em linhas, repetições em colunas). Cada toque grava
   no telemóvel, entra numa fila offline e sincroniza com a API; duas gravações da mesma célula nunca se
   sobrepõem (ganha a edição mais recente).
3. **A app transforma tempos em conclusões:** como correu cada treino face ao normal de cada atleta, se está a
   melhorar, como reage à carga, recordes, objetivos e análise de prova (parciais, reação, ritmo).
4. **Em competição**, importa inscrições e resultados (Lenex ou PDF, com leitura assistida por IA validada
   contra o texto do documento) e segue os resultados ao vivo.

Quem vê o quê é decidido **na base de dados** (RLS por equipa e papel), não só na interface: um atleta só lê
os seus dados e o treinador só lê os da sua equipa.

## Glossário

| Termo | Significado |
|---|---|
| Série / bloco | Conjunto de repetições; um bloco pode repetir-se ("3×") com material diferente por ronda |
| Saída | Tempo de partida de cada repetição (ex.: 1'30" ⇒ parte de 1'30" em 1'30") |
| Parcial (*split*) | Tempo intermédio dentro da repetição ou da prova |
| Piscina curta / longa | 25 m (*scm*) / 50 m (*lcm*): os tempos de uma e de outra não se misturam |
| Intensidade | Suave, A1 a A3, PROG, PA, MAX e ritmos de prova (P50…P400) |
| Erro típico | A variação normal de um atleta na mesma série; uma diferença abaixo dela não é sinal |
| Taper | Redução de volume antes da prova principal |
| Conformal | Método que dá um intervalo com cobertura medida, sem supor a forma do erro |
| RLS | *Row-Level Security*: o Postgres filtra as linhas por equipa e utilizador |

## Arquitetura

```mermaid
flowchart LR
  P[Telemóvel / browser] -->|HTTPS| W[Cloudflare Worker<br/>Next.js 16 via OpenNext]
  W -->|/api/v1/* proxy, X-Edge-Auth| A[Vercel<br/>FastAPI · fra1]
  A -->|aquastats_api · RLS| D[(Neon Postgres 18<br/>eu-central-1)]
  A -->|aquastats_auth · só autenticação| D
  A --> G[Gemini / Worker de IA<br/>leitura de documentos]
  A --> X[Polar · Google OAuth · Resend]
  C[Worker aquastats-ai<br/>tarefas noturnas] -->|backup · retenção · treino do modelo| A
  W -.->|Web Worker no browser| M[Modelo de previsão<br/>base + camada da rede]
  A -.->|últimas árvores treinadas, em cache offline| M
```

**Stack:** Next.js 16 + React (TypeScript) em Cloudflare Workers via OpenNext · FastAPI (Python 3.12) na Vercel
(Hobby, `fra1`) · Neon Postgres 18 com RLS · segredos nas variáveis de ambiente da Vercel e da Cloudflare · Worker de
IA e tarefas (`apps/ai-worker`) · CI no GitHub Actions.

Detalhe, modelo de dados e decisões: [docs/arquitetura.md](docs/arquitetura.md) e [docs/adr/](docs/adr/).

### Trade-offs

| Escolha | O que ganha | O que custa |
|---|---|---|
| Cloudflare Workers (OpenNext) + Vercel Hobby (FastAPI) + Neon, a 0 € | Nenhuma fatura fixa e nenhum cartão associado: a Vercel pausa em vez de cobrar e o Neon suspende o compute quando está parado. Os uploads acima de 4 MB vão por um Vercel Blob privado, o rate limit corre na borda da Cloudflare e um cron de 5 minutos mantém a API acordada ([runbooks](docs/runbooks.md)) | O primeiro pedido depois de o Neon parar espera que ele acorde. O plano Hobby da Vercel é para uso não comercial. Não há alertas automáticos pagos, só logs e uma verificação manual |
| RLS no Postgres | O isolamento entre equipas não depende de cada query estar certa. Uma query sem contexto não devolve nada ([ADR 0002](docs/adr/0002-roles-e-rls.md)) | Cada pedido define utilizador, equipa e papel na transação. Há duas roles de base de dados para gerir. Os testes de isolamento têm de correr contra um Postgres real |
| ML no browser (TypeScript, Web Worker) | Sem servidor de inferência e sem custo por previsão. A navegação nunca espera pelo modelo ([ADR 0003](docs/adr/0003-snapshot-e-modelo-fora-do-main-thread.md)) | O modelo tem de viver em TS. Com 30 atletas × 4 épocas, o primeiro pedido de uma sessão faz um passe completo de cerca de 3 s, e um reload volta a fazê-lo ([ficha do ML §6](docs/ml/README.md)). As bibliotecas Python (LightGBM, MixedLM) ficam no harness offline, onde não bateram o v1 ([caso de estudo](docs/portfolio/caso-ml.md)) |
| Um modelo para todos os clubes: treinado no servidor, corrido no browser | A camada da rede aprende com situações parecidas de outros clubes, e cada clube continua a ler só as suas linhas. Correr o modelo continua grátis e funciona offline, porque o browser guarda as últimas árvores. `ML_REDE` desliga a camada em tempo de execução, sem build, e um clube pode ficar fora do treino (`teams.ml_rede`) ([monitorização](docs/ml/monitorizacao.md)) | O treino tem de caber numa função grátis da Vercel (LightGBM, menos de 300 s). Cada previsão vai para um ledger só de acréscimo antes de o tempo existir, para o modelo poder ser julgado depois, mas ainda não viu tempos reais: o piloto de janeiro de 2027 é a primeira medição |

## Modelo de previsão (resumo honesto)

Cada repetição de treino tem um tempo esperado com intervalo a 80 %, e depois do treino o treinador vê se o atleta
foi mais rápido, igual ou mais lento do que o esperado. Há um só modelo visível, `rede@1.0`, em duas camadas:

- **Base, no aparelho, só com os dados do clube:** modelo de estado hierárquico (filtro de Kalman robusto) por
  atleta, com partilha entre colegas de equipa. Um tempo escrito à décima ou ao segundo conta como o meio do seu
  intervalo e pesa menos do que um escrito à centésima.
- **Camada da rede, treinada no servidor com todos os clubes:** árvores (LightGBM) corrigem a previsão do dia a
  partir de features que o aparelho calcula com o passado do próprio clube: posição na série e descanso, carga, sono
  e recuperação, ginásio, fase da época, dias até à próxima prova, perfil do clube. O tempo final é
  base × exp(correção), com intervalo conformal. Abaixo de 200 reps cronometradas não há modelo da rede e a base
  corre sozinha. Cada clube só lê as suas linhas; só o modelo as vê todas.
- **Onde está, com honestidade:** nos clubes sintéticos cada passo bateu o anterior (primeiro modelo < v1 < v3 <
  abordagem da rede). O modelo da rede que está em produção é diferente do testado (entre clubes, features novas,
  pesos pela precisão) e, por decisão do dono, não foi medido outra vez antes do piloto. O piloto a partir de
  janeiro de 2027 é a primeira medição com tempos reais, julgada só com as previsões gravadas antes de cada tempo
  existir ([pré-registo](docs/ml/piloto-rede-pre-registo.md), aprovado a 2026-12-12). O motor também estima tempos de prova,
  mas isso não aparece na app.

Uma geração anterior (LightGBM com quantis e CQR, efeitos mistos) não bateu o v1.0.1 e parou pela regra
pré-registada: [docs/portfolio/caso-ml.md](docs/portfolio/caso-ml.md). Ficha completa e todas as tentativas:
[docs/ml/README.md](docs/ml/README.md).

## Segurança e privacidade

- Isolamento na base de dados (RLS) com uma role sem BYPASSRLS para os pedidos de equipa e outra só para a
  autenticação; o atleta só vê os seus dados. Verificado por 100 testes contra Postgres real.
- CSP estrita com nonce por pedido (`'strict-dynamic'`, sem scripts inline), HSTS, Turnstile no registo e no login
  verificado na borda, proteção contra SSRF, e a API só aceita tráfego do Worker (`X-Edge-Auth`).
- Apagar um atleta ou uma conta apaga tudo o que lhe pertence, previsões incluídas.
- Sessões HttpOnly/Secure/SameSite, CSRF por origem, argon2id, mensagens de login sem enumeração, rate limit.
- Detalhe e limites conhecidos: [docs/security/](docs/security/). Auditoria própria, não substitui um pentest.

## Desempenho e resiliência (medidos)

Medições locais com uma equipa sintética de 32 atletas × 4 épocas (71 636 tempos), API com a RLS ativa e telemóvel
simulado pelo Lighthouse (4G, CPU 4×). Método, ruído e limites: [docs/release/desempenho.md](docs/release/desempenho.md).

| Medida | Antes | Depois |
|---|---:|---:|
| Matriz de cronometragem: LCP | 21,8 s¹ · 5,6 s² | 3,8 s |
| Matriz de cronometragem: bloqueio do ecrã (TBT) | 10 331 ms¹ · 662 ms² | 40 ms |
| Bytes até a matriz estar pronta | 3,9 MB¹ · 3,2 MB² | 0,4 MB |
| `PUT /times` p95, 20 treinadores com leituras pesadas (`scripts/load_test.py`) | 375 ms² | 121 ms |
| 8 gravações simultâneas da mesma célula | 5 falhavam | 0 falham |

¹ Código original ([diagnóstico](docs/release/fase-a-diagnostico.md)), medido com um conjunto sintético que
incluía uma época futura simulada (mais pesado). ² Código anterior às últimas otimizações, com o conjunto corrigido.

## Correr localmente (com dados sintéticos)

Precisas de Python 3.12, Node 20+ e um Postgres 16+ local (porta à tua escolha, autenticação `trust`).
Tudo o que se segue é local: a API recusa arrancar contra a base de produção e o gerador só escreve dados
inventados ("Sintético N", emails `*.test`).

```bash
# 1. Base local com o esquema completo e as migrações
cd apps/api
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
.venv/Scripts/python scripts/build_local_db.py postgresql://postgres@127.0.0.1:5432/postgres aquastats_demo

# 2. Equipa sintética: 30 atletas, 4 épocas, ~70 mil tempos e 1 800 provas
cd ../web && npm ci
npx tsx scripts/export-synthetic.ts --athletes 30 --seasons 4 --seed 9001 --out ../../.local/synthetic.json
cd ../api && DATABASE_URL=postgresql://postgres@127.0.0.1:5432/aquastats_demo   .venv/Scripts/python scripts/seed_synthetic.py ../../.local/synthetic.json

# 3. API (a RLS tem de estar ligada para as roles aquastats_api e aquastats_auth)
DATABASE_ENABLE_RLS=true APP_ENV=development APP_URL=http://127.0.0.1:3000 API_URL=http://127.0.0.1:8000   DATABASE_URL=postgresql://aquastats_api@127.0.0.1:5432/aquastats_demo   AUTH_DATABASE_URL=postgresql://aquastats_auth@127.0.0.1:5432/aquastats_demo   SESSION_SECRET=local-demo-secret-0123456789abcdef-0123456789   PYTHONPATH=src .venv/Scripts/uvicorn app.main:app --port 8000

# 4. Site
cd ../web && API_URL=http://127.0.0.1:8000 APP_URL=http://127.0.0.1:3000 npm run dev   # http://127.0.0.1:3000
```

Abre `http://127.0.0.1:3000` (não `localhost`) e entra com `treinador@demo.aquastats.test` (vista do treinador) ou `atleta@demo.aquastats.test` (vista do atleta).
A palavra-passe de demonstração está no topo de [`apps/api/scripts/seed_synthetic.py`](apps/api/scripts/seed_synthetic.py)
e só funciona em bases locais.

## Testes

| Comando | O quê |
|---|---|
| `cd apps/api && pytest` | 250 testes da API; com `TEST_ADMIN_DATABASE_URL` (Postgres local) correm também os 100 de RLS, cascatas e corridas |
| `cd apps/web && npm test` | 519 testes da lógica do site e do modelo (incluindo os *golden* e a camada da rede) |
| `cd apps/web && npm run e2e` | Playwright num telemóvel contra a demo: cronometrar, resumo do atleta, prova, relatório do treino, vista do atleta, CSP e acessibilidade (axe) |
| `npx next typegen && npx tsc --noEmit`, `npm run lint` | Tipos e lint |
| `npx tsx scripts/ml-backtest.ts --seeds tune …` | Backtest do modelo (ver [docs/ml/harness.md](docs/ml/harness.md)) |

O CI corre tudo isto com Postgres 18, `pip-audit`, `npm audit` e gitleaks em todo o histórico.

## Deploy e operação

Só comandos oficiais (`wrangler`, `vercel`), corridos por um workflow manual do GitHub: publica só a partir do
`main`, só um commit com o CI verde, primeiro a API e depois o site e o Worker de IA. As migrações são ensaiadas
num ramo de staging do Neon antes da produção. Reversão, restauro e incidentes: [docs/runbooks.md](docs/runbooks.md).

## Roadmap

Piloto do modelo da rede a partir de 4 de janeiro de 2027, com o pré-registo aprovado pelo dono antes disso. Depois,
conforme os dados reais: previsão de provas futuras com intervalo, comparação por escalão, resumo semanal.
Plano completo: [docs/roadmap.md](docs/roadmap.md).

## Licença

Copyright (c) 2026 Tomás Sousa. Código proprietário, todos os direitos reservados ([LICENSE](LICENSE), [ADR 0001](docs/adr/0001-licenca-e-autoria.md)).
Alterações por versão: [CHANGELOG.md](CHANGELOG.md).
