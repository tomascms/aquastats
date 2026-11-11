# confirmacao-v2


Sementes: 8001–8015 (15); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ridge α = 100.0.

**Decisão H1: aceite**

- todos os critérios cumpridos

## v1.0.1 vs devia_fazer

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 39174 | 90 | 1475 | 2.845 | 7.874 | -5.029 [-5.580; -4.551] | sim | -5.996 [-6.546; -5.527] | sim | 5.33e-13 |
| denso | 229982 | 90 | 417 | 2.506 | 5.165 | -2.659 [-2.855; -2.471] | sim | -3.539 [-3.733; -3.360] | sim | 1.54e-27 |
| esparso | 67675 | 90 | 445 | 2.771 | 7.413 | -4.642 [-5.025; -4.307] | sim | -5.592 [-5.972; -5.257] | sim | 2.01e-47 |
| tipico | 187926 | 120 | 534 | 2.656 | 5.670 | -3.014 [-3.200; -2.814] | sim | -3.949 [-4.130; -3.759] | sim | 8.77e-52 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -4.872, p Holm 1.874e-05; exige p < 0.05 e estat. < 0 (p cru 1.874e-05, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.795, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## v1.0.1 vs media_movel_5

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 39174 | 90 | 1475 | 2.845 | 8.674 | -5.829 [-6.388; -5.328] | sim | -6.796 [-7.341; -6.300] | sim | 5.33e-13 |
| denso | 229982 | 90 | 417 | 2.506 | 6.311 | -3.805 [-4.029; -3.581] | sim | -4.685 [-4.906; -4.470] | sim | 1.54e-27 |
| esparso | 67675 | 90 | 445 | 2.771 | 8.345 | -5.574 [-5.995; -5.193] | sim | -6.525 [-6.933; -6.151] | sim | 2.01e-47 |
| tipico | 187926 | 120 | 534 | 2.656 | 6.847 | -4.191 [-4.386; -3.969] | sim | -5.126 [-5.315; -4.910] | sim | 8.77e-52 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -7.346, p Holm 1.441e-08; exige p < 0.05 e estat. < 0 (p cru 7.205e-09, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.795, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## v1.0.1 vs ridge

| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 39174 | 90 | 1475 | 2.845 | 16.649 | -13.804 [-15.036; -12.601] | sim | -14.771 [-16.009; -13.574] | sim | 5.33e-13 |
| denso | 229982 | 90 | 417 | 2.506 | 13.986 | -11.480 [-12.483; -10.596] | sim | -12.360 [-13.366; -11.494] | sim | 1.54e-27 |
| esparso | 67675 | 90 | 445 | 2.771 | 14.915 | -12.145 [-13.193; -11.146] | sim | -13.095 [-14.153; -12.115] | sim | 2.01e-47 |
| tipico | 187926 | 120 | 534 | 2.656 | 14.075 | -11.419 [-12.231; -10.673] | sim | -12.354 [-13.176; -11.610] | sim | 8.77e-52 |

- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 4/4 células (arranque, esparso, tipico, denso); exige ≥ 3 → cumpre
- (c) DM-HLN estat. -11.691, p Holm 7.687e-14; exige p < 0.05 e estat. < 0 (p cru 2.562e-14, 40 semanas) → cumpre
- (d) IC hi de ΔCRPS < +0.05 pp em 4/4 células; exige ≥ 3 → cumpre
- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): próxima rep global 0.795, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum; dia global 0.796, grupos n ≥ 200 fora de [0,77; 0,83]: nenhum

## (g) Fuga

- v1.0.1 (checkCausality TS, registado pelo exportador): 0
- baselines (causality.py, horizontes rep e dia, todas as células × sementes): 0
- (g) 0 violações de fuga; exige 0 → cumpre
