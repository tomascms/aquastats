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
| `ml/scripts/torneio_v4.py` | `c97d9daee714fb435789d7b9cbcf7f0337b9b3f54ae24692d4e9b0062b500967` |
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
