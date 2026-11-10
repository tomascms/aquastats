# v2-H2-ensaio

*ensaio em sementes de ajuste: valida o avaliador, não decide nada.*

Sementes: 7001–7005 (5); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ΔX = X(modelo em teste) − X(v1.0.1), em pp.

**Decisão H2 (LightGBM + CQR): rejeitada** (média de ΔMAPE nas 4 células +4.259 pp)

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.638 (n=18444), próxima rep F×juniores 0.649 (n=9308), próxima rep F×juvenis_a 0.606 (n=7666), próxima rep F×juvenis_b 0.617 (n=7475), próxima rep F×seniores 0.613 (n=52090), próxima rep M×infantis_a 0.645 (n=9660), próxima rep M×juniores 0.644 (n=8808), próxima rep M×juvenis_a 0.726 (n=4051), próxima rep M×juvenis_b 0.573 (n=7125), próxima rep M×seniores 0.605 (n=50215), dia F×infantis_a 0.638 (n=18444), dia F×juniores 0.649 (n=9308), dia F×juvenis_a 0.606 (n=7666), dia F×juvenis_b 0.617 (n=7475), dia F×seniores 0.613 (n=52090), dia M×infantis_a 0.645 (n=9660), dia M×juniores 0.644 (n=8808), dia M×juvenis_a 0.726 (n=4051), dia M×juvenis_b 0.573 (n=7125), dia M×seniores 0.605 (n=50215)
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3
- (c) DM-HLN estat. 4.667, p Holm 3.556e-05; exige p < 0.05 e estat. < 0

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | NI | (a)+(b) | (d) | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 13196 | 30 | 8.481 | 2.612 | +5.869 [+5.137; +6.772] | não | não | não | +5.996 [+5.285; +6.858] | — |
| denso | 76451 | 30 | 5.219 | 2.280 | +2.939 [+2.678; +3.263] | não | não | não | +2.577 [+2.355; +2.823] | — |
| esparso | 22679 | 30 | 7.336 | 2.511 | +4.825 [+4.289; +5.419] | não | não | não | +4.701 [+4.191; +5.273] | — |
| tipico | 62516 | 40 | 5.847 | 2.442 | +3.405 [+3.072; +3.862] | não | não | não | +3.005 [+2.741; +3.433] | — |

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3 → falha
- (e) não se aplica (só quantis): julgado pela cobertura (f) → cumpre
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.638 (n=18444), próxima rep F×juniores 0.649 (n=9308), próxima rep F×juvenis_a 0.606 (n=7666), próxima rep F×juvenis_b 0.617 (n=7475), próxima rep F×seniores 0.613 (n=52090), próxima rep M×infantis_a 0.645 (n=9660), próxima rep M×juniores 0.644 (n=8808), próxima rep M×juvenis_a 0.726 (n=4051), próxima rep M×juvenis_b 0.573 (n=7125), próxima rep M×seniores 0.605 (n=50215), dia F×infantis_a 0.638 (n=18444), dia F×juniores 0.649 (n=9308), dia F×juvenis_a 0.606 (n=7666), dia F×juvenis_b 0.617 (n=7475), dia F×seniores 0.613 (n=52090), dia M×infantis_a 0.645 (n=9660), dia M×juniores 0.644 (n=8808), dia M×juvenis_a 0.726 (n=4051), dia M×juvenis_b 0.573 (n=7125), dia M×seniores 0.605 (n=50215) → falha
- (g) 0 violações de fuga; exige 0 → cumpre
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (c) DM-HLN estat. 4.667, p Holm 3.556e-05; exige p < 0.05 e estat. < 0 (p cru 3.556e-05; p do outro H3 sem resultado: 2p; 40 semanas) → falha
- cobertura 80 % do modelo em teste: próxima rep global 0.619 (só reps do próprio modelo 0.793); dia global 0.619 (só reps do próprio modelo 0.793)
- fallback vazio removido por célula: arranque 513, denso 147, esparso 146, tipico 152
- ajustes do modelo (incluem os do teste de fuga): —
- fuga: v1 0, candidato 0
