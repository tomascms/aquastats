# Pré-registo do torneio v4 em clubes sintéticos (2026-11-27, antes de qualquer dado dev7)

Spec: `docs/superpowers/specs/2026-11-26-modelo-v4-torneio-design.md` §7.2–§7.4. Este documento fixa concorrentes,
critérios, sementes, N, regras de paragem, hiperparâmetros e os SHA-256 do código, antes de gerar ou ver qualquer clube
de dev7 ou confirm7. Não tem resultados de dev7 nem de confirm7: só os números da afinação em tune7 (secção 8) e do
orçamento (secção 5). Alterações depois do commit: só em adenda datada no fim, nunca no lugar.

**Limite declarado:** tudo é sintético; o veredicto real é o piloto.

## 1. Concorrentes e referência

| Papel | Nome no avaliador | O que é |
|---|---|---|
| Concorrente | `v4.0` | `v4.0 + conformal` da ponte (`apps/web/src/lib/ml/v4.ts`, `apps/web/src/lib/ml/v4/*.ts`), hiperparâmetros da secção 8 |
| Concorrente | `B` | LightGBM sobre os resíduos do v3.0 (`ml/src/aquastats_ml/v4_b.py`), parâmetros da secção 8 |
| Referência a bater | `v3.0` | o v3.0 da ponte, como está |
| Só relatados | `v1.0.1`, `último valor` | correm na mesma ponte; não decidem nada |

## 2. Horizontes

- **Decide:** o horizonte dia.
- **Só relatados:** próxima rep, semana e mês (`outros` em `v4_eval.criteria`: n, ΔMAPE e cobertura por horizonte).
- A cobertura do mês decide só a afirmação de calibração do relatório (spec §7.2: hoje 70–72 %); não decide o torneio.

## 3. Células e estratificação

24 células = `g7_formato.CELL_ORDER` = filosofia × tamanho × densidade, por esta ordem:

1. polarizada|pequeno|baixa, 2. polarizada|pequeno|alta, 3. polarizada|medio|baixa, 4. polarizada|medio|alta,
5. polarizada|grande|baixa, 6. polarizada|grande|alta, 7. limiar|pequeno|baixa, 8. limiar|pequeno|alta,
9. limiar|medio|baixa, 10. limiar|medio|alta, 11. limiar|grande|baixa, 12. limiar|grande|alta,
13. piramidal|pequeno|baixa, 14. piramidal|pequeno|alta, 15. piramidal|medio|baixa, 16. piramidal|medio|alta,
17. piramidal|grande|baixa, 18. piramidal|grande|alta, 19. alta|pequeno|baixa, 20. alta|pequeno|alta,
21. alta|medio|baixa, 22. alta|medio|alta, 23. alta|grande|baixa, 24. alta|grande|alta.

Tamanho: pequeno < 20, médio 20–45, grande > 45 atletas. Estratificação: a semente s de um conjunto vai para
`CELL_ORDER[(s − primeira semente do conjunto) % 24]`. Com N = 984 (secção 5) cada célula tem 41 clubes em dev7 e
41 em confirm7, e todas decidem. Antes da ponte, o executor corre `python -m aquastats_ml.g7_formato <pasta>
--estratificado <primeira>` sobre os clubes gerados; qualquer violação aborta a corrida (secção 6).

## 4. Critérios de ganho (contra o v3.0, horizonte dia)

Unidade: reps plausíveis do par (concorrente, v3.0) com tempo; as reps `vazia` (fallback vazio em algum modelo) saem
do par e são só contadas (total e por célula). Cluster = clube (semente). Implementação: `v4_eval.criteria` e
`v4_eval.decide`, com os valores abaixo (constantes do módulo, congelado na secção 9).

| # | Critério | Valor exato |
|---|---|---|
| (0) | Fugas | `fugasTempo + fugasAtletas.rep + fugasAtletas.dia` = 0, somadas em todos os clubes a partir dos manifests da ponte. Verificação completa em todos os clubes, sem amostragem. Para o B contam as fugas do v3.0 (a sua entrada); a causalidade do próprio B está nos testes de `v4_b` |
| (1) | ΔMAPE agregado | ΔMAPE = média, com peso igual por rep, de APE(concorrente) − APE(v3.0), em pp. IC 95 % BCa por cluster = clube, 2000 reamostragens, `default_rng(0)`. Exige limite superior < 0 **e** estimativa ≤ −0,05 pp |
| (2) | DM-HLN agregado | Série semanal única (média das diferenças por semana desde 2025-09-01), Newey-West Bartlett com ⌊T^(1/3)⌋ desfasamentos, correção HLN, p bicaudal de t(T−1). Exige estatística < 0 **e** p ajustado por Holm < 0,05, com a família {v4.0, B} em dev7 |
| (3) | Não-inferioridade por célula | Em **todas** as 24 células: limite superior do IC 95 % BCa por clube de ΔMAPE < +0,05 pp. Célula sem reps ou com menos de 2 clubes falha |
| (4) | Cobertura | Cobertura do intervalo a 80 % no total do horizonte dia ∈ [77, 83] % (fronteiras inclusivas) |

Ganho = (0) e (1) e (2) e (3) e (4). "Ganho em dev7" de um concorrente que passa = a estimativa de ΔMAPE de (1)
(mais negativa = maior ganho).

**Em confirm7**, o critério (2) é DM-HLN com estatística < 0 e p < 0,05 **sem Holm** (corre um só concorrente:
`decide` com um só nome dá p ajustado = p bruto). Os critérios (0), (1), (3) e (4) ficam iguais.

## 5. Orçamento, N e sementes

- **Medição (Step 1):** 24 clubes de tune7 (20001–20024), caminho completo de dev7 sem a geração: ponte com os 4
  preditores em P = 6 processos, `write_b` e `criteria` para os dois concorrentes. Relógio total 3105,6 s, logo
  t_eff = 3105,6 / 24 = 129,4 s por clube.
- **Regra:** N = min(1000, ⌊48 h / t_eff⌋), arredondado para baixo a múltiplo de 24, com chão de 480; se
  480 × t_eff > 48 h, pára e decide o dono.
- **Conta:** ⌊172 800 / 129,4⌋ = 1335 → min(1000, 1335) = 1000 → 984 (= 41 × 24). 480 × 129,4 s = 17,3 h ≤ 48 h.
- **N = 984** clubes em dev7 e 984 em confirm7.

| Conjunto | Sementes exatas | Uso |
|---|---|---|
| tune7 | 20001–20200 (usadas 20001–20048) | afinação; pode repetir-se; tudo registado |
| dev7 | **21001–21984** | uma corrida por concorrente (v4, depois B) |
| confirm7 | **23001–23984** | uma única vez, só o concorrente escolhido em dev7 |

Ressalva (não muda N): tune7 não é estratificado e 20001–20024 não tem clubes grandes com densidade alta. Uma
projeção log-log do tempo da ponte por clube (pelos reps e atletas) para a mistura estratificada dá cerca de 1,7× o
custo medido, isto é perto de 220 s por clube e perto de 60 h por corrida de dev7 com P = 6. A regra acima usa a medição
e não a projeção.

## 6. Corridas e paragem

1. `--fase dev7 --concorrente v4`: gera dev7 com o CLI selado (SHA verificado), `g7_formato --estratificado 21001`
   (aborta com violações), ponte com os 4 preditores, `criteria` do v4.0 → `docs/ml/results/v4-dev7-v4.json`.
2. `--fase dev7 --concorrente B`: sobre as tabelas da ponte do passo 1 (sem nova geração nem nova ponte), `write_b`
   por clube e `criteria` do B → `docs/ml/results/v4-dev7-B.json`.
3. `--fase decidir-dev7`: `decide` com os dois (Holm) → `docs/ml/results/v4-dev7-decisao.json`.
4. `--fase confirm7 --concorrente <escolhido>`: uma vez, só se a decisão escolheu alguém.

Regras:

- Uma corrida dev7 por concorrente (`check_dev_once("v4-<concorrente>", …)`). Qualquer linha dessa experiência em
  dev7 gasta a corrida, incluindo `inicio` e `aborted`. Repetir só com adenda datada do dono, antes de ver métricas.
- **Paragem:** quem falha em dev7 pára, sem nova corrida nas mesmas sementes.
- Se passarem os dois, só o de maior ganho em dev7 (secção 4) vai a confirm7. A confirmação corre uma vez e é relatada,
  passe ou não.
- Se nenhum passar, confirm7 não corre e fica por gastar.
- confirm7 é de uso único (`check_confirm7` e `assertSingleConfirmation` da ponte, com o token da linha `inicio`). Uma
  linha `inicio` ou `aborted` em confirm7 também a gasta.
- Antes de cada corrida dev7 ou confirm7, o executor verifica que este ficheiro e todos os ficheiros da tabela da
  secção 9 estão iguais ao commitado (`congelado()`); se algum mudou, recusa.

## 7. Comandos (de `ml/`, com `AQUASTATS_G7_SELADO` e `UV_NATIVE_TLS=1` no ambiente)

```
uv run python scripts/torneio_v4.py --fase dev7 --concorrente v4
uv run python scripts/torneio_v4.py --fase dev7 --concorrente B
uv run python scripts/torneio_v4.py --fase decidir-dev7
uv run python scripts/torneio_v4.py --fase confirm7 --concorrente <v4|B>
```

`--workers` (processos da ponte, por omissão 6) só muda o relógio, não as previsões.

## 8. Hiperparâmetros congelados

**v4** (`V4_DEFAULT_HYPER` em `apps/web/src/lib/ml/v4/model.ts`; um clube novo arranca destes valores):

| Chave | Antes da afinação | Congelado |
|---|---|---|
| form.qLevel | 1e-6 | 1e-6 |
| form.qTrend | 1e-9 | **1e-10** |
| form.phi | 0,98 | 0,98 |
| form.p0Level | 2,5e-3 | 2,5e-3 |
| form.p0Trend | 1e-7 | 1e-7 |
| nu | 4 | **8** |
| refitDays | 28 | **14** |
| iterations | 3 | **1** |
| kappaScale | 20 | **80** |
| lambdaClub | 100 | **10** |

**B** (`ml/src/aquastats_ml/v4_b.py`): `LGB_PARAMS` = objective `regression`, n_estimators 200, learning_rate
**0,025** (era 0,05), num_leaves 15, min_child_samples **20** (era 50), subsample 0,8, subsample_freq 1,
colsample_bytree **0,5** (era 0,8), reg_lambda **100** (era 1), n_jobs 1, deterministic, force_row_wise,
`random_state` = semente do clube. Fixos pelo spec ou não afinados: MIN_TREINO 200, PASSO_DIAS 28 (reajuste mensal,
spec §7.3), JANELA_CONFORMAL 56, MIN_CONFORMAL 20, QUANTIL_CONFORMAL 0,8.

**Como se afinou** (só tune7 20001–20048, nunca dev7 nem confirm7; 68 pontos, cada um com linha em `runs.jsonl`,
pastas em `.local/ml/g7/afinar/`, nunca a pasta canónica `.local/ml/g7/obs/tune7`):

- Critério de escolha: MAPE (%) do horizonte dia nas 48 sementes, com peso igual por rep.
- Busca por coordenadas, um parâmetro de cada vez à volta do melhor ponto da ronda anterior; grelha validada antes
  de correr (ruído de processo > 0, refitDays ∈ {7, 14, 28}).
- **v4**, ronda 1 à volta das constantes iniciais (MAPE 75,48 %): todos os pontos entre 11,68 % e 368,5 %. O MAPE
  vem dominado por poucas reps com previsões explosivas (secção 8.1). Ronda 2: combinações e vizinhos; `iterations 1`
  dá 2,957 %. Ronda 3 à volta de `iterations 1`: `refitDays 7` dá 2,923 % e `refitDays 14` 2,943 %. `refitDays 7`
  fica de fora porque falha o teto de tempo (v4/v1.0.1 = 2,02 > 2 em `ml-v4-tempo.ts`); com `refitDays 14` a razão é
  1,32. Ronda 4 à volta de {iterations 1, refitDays 14}: qTrend 1e-10, lambdaClub 10, nu 8 e kappaScale 80 melhoram
  cada um ≤ 0,004 pp. A combinação dos quatro dá **2,936 %** (v3.0 nas mesmas sementes: 3,169 %). Razão de tempo com
  os valores congelados: **1,39**.
- **B**, sobre as tabelas v3.0 da ponte de 20001–20048 (pasta `v4-22ba79a77e`). Ponto inicial 2,952 %. Ronda 1:
  learning_rate 0,025, n_estimators 100, colsample 0,5 e reg_lambda 10 melhoram. Rondas 2 e 3: combinações e
  reg_lambda 30–1000. Escolhido {learning_rate 0,025, colsample_bytree 0,5, reg_lambda 100, min_child_samples 20}:
  **2,900 %** (v3.0 3,187 % no mesmo conjunto de reps).
- A tabela completa dos 68 pontos está na secção 8.2; cada ponto tem a sua linha `torneio_v4:afinar` em
  `docs/ml/runs.jsonl`. Uma corrida de ensaio numa só semente (20002) abortou no avaliador, porque o BCa precisa de
  ≥ 2 clubes; ficou registada como `aborted`.

### 8.1 Ressalva do v4 (medida em tune7, fica para o relatório)

Com qualquer valor da grelha, o v4 dá em algumas sessões previsões muito acima do tempo real. Com as constantes
iniciais: 345 reps com previsão > 3× o tempo real, em 16 sessões-dia de 12 dos 48 clubes, 30 delas > 100×. 63 % são
na primeira semana da época e 29 % têm `returnFromBreak` = 1 (4 % em todas as reps). `iterations 1` corta as > 100×
(0 em 48 clubes), mas ficam 253 reps > 3× e 78 > 10×, 84 % na primeira semana. Nenhum hiperparâmetro da grelha as tira.
Em dev7, com 984 clubes, é provável que voltem a aparecer e pesem no ΔMAPE de (1). Fica como está: o código do v4 não
muda depois deste pré-registo.

### 8.2 Todos os pontos da afinação (ordem de corrida)

O ponto 1 é a medição do Step 1 (20001–20024, os 4 preditores); o ponto 2 é o centro da ronda 1 do v4 e dá as
tabelas v3.0 que o B usa. MAPE do v4.0 sobre as reps sem fallback vazio do v4.0; MAPE do B sobre as do par v3.0/B.

| # | Pasta | Sementes | Mudança face às constantes iniciais | MAPE do concorrente (%) |
|---|---|---|---|---|
| 1 | v4-6f3b25a8fe | 20001–20024 | v4.0 `{}` | 152.3098 |
| 2 | v4-22ba79a77e | 20001–20048 | v4.0 `{}` | 75.4784 |
| 3 | v4-bae0afd429 | 20001–20048 | v4.0 `{"form": {"qLevel": 1e-07}}` | 92.9432 |
| 4 | v4-abbefeba94 | 20001–20048 | v4.0 `{"form": {"qLevel": 1e-05}}` | 43.1910 |
| 5 | v4-d7bc157677 | 20001–20048 | v4.0 `{"form": {"qTrend": 1e-10}}` | 82.2991 |
| 6 | v4-36e453872d | 20001–20048 | v4.0 `{"form": {"qTrend": 1e-08}}` | 11.6814 |
| 7 | v4-2b59497fec | 20001–20048 | v4.0 `{"form": {"phi": 0.95}}` | 109.8466 |
| 8 | v4-5fcc8186ba | 20001–20048 | v4.0 `{"form": {"phi": 0.995}}` | 12.5864 |
| 9 | v4-0bb0c6a3fe | 20001–20048 | v4.0 `{"nu": 3}` | 68.5349 |
| 10 | v4-a3363d09e0 | 20001–20048 | v4.0 `{"nu": 8}` | 93.3108 |
| 11 | v4-4da0d65d7f | 20001–20048 | v4.0 `{"kappaScale": 5}` | 83.4085 |
| 12 | v4-cd1688fcc7 | 20001–20048 | v4.0 `{"kappaScale": 80}` | 70.2939 |
| 13 | v4-29a223dc60 | 20001–20048 | v4.0 `{"lambdaClub": 10}` | 75.4339 |
| 14 | v4-1d07e0bcbf | 20001–20048 | v4.0 `{"lambdaClub": 1000}` | 76.1170 |
| 15 | v4-e73b28a63d | 20001–20048 | v4.0 `{"iterations": 2}` | 12.2150 |
| 16 | v4-7221433a7e | 20001–20048 | v4.0 `{"iterations": 5}` | 368.5410 |
| 17 | v4-8dbf3656cf | 20001–20048 | v4.0 `{"refitDays": 14}` | 75.1937 |
| 18 | v4-acca440c9c | 20001–20048 | v4.0 `{"refitDays": 7}` | 75.1652 |
| 19 | B-67ab331966 | 20001–20048 | B `{}` | 2.9524 |
| 20 | B-e3390a81a5 | 20001–20048 | B `{"num_leaves": 7}` | 2.9534 |
| 21 | B-61a0cbdcfb | 20001–20048 | B `{"num_leaves": 31}` | 2.9626 |
| 22 | B-3580a6fa7e | 20001–20048 | B `{"min_child_samples": 20}` | 2.9592 |
| 23 | B-54c5e08f65 | 20001–20048 | B `{"min_child_samples": 200}` | 2.9560 |
| 24 | B-be142c7fa7 | 20001–20048 | B `{"n_estimators": 100}` | 2.9343 |
| 25 | B-a4b2725557 | 20001–20048 | B `{"n_estimators": 400}` | 2.9792 |
| 26 | B-e0a3a1448c | 20001–20048 | B `{"learning_rate": 0.025}` | 2.9284 |
| 27 | v4-30956c131d | 20001–20048 | v4.0 `{"form": {"qLevel": 1e-05, "qTrend": 1e-08, "phi": 0.995}, "nu": 3, "kappaScale": 80, "iterations": 2}` | 6.0700 |
| 28 | B-1ef83459ba | 20001–20048 | B `{"learning_rate": 0.1}` | 3.0008 |
| 29 | B-6fe4139b67 | 20001–20048 | B `{"reg_lambda": 0.1}` | 2.9507 |
| 30 | B-a061b1e16e | 20001–20048 | B `{"reg_lambda": 10.0}` | 2.9447 |
| 31 | B-2e6bdba635 | 20001–20048 | B `{"colsample_bytree": 0.5}` | 2.9348 |
| 32 | B-0bc9168011 | 20001–20048 | B `{"colsample_bytree": 1.0}` | 2.9681 |
| 33 | v4-8c58b0479b | 20001–20048 | v4.0 `{"form": {"qTrend": 1e-08, "phi": 0.995}, "iterations": 2}` | 4.4765 |
| 34 | B-6fd702ea11 | 20001–20048 | B `{"learning_rate": 0.0125}` | 2.9217 |
| 35 | B-5fb9be7f83 | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5}` | 2.9130 |
| 36 | B-b83509154e | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 10.0}` | 2.9088 |
| 37 | B-1546c05373 | 20001–20048 | B `{"learning_rate": 0.025, "n_estimators": 100}` | 2.9233 |
| 38 | B-3245aa338e | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 10.0, "n_estimators": 100}` | 2.9166 |
| 39 | B-9fc2045917 | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 30.0}` | 2.9056 |
| 40 | v4-71ba4c697d | 20001–20048 | v4.0 `{"form": {"qTrend": 1e-08}, "iterations": 2}` | 4.9639 |
| 41 | B-a91e4b37cd | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.3, "reg_lambda": 10.0}` | 2.9263 |
| 42 | B-805b9b51a9 | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 10.0, "num_leaves": 7}` | 2.9196 |
| 43 | B-8bb71da20d | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 100.0}` | 2.9012 |
| 44 | B-ebcb25e64d | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 300.0}` | 2.9017 |
| 45 | B-624aa9f354 | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 1000.0}` | 2.9102 |
| 46 | B-fd6c41e304 | 20001–20048 | B `{"learning_rate": 0.05, "colsample_bytree": 0.5, "reg_lambda": 100.0}` | 2.9179 |
| 47 | v4-9cb54e55c9 | 20001–20048 | v4.0 `{"form": {"qTrend": 1e-07}}` | 4.9489 |
| 48 | B-6960e0b716 | 20001–20048 | B `{"learning_rate": 0.025, "colsample_bytree": 0.5, "reg_lambda": 100.0, "min_child_samples": 20}` | 2.8999 |
| 49 | v4-d154d68a27 | 20001–20048 | v4.0 `{"form": {"phi": 0.999}}` | 11.7089 |
| 50 | v4-3f362a63d1 | 20001–20048 | v4.0 `{"iterations": 1}` | 2.9568 |
| 51 | v4-632f08e0fc | 20001–20048 | v4.0 `{"iterations": 1, "form": {"qTrend": 1e-08}}` | 2.9673 |
| 52 | v4-d2a7c58144 | 20001–20048 | v4.0 `{"iterations": 1, "form": {"phi": 0.995}}` | 2.9541 |
| 53 | v4-e94e9b1bf4 | 20001–20048 | v4.0 `{"iterations": 1, "form": {"qTrend": 1e-08, "phi": 0.995}}` | 2.9849 |
| 54 | v4-3fbb4bfe9a | 20001–20048 | v4.0 `{"iterations": 1, "form": {"qLevel": 1e-05}}` | 2.9896 |
| 55 | v4-6a7b791bfc | 20001–20048 | v4.0 `{"iterations": 1, "nu": 3}` | 2.9579 |
| 56 | v4-a8702e7896 | 20001–20048 | v4.0 `{"iterations": 1, "kappaScale": 80}` | 2.9567 |
| 57 | v4-f20a7c710e | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14}` | 2.9432 |
| 58 | v4-64adc6390a | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 7}` | 2.9227 |
| 59 | v4-5be1260091 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "form": {"phi": 0.995}}` | 2.9437 |
| 60 | v4-3be9bfdd18 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "kappaScale": 80}` | 2.9429 |
| 61 | v4-617fdc366e | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "form": {"qLevel": 1e-07}}` | 2.9465 |
| 62 | v4-9cf1765264 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "form": {"qTrend": 1e-10}}` | 2.9395 |
| 63 | v4-f47d7b00f4 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "nu": 8}` | 2.9425 |
| 64 | v4-e4095a218b | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "kappaScale": 5}` | 2.9435 |
| 65 | v4-a5a5d64b1d | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "lambdaClub": 10}` | 2.9411 |
| 66 | v4-56e97c0226 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "lambdaClub": 1000}` | 2.9435 |
| 67 | v4-71f685ae2c | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "form": {"qTrend": 1e-10}, "lambdaClub": 10}` | 2.9374 |
| 68 | v4-0b5a251145 | 20001–20048 | v4.0 `{"iterations": 1, "refitDays": 14, "form": {"qTrend": 1e-10}, "lambdaClub": 10, "nu": 8, "kappaScale": 80}` | 2.9363 |

## 9. SHA-256 do código congelado

SHA-256 dos bytes commitados (`git show HEAD:<caminho> | sha256sum`; o repositório guarda LF). O executor recusa dev7
e confirm7 se algum mudar.

| Ficheiro | SHA-256 |
|---|---|
| `apps/web/src/lib/ml/v4/features.test.ts` | `03504f74b86ef76b2cd1727483406c4a211602bec60401b1c3667d68cfd445bc` |
| `apps/web/src/lib/ml/v4/features.ts` | `df88487fd81fe5d6ae14a059c0a1f307baf71baa8537c66ac7dcb1954e66134d` |
| `apps/web/src/lib/ml/v4/form.test.ts` | `f162b1e97fd5bdaa1f93c6588d57ce0f76df68910b42377539e14a4fe2b0a581` |
| `apps/web/src/lib/ml/v4/form.ts` | `20f2472710dbaae0a19f95bf70a6cf047d6e7493c227376f0b32a714e9715d9b` |
| `apps/web/src/lib/ml/v4/model.ts` | `1db4feab282038735b8335d6590783be84c474fbc0045878a98268ce49176cf2` |
| `apps/web/src/lib/ml/v4/pool.test.ts` | `d6bba38a07d0a584391fdb42e968b005f1cf56ee05b316d88c63bf3e3311674f` |
| `apps/web/src/lib/ml/v4/pool.ts` | `fdabbf8799838fbb15d6de7af787ea0b27da4d6430048575ad5540ccef711b66` |
| `apps/web/src/lib/ml/v4/session.test.ts` | `2790bc8844e98bc7a9bd5883c23322fe527013d10aa2cd7eada6b90008717691` |
| `apps/web/src/lib/ml/v4/session.ts` | `aff154a9370251050885e46399d493654830cced3794cb523a5cc79a3c1fc467` |
| `apps/web/src/lib/ml/v4.ts` | `dcd8a06ea80dc0bf0296405dd7c16b749397a2084a39d1806e7a75bd1ef025b8` |
| `ml/src/aquastats_ml/v4_b.py` | `3c7e451dda5b77919f987e3e203b06145554412b296c9507d30d693cdf77d66a` |
| `ml/src/aquastats_ml/v4_eval.py` | `7a008e570371f3dfaaed3a2e190396afd0a66e94507ae5cef883c0fdccb0843e` |
| `apps/web/scripts/ml-g7-ponte.ts` | `2662e453f3a903b991a14b4550dad77b968e6342fa4ec54da5be3a4628551e48` |
| `ml/scripts/torneio_v4.py` | `fe9e3bd79280b82d9d2d3cb1cae7dddfc9e542458a138e60863ce5ebcdf26e11` |
| `ml/src/aquastats_ml/stats.py` | `694a2931c583f762441165a54bc1e188b2c4eb1cc782fd7bef0037925d948b56` |
| `ml/src/aquastats_ml/fallback.py` | `f99222a641013edde0308edf7ffc8d27c232cf9efd860add9c25580ba9d40313` |
| `ml/src/aquastats_ml/g7_formato.py` | `cf5a673f901ae03f26278ccac1a4cdc073d31f22ae954917c8689c40bd38147a` |

## 10. Gerador 7

Hashes copiados de `docs/ml/gerador-7.sha256` (o executor e a ponte verificam-nos antes de gerar ou correr):

| Ficheiro selado | SHA-256 |
|---|---|
| gerador7.py | `87651a007ae9cdaa77e7dfde8d0ef2223b4050210347762c3311765c725837cb` |
| gerar7.py | `5c2fdbb058766b1096c5f1dbc197fc1e8277de33b42d7a8156879b4ce325453b` |
| bateria7.py | `f5e3ab8f85f91b54c5b6de1f698e4cb08df1e71f2ed9a555aec70fdae89d0d7b` |

Gerador versão 7.0. A pasta selada só se passa pela variável de ambiente `AQUASTATS_G7_SELADO`; nunca se lê nem se
lista, só se calcula o hash dos bytes e se executa.

## Adenda 2026-11-28 (antes de dev7)

Corrige um defeito do v4 antes de qualquer dado dev7. Para o v4, substitui a secção 8 (incluindo a frase da 8.1 de que
o código não muda) e acrescenta linhas à tabela da secção 9. O resto do pré-registo fica como estava. O B não muda
(`v4_b.py` e `LGB_PARAMS` iguais).

### A.1 Defeito, causa e correção

**Defeito.** Com os valores da secção 8, o v4.0 dava previsões explosivas no arranque a frio. Os números são de tune7
20001–20048, horizonte dia, reps plausíveis sem fallback vazio do v4.0:

- 1389 reps com previsão > 3× ou < 1/3 do tempo real; o v3.0 tem 53 nas mesmas reps;
- 177 reps > 10× ou < 1/10; o v3.0 tem 0;
- 92 % destas reps são da primeira semana da época.

A secção 8.1 só contava o lado de cima (> 3×).

**Causa 1: o declive do perfil**, em `apps/web/src/lib/ml/v4/model.ts`, `fitCore` → `offsetStep` (WLS do perfil
intercepto + γ·ld + intensidade + estilo).

- Um clube que só nadou uma distância não identifica γ.
- O ridge proporcional de 1e-9 reparte então o nível m entre o intercepto e o declive (γ ≈ m/(2·ld)).
- A extrapolação a distâncias nunca vistas explode.

Caso traçado: semente 20011, a003, 2025-09-05, 25 m costas, 17,07 s.

- O único grupo visto era scm|200|free|A1 (ld 0,693, c 5,120).
- O perfil ficou 2,562 + 3,691·ld.
- Para 25 m (ld −1,386) isto dá −2,554 em log, isto é 0,08 s (razão 0,005).

Esta causa explica 1294 das 1389 reps > 3× e 170 das 177 > 10×.

**Causa 2: colunas de contexto raras**, em `betaStep`, `level`.

- Os desvios grupo de treino → clube e atleta → grupo só tinham a variância de `ebTau2`.
- Com 5 grupos e estimativas brutas dispersas, essa variância não encolhe nada.
- Uma coluna rara constante num grupo sem eventos absorve o resíduo médio do grupo, amplificado por 1/(p·isd).
- No dia em que a coluna dispara, a previsão explode.

Caso traçado: semente 20023, a050, 2025-11-01, 50 m livres, 39,29 s, previsto 1501,6 s (38×).

- `sleepBelow` padronizado valia 20,52.
- O β do atleta era 0,173 (o do clube, 1,3e-4).
- Somava +3,55 em log.
- No dia do ajuste, os β brutos dos 5 grupos eram 0,0003, −0,017, −0,189, 0,008 e 0,208, com τ² = 0,019.
- O grupo de a050 nunca tinha tido o evento.

Esta causa explica 53 das 1389 reps (7 das > 10×). As restantes 42 são tempos mal registados (p. ex. 25 m em cerca
de 51 s), que o v3.0 também falha.

**Correção**, no mesmo sítio por onde passam todos os caminhos de previsão. Sem clamp e sem guarda defensiva:

1. **`offsetStep`**: prior γ ~ N(1, 0,1²) no declive do perfil. A priori, o tempo cresce em proporção à distância
   (ritmo constante). A média 1 e o desvio 0,1 são constantes do modelo: três alternativas foram avaliadas em tune7
   (tabela abaixo) e não foram adotadas.
2. **`betaStep`, `level`**: a variância de cada nível passa a 1/(1/τ²_EB + λ/σ̄²). O desvio face ao pai também leva o
   prior do ridge do clube, N(0, σ̄²/λ), e `lambdaClub` passa a governar os três níveis.

**Teste** (`apps/web/src/lib/ml/v4.test.ts`, "arranque a frio…"): num clube sintético, o 1.º dia tem só reps de 200 m e
o 2.º as outras distâncias. A pior razão previsto/real no 2.º dia era 0,0157 antes da correção e passou a 0,651.

**Diagnóstico** (proxy do horizonte dia com os valores da secção 8, 20001–20048; reproduz exatamente o ponto 68 da 8.2):

| Variante | > 3× ou < 1/3 | > 10× ou < 1/10 | MAPE (%) |
|---|---|---|---|
| sem correção | 1389 | 177 | 2,9363 |
| só 1 | 102 | 7 | 2,7889 |
| só 2 | 1336 | 170 | 2,9039 |
| **1 + 2** | **49** | **0** | **2,7565** |
| 1 + 2, desvio de γ 0,0316 | 48 | 0 | 2,7512 |
| 1 + 2, desvio de γ 0,316 | 49 | 0 | 2,7559 |
| 1 + 2, média de γ 1,05 | 49 | 0 | 2,7424 |

As constantes do prior de γ foram avaliadas e não foram adotadas. A maior diferença de MAPE face a 1 + 2 é 0,0141 pp
(2,7565 − 2,7424 com os valores da tabela).

Proxy: `apps/web/scripts/ml-v4-variantes.ts`, com `apps/web/scripts/ml-v4-variantes-modelo.ts` (o `model.ts` de 26f7218
com cada variante ligável). Há uma linha `ml-v4-variantes` em `docs/ml/runs.jsonl` por variante, as 15 que correram
(as da tabela e B, 1 + B, 1 + C, 1 + D, 1 + B + C, 1 + B + D, 1 + B + C + D e 1 + B + 2). As variantes correram em
rascunho antes de os scripts estarem no repositório. As linhas foram registadas depois (`"registadoDepois":
"2026-11-28"`), com o SHA-256 dos dois scripts commitados e os números do rascunho. Os scripts commitados reproduzem
byte a byte as linhas por semente de "sem correção" (20001, 20002) e de 1 + 2 (20023).

Três outras correções foram testadas e ficaram de fora, porque 1 + 2 chega e é a mais simples:

- centrar as colunas dentro do atleta;
- efeito de sessão aleatório por bloco atleta-sessão;
- `ebTau2` sem o teto da variância amostral.

### A.2 Contagens antes e depois

Reps: tune7 20001–20048, horizonte dia, reps plausíveis sem fallback vazio do v4.0 (1 630 780 reps, as do MAPE do
torneio).

| | v3.0 | v4.0, constantes iniciais (`v4-22ba79a77e`) | v4.0, secção 8 (`v4-0b5a251145`) | v4.0, esta adenda (`v4-a185fa6dcc`) |
|---|---|---|---|---|
| > 3× ou < 1/3 | 53 | 1510 (345 acima, 1165 abaixo) | 1389 (251 acima, 1138 abaixo) | **53** (0 acima, 53 abaixo) |
| > 10× ou < 1/10 | 0 | 217 | 177 | **0** |
| > 100× ou < 1/100 | 0 | 113 | 76 | 0 |
| MAPE (%) | 3,1692 | 75,4784 | 2,9363 | **2,6483** |

O v3.0 nas suas próprias reps (1 637 837) dá 54, 0 e 3,1871 %.

Contagens de `ml/scripts/contar_explosoes_v4.py`, uma linha `contar_explosoes_v4` em `docs/ml/runs.jsonl` por coluna do
v4.0. Nas três, o v3.0 conta-se nas mesmas reps do v4.0 (`"mesmasReps": true`, 1 630 780 reps) e sai da pasta
`v4-22ba79a77e`. Os números refeitos com o script do repositório são iguais aos desta adenda antes da refeitura. As três
linhas correram com o script em disco antes do commit; o commit 48875ba guarda-o sem mudanças.

As 53 reps que ficam são todas < 1/3 (a pior é 0,184), em 53 sessões de 19 clubes, 2 % na primeira semana. O v4 prevê
o tempo habitual e o tempo registado é cerca de 3× maior (p. ex. 50 m em 106 s). O v3.0 também falha por mais de 3× em
44 delas.

Aceitação, verificada nestas reps:

- 0 reps > 10× ou < 1/10;
- 53 ≤ 53 reps > 3× ou < 1/3 (v4.0 face ao v3.0);
- MAPE 2,6483 % < 3,1692 %.

### A.3 Reafinação

- Só tune7 20001–20048 e só o v4.0 (`--preditores v4 --workers 12`).
- Cada ponto numa pasta própria em `.local/ml/g7/afinar/`, com a sua linha `torneio_v4:afinar` em `docs/ml/runs.jsonl`.
- Ponto de partida: os valores da secção 8 com a correção.
- Busca por coordenadas só em `lambdaClub` (a correção põe-no a governar os três níveis de β) e em `iterations`.
- Relógio: 07:42–12:25 UTC, 4 h 43 min, abaixo do teto de 6 h.
- Escolha: o menor MAPE com razão de tempo v4/v1.0.1 ≤ 2 (`ml-v4-tempo.ts`).

Razões de tempo medidas:

- {iterations 5, lambdaClub 100}: 2,39, fora;
- {iterations 3, lambdaClub 100}: 1,97, medida para saber se a ronda 3 devia ficar em `iterations` 3;
- ponto escolhido: 1,89.

`iterations` 4 não se mediu: o tempo cresce com as iterações, e o ponto 9 já perdia para o ponto 7 em MAPE.

| # | Pasta | Sementes | Mudança face aos valores da secção 8 (com a correção) | MAPE do v4.0 (%) | Ponte por clube (s) |
|---|---|---|---|---|---|
| 1 | v4-b94754b5e9 | 20001–20048 | `{}` | 2.7565 | 15.20 |
| 2 | v4-faed53890a | 20001–20048 | `{"lambdaClub": 1}` | 2.7653 | 15.28 |
| 3 | v4-48e3e8d30d | 20001–20048 | `{"lambdaClub": 3}` | 2.7599 | 14.74 |
| 4 | v4-0624550ce1 | 20001–20048 | `{"lambdaClub": 30}` | 2.7539 | 15.24 |
| 5 | v4-576cc54df1 | 20001–20048 | `{"lambdaClub": 100}` | 2.7508 | 14.95 |
| 6 | v4-ce7f1c6990 | 20001–20048 | `{"iterations": 2}` | 2.7104 | 17.35 |
| 7 | v4-71dd0ecf29 | 20001–20048 | `{"iterations": 3}` | 2.6692 | 19.80 |
| 8 | v4-c062ec2c66 | 20001–20048 | `{"iterations": 5}` | 2.6667 | 23.55 |
| 9 | v4-fb5c8c0b36 | 20001–20048 | `{"iterations": 4}` | 2.6710 | 20.83 |
| 10 | v4-e6219f3658 | 20001–20048 | `{"iterations": 5, "lambdaClub": 100}` | 2.6525 | 23.95 |
| 11 | v4-297b9628d5 | 20001–20048 | `{"iterations": 3, "lambdaClub": 100}` | 2.6548 | 19.01 |
| 12 | v4-ff4c772a03 | 20001–20048 | `{"iterations": 2, "lambdaClub": 100}` | 2.6959 | 18.03 |
| 13 | v4-2fde0e3777 | 20001–20048 | `{"lambdaClub": 300}` | 2.7477 | 15.92 |
| 14 | v4-946f23b8e3 | 20001–20048 | `{"lambdaClub": 1000}` | 2.7455 | 15.82 |
| 15 | v4-cf846ce729 | 20001–20048 | `{"iterations": 3, "lambdaClub": 300}` | 2.6507 | 20.40 |
| 16 | **v4-a185fa6dcc** | 20001–20048 | **`{"iterations": 3, "lambdaClub": 1000}`** | **2.6483** | 20.41 |
| 17 | v4-4e969abe63 | 20001–20048 | `{"iterations": 3, "lambdaClub": 3000}` | 2.6488 | 20.46 |
| 18 | v4-357f332289 | 20001–20048 | `{"iterations": 3, "lambdaClub": 10000}` | 2.6509 | 20.65 |

Rondas: 1 = pontos 1–8, 2 = 9–14, 3 = 15–16, 4 = 17–18. O ponto 16 é o menor MAPE de toda a busca e cumpre a razão de
tempo.

Código da reafinação. As linhas `torneio_v4:afinar` dizem commit 26f7218 e `"dirty": true`, porque a correção ainda não
estava commitada. O código que correu é o `model.ts` de cdef094 com duas diferenças:

- `V4_DEFAULT_HYPER` ainda com `iterations` 1 e `lambdaClub` 10, os valores da secção 8. Cada ponto sobrepõe-lhes a sua
  mudança.
- Dois comentários com o texto anterior: "γ = m/(2·ld)" e "variâncias da diagonal por ebTau2, combinadas com o ridge
  do clube".

Os outros ficheiros de `CODIGO_V4` são iguais em 26f7218 e em cdef094. Com esse código, `chave_v4` dá de novo as
pastas dos pontos 1, 7, 14, 15, 16 e 18 (uma ou duas de cada ronda). A chave inclui o SHA-256 de cada ficheiro de
`CODIGO_V4`.

### A.4 Valores congelados do v4 (substituem a secção 8)

São os de `V4_DEFAULT_HYPER` em `apps/web/src/lib/ml/v4/model.ts`.

| Chave | Secção 8 | Congelado nesta adenda |
|---|---|---|
| form.qLevel | 1e-6 | 1e-6 |
| form.qTrend | 1e-10 | 1e-10 |
| form.phi | 0,98 | 0,98 |
| form.p0Level | 2,5e-3 | 2,5e-3 |
| form.p0Trend | 1e-7 | 1e-7 |
| nu | 8 | 8 |
| refitDays | 14 | 14 |
| iterations | 1 | **3** |
| kappaScale | 80 | 80 |
| lambdaClub | 10 | **1000** |

Constantes novas do modelo, avaliadas e não adotadas (A.1): prior do declive do perfil γ ~ N(1, 0,1²).

**Puxamento de β, medido.** A secção 7.2 do desenho diz que o puxamento de β é aprendido com os dados. Com os valores
congelados, não é bem assim.

- Medição: tune7 20001–20012, horizonte dia, última iteração de cada ajuste, 12 colunas de contexto padronizadas.
- Instrumento: uma cópia de rascunho do `model.ts` com uma linha de registo em `level`. O `model.ts` não mudou.
- Registo: linha `medir-puxamento-beta` em `docs/ml/runs.jsonl`.
- "1.ª quinzena" são os ajustes dos primeiros 14 dias de dados do clube. "Último terço" é o último terço dos dias de
  ajuste.

Ordens de grandeza (mediana, e entre parênteses os quantis de 10 % e 90 %):

- σ̄², a média de σ² dos atletas treinados: 2,95e-4 (2,4e-4 a 4,3e-4).
- Precisão do prior do ridge, λ/σ̄²: 3,4e6 (2,4e6 a 4,1e6).

Qual dos dois termos de 1/τ² = 1/τ²_EB + λ/σ̄² manda, por coluna e ajuste:

- **O chão do EB manda.** 1/τ²_EB está no chão de `ebTau2` (τ² = 1e-8, precisão 1e8) em 79 % das colunas dos grupos e
  68 % das dos atletas. Na 1.ª quinzena, 89 % e 97 %. Aí o β fica preso ao do pai e λ quase não conta.
- **O ridge manda** (λ/σ̄² > 10 × 1/τ²_EB) em 7 % das colunas dos grupos e 11 % das dos atletas.
  - Nessas colunas o EB vê dispersão entre unidades. O puxamento é, na prática, um ridge de força fixada por λ.
  - É o caso da causa 2: 1/τ²_EB ≈ 53 (τ² = 0,019) contra λ/σ̄² da ordem de 10⁶.
  - O menor 1/τ²_EB medido é 0,49 (atletas, 1.ª quinzena).
- **Os dois contam** (mesma ordem de grandeza) nas restantes: 14 % das colunas dos grupos e 21 % das dos atletas.

Peso dos dados no β, A_jj/(A_jj + 1/τ²). São medianas por unidade e coluna com dados:

| | 1.ª quinzena, grupos | 1.ª quinzena, atletas | último terço, grupos | último terço, atletas |
|---|---|---|---|---|
| com o ridge (congelado) | 0,014 | 0,0007 | 0,46 | 0,28 |
| só com o EB | 0,015 | 0,0007 | 0,50 | 0,62 |

No arranque da época, os β de grupo e de atleta ficam quase nos do pai. Isso vem sobretudo do chão do EB, não de λ.
Mais tarde, o ridge corta para menos de metade o peso dos dados no β do atleta.

Em suma, o puxamento de β não é aprendido com os dados no sentido da 7.2:

- na maioria das colunas é o chão do EB (β igual ao do pai);
- onde o EB vê dispersão, é um ridge cuja força λ fixa, e λ foi afinado em tune7 (A.3).

Resultados em tune7 20001–20048:

- MAPE do horizonte dia: 2,6483 % (v3.0: 3,1692 % nas mesmas reps).
- Razão de tempo v4/v1.0.1: **1,89** (`ml-v4-tempo.ts`: v1 36,63 s, v4 69,34 s).

### A.5 dev7: processos e N

- dev7 e confirm7 correm com `--workers 12`. A projeção estratificada da secção 5 dava cerca de 60 h com P = 6.

  ```
  uv run python scripts/torneio_v4.py --fase dev7 --concorrente v4 --workers 12
  uv run python scripts/torneio_v4.py --fase dev7 --concorrente B --workers 12
  uv run python scripts/torneio_v4.py --fase decidir-dev7
  uv run python scripts/torneio_v4.py --fase confirm7 --concorrente <v4|B> --workers 12
  ```

- O tempo da ponte do v4 por clube (só o v4.0, 12 processos, 20001–20048) passa de 15,34 s (ponto 68 da 8.2) para
  20,41 s (ponto 16 acima): +33 %, acima dos 10 %. Por isso se refaz a conta da secção 5.
- **Conta**, por excesso: supõe-se que todo o t_eff da secção 5 (129,4 s, os 4 preditores, P = 6) cresce 33 %, embora
  o v1, o v3, o último valor e o B não mudem.
  - t_eff ≤ 129,4 × 20,41 / 15,34 = 172,2 s.
  - ⌊172 800 / 172,2⌋ = 1003 → min(1000, 1003) = 1000 → 984.
  - 480 × 172,2 s = 23,0 h ≤ 48 h.
- **N = 984** em dev7 e em confirm7, com as mesmas sementes da secção 5.
- Pela mesma conta por excesso, a projeção estratificada sobe de cerca de 60 h para cerca de 80 h com P = 6. Com
  P = 12 o relógio desce, mas não se mediu.

### A.6 SHA-256 do código congelado (substituem as linhas da secção 9 dos mesmos ficheiros)

Bytes do blob commitado (`git show HEAD:<caminho> | sha256sum`, LF). Para cada ficheiro, `congelado()` usa a última
linha do pré-registo; o teste é `test_congelado_adenda_substitui_a_linha_antiga`.

| Ficheiro | SHA-256 |
|---|---|
| `apps/web/src/lib/ml/v4/model.ts` | `ae9d72a2fcdb9f5812b251856d68c8cc3339ec6694d62a40c325b3084b32d02d` |
| `ml/scripts/torneio_v4.py` | `d1f09a513d3f50cee20bff9026cb763ecf11732bdec5123594c31906f6e3a0b6` |

Os outros ficheiros da secção 9 não mudaram.

Nenhum dado dev7 ou confirm7 foi gerado ou visto antes desta adenda.

## Adenda 2026-11-29 (interrupção de dev7)

**O que aconteceu.** `fase_dev7 --concorrente v4` arrancou em 2026-11-28T13:08Z (linha `inicio` de `v4-v4`). A geração
acabou (984 `<semente>.json`). A ponte corria em 12 processos de 82 sementes quando o PC se desligou, por volta de
2026-11-29 06:10Z. Há 963 de 984 trios `<semente>_{reps,pred,ctx}.csv` e 8 gamas com `manifest_<de>-<até>.json`. Sem
manifest ficaram as gamas 21083-21164, 21247-21328, 21329-21410 e 21821-21902 (328 sementes).

**Nada foi calculado nem visto.** Não existia nenhum critério nem nenhum `docs/ml/results/v4-dev7-*.json`: o `avaliar`
só corre depois de a ponte acabar. Não há linha `feito` nem `aborted` de `v4-v4`.

**Porque é a mesma corrida.** As mesmas 984 sementes, o código congelado (`congelado()` passa, com a tabela abaixo) e
uma ponte determinística para cada semente. Não se escolhe nada: refaz-se o que faltava com a ferramenta congelada.
A retoma não é uma segunda corrida de dev7 e não gasta a regra de uma corrida por concorrente.

**Procedimento** (`ml/scripts/retomar_dev7_v4.py`, que reutiliza o `torneio_v4.py` sem o mudar):

1. Recusa, antes de escrever qualquer linha, se `congelado()` ou `sha_gerador()` falham; se `runs.jsonl` não tem
   exatamente uma linha de `v4-v4` e essa o `inicio`; se existe `v4-dev7-v4.json`, `v4-dev7-B.json` ou
   `v4-dev7-decisao.json`; se faltam `<semente>.json`; ou se as sementes sem manifest não são gamas inteiras de
   `np.array_split(dev7, 12)`.
2. Guarda o SHA-256 dos três CSV de cada semente por cobrir que tenha a linha `{"seed": …}` no log da sua gama (essas
   acabaram de escrever; as outras podem estar a meio). Só bytes, nunca valores.
3. Escreve uma linha `retoma` com `experiment: "v4-v4"`, o motivo e as gamas.
4. Refaz as 4 gamas inteiras com a ponte congelada, cada uma em 3 partes contíguas (12 processos em paralelo, log em
   `ponte_<a>-<b>.log`); a ponte escreve os manifests. Falha de um processo dá `aborted`.
5. Compara os hashes com os novos; qualquer diferença dá `aborted` com "ponte não determinística".
6. Fecha como o `fase_dev7` do v4: `avaliar`, `v4-dev7-v4.json` (com `retoma: {gamas, iguais, comparadas}`) e a linha
   `feito` com `retomado: true`.

### SHA-256 do código novo (blob commitado, LF)

| Ficheiro | SHA-256 |
|---|---|
| `ml/scripts/retomar_dev7_v4.py` | `3b969cc7a28d3b7e0bee22d31f56b31df82148693b203483b189492f53d5466c` |

Nenhum resultado de dev7 foi calculado ou visto antes desta adenda.

**Correção antes de retomar (revisão).** Três mudanças ao script, antes de correr: (1) uma semente em dois manifests
recusa-se antes de qualquer linha em `runs.jsonl`; (2) exige-se o `ponte_<a>-<b>.log` original de cada gama e pelo menos
uma semente comparável por gama; (3) como a falta de energia pode deixar a linha do log no disco sem os dados (não há
fsync), só se comparam as sementes com linha JSON no log cujos três CSV estão intactos (existem e têm cabeçalho mais
`reps` linhas em `reps` e `ctx`, mais `predictions` em `pred`, contadas em bytes). As outras refazem-se na mesma e ficam
registadas como `incompletas` na linha `retoma` e em `v4-dev7-v4.json`. O SHA do script passa a ser o da linha seguinte
(a última linha vale em `congelado()`). Nenhum resultado de dev7 foi calculado ou visto.

| Ficheiro | SHA-256 |
|---|---|
| `ml/scripts/retomar_dev7_v4.py` | `46292bcce973d9ccea6d8b7bcc98bfbeb27a7a1467d1d79414c6e8ff476d4d2c` |

**Correção do filtro.** `checar_runs` só conta as linhas de `v4-v4` da fase dev7 (`fase == "dev7"` ou `seedSet == "g7dev7"`): a afinação também regista como `v4-v4` (60 `feito` e 1 `aborted`) e a recusa disparou sem escrever nada. A última linha da tabela vale.

| Ficheiro | SHA-256 |
|---|---|
| `ml/scripts/retomar_dev7_v4.py` | `6b79e008368b6a556b61460db571a27aa2e52765b721558d38e2fb7a1b5a795f` |

## Adenda 2026-11-30 (falso positivo no teste de fugas entre atletas)

**O que aconteceu.** Depois da decisão de dev7 (commit `4a4ab9c`, `docs/ml/results/v4-dev7-decisao.json`), com as métricas
(1)–(4) já conhecidas, o dono pediu para investigar as 161 fugas do B. A decisão original diz que ninguém ganha: o v4
falha (3) em 5 células e o B falha (0) com 161 fugas. Essas 161 são as fugas do `v3.0` (a entrada do B), todas em
`fugasAtletas.rep`, em 13 clubes. No horizonte rep o `v3.0` devolve o `v1.0.1` sem alteração, e o `v1.0.1` tem as mesmas 161.

**Diagnóstico.** As 161 são falsos positivos do teste, não fugas dos modelos. O `checkSessionLeak` ordena as séries da
sessão pela posição mínima entre atletas. Quando os atletas nadam conjuntos de séries diferentes, uma série que o próprio
atleta já nadou pode ficar depois de `j` nessa ordem, e o teste mexia-lhe (`own ? serieOf(row) > j`). Exemplo: o atleta nada
b3 > b4 > b5 e um colega só nada b5; a ordem da sessão fica b3, b5, b4 e, ao testar a b5, o teste mexe na b4 do próprio
atleta, já nadada. A previsão do alvo move-se legitimamente. Mexer só nas reps próprias já nadadas antes do alvo move a
previsão em 161 de 161 casos; mexer nos colegas (série ≥ `j`) não move nenhuma. O `último valor` tem 1 do mesmo tipo.

**Decisão do dono (2026-11-30) e correção.** Corrigir o teste com esta adenda, recontar e voltar a decidir. No horizonte
rep, as reps próprias que mudam passam a ser as das séries depois de `j` na ordem do próprio atleta (a ordem da primeira
ocorrência de cada série na sua lista dessa sessão); os colegas ficam como estavam (série ≥ `j` na ordem da sessão). O
horizonte dia, a escolha das sessões e a lista de séries não mudam. Um atleta sem reps na série `j` salta-se. Testes novos
em `backtest.test.ts` (o do `último valor` falhava com o código anterior; quem espreita a rep seguinte do próprio atleta
ou os colegas na série `j` continua a ser apanhado).

**Procedimento** (`ml/scripts/adenda_fugas_dev7_v4.py`, que reutiliza o `torneio_v4.py` sem o mudar; corre uma só vez):

1. Recusa, antes de escrever qualquer linha, se `congelado()` falha; se `runs.jsonl` já tem uma linha `v4-fugas`; se
   `v4-dev7-decisao.json` falta, já tem `adenda` ou tem `confirm7` não nulo; se faltam `v4-dev7-v4.json`, `v4-dev7-B.json` ou
   algum dos 984 `<semente>.json`; se uma semente não está em exatamente um `manifest_*.json`; ou se já existe um `fugas-rep_*.json`.
2. Escreve a linha `inicio` (`experiment: "v4-fugas"`).
3. Corre 12 processos de `apps/web/scripts/ml-g7-fugas.ts` em gamas contíguas de `np.array_split` das 984 sementes. Cada um
   recusa se o `hyper` da recontagem não for igual ao dos manifests, corre o `checkSessionLeak` corrigido (rep) sobre `v3.0` e
   `v4.0` e escreve `fugas-rep_<a>-<b>.json`.
4. Soma, por concorrente (`v4` com o `v4.0`, `B` com o `v3.0`): `fugasTempo` e `fugasAtletas.dia` dos manifests originais, e
   `rep` dos `fugas-rep_*.json`, com exatamente uma entrada por semente. `fugasTempo` e `dia` não mudam porque esse código
   não usa a ordem das séries.
5. Copia `criteria` de `v4-dev7-v4.json` e `v4-dev7-B.json`, trocando só `leaks` e `c0`; decide com `v4_eval.decide`, e o
   `vai` escolhe-se como em `fase_decidir` (o ΔMAPE mais negativo entre os que passam).
6. Reescreve `v4-dev7-decisao.json` com a chave `adenda` (fugas antes e depois, e o resultado original) e acrescenta uma
   linha `feito`; é assim que `fase_confirm7` vê a decisão nova sem mudar o `torneio_v4.py`.

**O que não muda.** Os dados, as previsões, os critérios (1)–(4) e os seus números, os limites, as regras de paragem e de
confirm7. A ponte de confirm7 usa o `backtest.ts` corrigido, agora na tabela SHA. confirm7 continua intocado e é o teste
limpo para o concorrente que a decisão nova escolher.

As métricas (1)–(4) de dev7 já eram conhecidas quando esta adenda foi escrita; esta adenda só corrige a contagem de (0).

### SHA-256 do código novo e mudado (blob commitado, LF)

| Ficheiro | SHA-256 |
|---|---|
| `apps/web/src/lib/ml/backtest.ts` | `377cfcc34fdc04fca9a24f457425ade6e2dc485822fb8ac57ff424391dd68ff4` |
| `apps/web/src/lib/ml/backtest.test.ts` | `1b6e6daede9e0fd6ece6e93596238797c25a57e3baca94b0c8c66b656cfe6326` |
| `apps/web/scripts/ml-g7-fugas.ts` | `90c91172c64030acf67ff67fb9d9d428a8067b84b5a76d82b9c63929a58e87cd` |
| `ml/scripts/adenda_fugas_dev7_v4.py` | `cc481951b732060d6eb0c6e87efcff26f42c91a8a07facad982deb24c5f4576f` |

## Adenda 2026-11-30 (tentativa de confirm7 anulada)

**O que aconteceu.** `torneio_v4.py --fase confirm7 --concorrente B` escreveu duas linhas em `docs/ml/runs.jsonl` e abortou
1,5 s depois:

| Data | Estado | Token (8 primeiros) |
|---|---|---|
| `2026-11-30T21:29:31.940Z` | `inicio` | `73c10ebf` |
| `2026-11-30T21:29:33.452Z` | `aborted` (`RuntimeError`) | `73c10ebf` |

**Causa.** `fase_confirm7` escreve a linha `inicio` antes de `_gerar`. O CLI selado `gerar7.py` chama
`aquastats_ml.seeds.check_confirm7()` no seu `main`, que recusa qualquer linha do registo que toque confirm7, incluindo o
`inicio` acabado de escrever. O gerador saiu com erro e `_gerar` lançou `RuntimeError("o gerador falhou")`. Era um defeito
da proteção, não um uso de confirm7.

**Porque a anulação respeita o uso único.** O objetivo do uso único é não ver confirm7 duas vezes. Nenhum clube foi gerado
(`.local/ml/g7/torneio/confirm7/` não existe), o gerador não escreve no registo e nenhum dado nem métrica de confirm7
existe. Nada foi visto, por isso nada pode ter influenciado a segunda tentativa. Nenhum dado de confirm7 foi gerado ou visto
antes desta adenda.

**Decisão do dono (2026-11-30):** anular esta tentativa com uma adenda, corrigir a proteção e correr o confirm7 uma vez.

**Correção.**
- `seeds.py` e `runs.ts` ignoram exatamente estas duas linhas (`date` + `estado`, com `experiment == "v4-B"` e
  `fase == "confirm7"`), numa constante `CONFIRM7_ANULADAS` de cada lado.
- `torneio_v4.py` passa o `token` da corrida ao gerador na variável `AQUASTATS_CONFIRM7_TOKEN`; com ela definida,
  `check_confirm7` deixa passar só o `inicio` (`kind == "confirmacao"`) com esse token.
- Nada mais muda: a ponte, o gerador selado, os critérios e as sementes ficam como estavam.

**confirm7 continua de uso único.** Qualquer outra linha que toque confirm7 o gasta, incluindo a próxima `inicio` (fora do
gerador, sem o token) e qualquer `aborted`, mesmo com outra data.

### SHA-256 do código mudado (blob commitado, LF)

| Ficheiro | SHA-256 |
|---|---|
| `ml/scripts/torneio_v4.py` | `dbe3268808e3a7062044b3dbcaa36a691a32427b5569969e177fb1a956373972` |
| `ml/src/aquastats_ml/seeds.py` | `7855b1a482acf66587231f5bd15af9df327a84718dac63213e9cdfb268953fd9` |
| `apps/web/src/lib/ml/runs.ts` | `1b58a137dc35833417dba9c88ce1b2bc2c76025d368aaf25e93a2200de94ad05` |
