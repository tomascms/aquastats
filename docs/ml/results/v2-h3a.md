# v2-h3a


Sementes: 7101–7115 (15); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ΔX = X(modelo em teste) − X(v1.0.1), em pp.

**Decisão H3a (MixedLM): rejeitada** (média de ΔMAPE nas 4 células +3.486 pp)

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3
- (e) PIT KS p > 0.01 em 0/4 células; exige as 4
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.900 (n=28907), próxima rep F×infantis_b 0.923 (n=7989), próxima rep F×juniores 0.925 (n=19316), próxima rep F×juvenis_a 0.904 (n=22237), próxima rep F×juvenis_b 0.931 (n=21004), próxima rep F×seniores 0.912 (n=117157), próxima rep M×infantis_a 0.913 (n=23583), próxima rep M×infantis_b 0.928 (n=3043), próxima rep M×juniores 0.932 (n=32395), próxima rep M×juvenis_a 0.899 (n=36608), próxima rep M×juvenis_b 0.914 (n=34117), próxima rep M×seniores 0.907 (n=174248), dia F×infantis_a 0.900 (n=28907), dia F×infantis_b 0.923 (n=7989), dia F×juniores 0.925 (n=19316), dia F×juvenis_a 0.904 (n=22237), dia F×juvenis_b 0.931 (n=21004), dia F×seniores 0.912 (n=117157), dia M×infantis_a 0.913 (n=23583), dia M×infantis_b 0.928 (n=3043), dia M×juniores 0.932 (n=32395), dia M×juvenis_a 0.899 (n=36608), dia M×juvenis_b 0.914 (n=34117), dia M×seniores 0.907 (n=174248)
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3
- (c) DM-HLN estat. 7.862, p Holm 2.893e-09; exige p < 0.05 e estat. < 0

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | NI | (a)+(b) | (d) | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 38893 | 90 | 6.474 | 2.894 | +3.580 [+3.314; +3.912] | não | não | não | +3.861 [+3.608; +4.168] | 0 |
| denso | 226309 | 90 | 5.533 | 2.564 | +2.969 [+2.801; +3.164] | não | não | não | +2.991 [+2.854; +3.130] | 0 |
| esparso | 66148 | 90 | 7.021 | 2.896 | +4.126 [+3.845; +4.477] | não | não | não | +4.039 [+3.800; +4.336] | 0 |
| tipico | 189254 | 120 | 5.917 | 2.649 | +3.268 [+3.099; +3.434] | não | não | não | +3.083 [+2.953; +3.203] | 0 |

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3 → falha
- (e) PIT KS p > 0.01 em 0/4 células; exige as 4 → falha
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.900 (n=28907), próxima rep F×infantis_b 0.923 (n=7989), próxima rep F×juniores 0.925 (n=19316), próxima rep F×juvenis_a 0.904 (n=22237), próxima rep F×juvenis_b 0.931 (n=21004), próxima rep F×seniores 0.912 (n=117157), próxima rep M×infantis_a 0.913 (n=23583), próxima rep M×infantis_b 0.928 (n=3043), próxima rep M×juniores 0.932 (n=32395), próxima rep M×juvenis_a 0.899 (n=36608), próxima rep M×juvenis_b 0.914 (n=34117), próxima rep M×seniores 0.907 (n=174248), dia F×infantis_a 0.900 (n=28907), dia F×infantis_b 0.923 (n=7989), dia F×juniores 0.925 (n=19316), dia F×juvenis_a 0.904 (n=22237), dia F×juvenis_b 0.931 (n=21004), dia F×seniores 0.912 (n=117157), dia M×infantis_a 0.913 (n=23583), dia M×infantis_b 0.928 (n=3043), dia M×juniores 0.932 (n=32395), dia M×juvenis_a 0.899 (n=36608), dia M×juvenis_b 0.914 (n=34117), dia M×seniores 0.907 (n=174248) → falha
- (g) 0 violações de fuga; exige 0 → cumpre
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (c) DM-HLN estat. 7.862, p Holm 2.893e-09; exige p < 0.05 e estat. < 0 (p cru 1.446e-09; p do outro H3 sem resultado: 2p; 40 semanas) → falha
- cobertura 80 % do modelo em teste: próxima rep global 0.911 (só reps do próprio modelo 0.965); dia global 0.911 (só reps do próprio modelo 0.965)
- fallback vazio removido por célula: arranque 1475, denso 394, esparso 483, tipico 577
- ajustes do modelo (incluem os do teste de fuga): {'n_fits': 11400, 'n_failed': 0, 'n_convergence_warnings': 0}
- fuga: v1 0, candidato 0
