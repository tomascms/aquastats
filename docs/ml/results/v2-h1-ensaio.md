# v2-h1-ensaio

*ensaio em sementes de ajuste: valida o avaliador, não decide nada.*

Sementes: 7001–7005 (5); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ridge α = 100.0.

**Decisão H1: aceite**

- todos os critérios cumpridos

## v1.0.1 vs devia_fazer

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 13196 | 30 | 513 | 2.612 | 8.020 | -5.408 [-6.413; -4.625] | sim | -6.296 [-7.292; -5.515] | sim | 1.07e-09 |
| denso | 76451 | 30 | 147 | 2.280 | 5.094 | -2.814 [-3.218; -2.539] | sim | -3.620 [-4.040; -3.347] | sim | 2.54e-09 |
| esparso | 22679 | 30 | 146 | 2.511 | 6.985 | -4.474 [-5.131; -3.898] | sim | -5.351 [-5.994; -4.796] | sim | 5.33e-14 |
| tipico | 62516 | 40 | 152 | 2.442 | 5.939 | -3.497 [-4.050; -3.175] | sim | -4.363 [-4.913; -4.038] | sim | 6.5e-27 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -4.432, p Holm 7.367e-05; exige p < 0.05 e estat. < 0 (p cru 7.367e-05, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## v1.0.1 vs media_movel_5

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 13196 | 30 | 513 | 2.612 | 9.132 | -6.520 [-7.567; -5.637] | sim | -7.409 [-8.463; -6.515] | sim | 1.07e-09 |
| denso | 76451 | 30 | 147 | 2.280 | 6.282 | -4.001 [-4.430; -3.655] | sim | -4.808 [-5.241; -4.473] | sim | 2.54e-09 |
| esparso | 22679 | 30 | 146 | 2.511 | 8.405 | -5.894 [-6.560; -5.286] | sim | -6.771 [-7.430; -6.201] | sim | 5.33e-14 |
| tipico | 62516 | 40 | 152 | 2.442 | 7.142 | -4.700 [-5.206; -4.311] | sim | -5.566 [-6.072; -5.181] | sim | 6.5e-27 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -6.533, p Holm 1.887e-07; exige p < 0.05 e estat. < 0 (p cru 9.435e-08, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## v1.0.1 vs ridge

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 13196 | 30 | 513 | 2.612 | 16.865 | -14.253 [-16.549; -12.293] | sim | -15.142 [-17.400; -13.181] | sim | 1.07e-09 |
| denso | 76451 | 30 | 147 | 2.280 | 14.091 | -11.810 [-13.400; -10.590] | sim | -12.617 [-14.176; -11.381] | sim | 2.54e-09 |
| esparso | 22679 | 30 | 146 | 2.511 | 14.355 | -11.844 [-13.698; -10.344] | sim | -12.722 [-14.587; -11.222] | sim | 5.33e-14 |
| tipico | 62516 | 40 | 152 | 2.442 | 15.347 | -12.905 [-15.158; -11.522] | sim | -13.771 [-15.973; -12.384] | sim | 6.5e-27 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -10.835, p Holm 7.556e-13; exige p < 0.05 e estat. < 0 (p cru 2.519e-13, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## (g) Fuga

- v1.0.1 (checkCausality TS, registado pelo exportador): 0
- baselines (causality.py, horizontes rep e dia, todas as células × sementes): 0
- (g) 0 violações de fuga; exige 0 → cumpre
