# Web

Next.js 16 (React 19, TypeScript, Tailwind 4) em Cloudflare Workers via OpenNext. Português europeu com
inglês completo. Pensado para o telemóvel à beira da piscina, com fila offline.

## O que faz

- **Treinador:** "Hoje", construtor de treinos, cronometragem em matriz, "Como correu o treino?", evolução,
  carga, competições e análise de prova, época, equipa, comparação por dia, semana, mês e ano.
- **Atleta:** evolução, objetivos, recordes, bem-estar, histórico e provas, só com os seus dados.
- **Modelo de previsão:** corre no browser, num Web Worker, e prevê cada repetição com intervalo. Depois do treino,
  cada tempo é comparado com o habitual do atleta e com o previsto.
- **PDFs:** plano do treino e tempos do treino (`src/lib/pdf`), gerados no browser.
- **Proxy:** `/api/v1/*` é reencaminhado para a API (cookies, `X-Edge-Auth`, limites de tempo e tamanho).

## Estrutura

```
src/app/
  coach/        calendário e "Hoje", workouts, matrix, competicoes, provas (análise), epoca, team, definicoes
  swimmer/      página do atleta, histórico, treino, provas, definições
  entrar/ confirmar/ repor/ escolher/ aprovar-treinador/   entrada, convites e confirmações
  api/v1/[...path]/route.ts   proxy para a API
src/components/  UI por área: coach, workouts, matrix, analise, season, competicoes, goals, heart-rate,
                 wellness, team, settings, auth, shells (layouts), ui (botões, toasts, confirmações)
src/lib/         lógica pura e testada
  set.ts, workout-text.ts, send-off.ts      treino: estrutura, texto escrito, saídas
  race.ts, race-analysis.ts, rankings.ts    provas, parciais, recordes
  season.ts, morning.ts                     época, vista "Hoje"
  coach-verdict.ts, session-report.ts        variação normal de cada atleta e relatório do treino
  evolution.ts, race-report.ts, coach-analysis.ts   evolução, análise de prova, carga e tempo devido
  ml/                                        modelo de previsão (ver abaixo)
src/i18n/        en.ts: cada texto t("...") em português precisa de entrada em inglês
scripts/         gerador de dados sintéticos e ferramentas de backtest do modelo (ml-*.ts)
```

## Modelo de previsão (`src/lib/ml`)

Um só modelo visível, `rede@1.0`:

- **Base:** `state-model.ts`, `v1.ts` e `v3.ts` (estado hierárquico com filtro de Kalman robusto, por atleta, só com
  os dados do clube), `precision.ts` (um tempo escrito à décima ou ao segundo conta como o meio do intervalo e pesa
  menos), `fatigue.ts` (reserva anaeróbia dentro da série), `calibration.ts` (intervalos conformal).
- **Camada da rede:** `rede/` calcula as features no aparelho, envia as linhas de treino para a API e avalia as
  árvores LightGBM que a API treina todas as noites com todos os clubes (`média = base × exp(Σ folhas)`). Sem modelo
  ou com `ML_REDE=off` (`ml-config.ts`), fica a base.
- **Registo e piloto:** `ledger.ts` (previsões imutáveis, gravadas antes de o tempo existir), `pilot-report.ts`,
  `ml.worker.ts` (execução fora da thread principal), `backtest.ts` e `synthetic*.ts` (validação em sintético).

Estado e limites honestos em [../../docs/ml/README.md](../../docs/ml/README.md).

## Correr e testar

```bash
npm ci
API_URL=http://127.0.0.1:8000 APP_URL=http://127.0.0.1:3000 npm run dev    # http://127.0.0.1:3000
npm test                                                                   # lógica, harness e golden do modelo
npx next typegen && npx tsc --noEmit && npm run lint
npx opennextjs-cloudflare build                                            # build para o Worker
```

Sem uma API a correr, o site abre mas não autentica; os passos para a API e os dados sintéticos estão no
[README da raiz](../../README.md#run-it-locally-synthetic-data-only).
Backtest do modelo: [../../docs/ml/harness.md](../../docs/ml/harness.md). Deploy: [../../docs/runbooks.md](../../docs/runbooks.md).
