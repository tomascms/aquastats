# v2-H3a-ensaio

*ensaio em sementes de ajuste: valida o avaliador, não decide nada.*

Sementes: 7001–7005 (5); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ΔX = X(modelo em teste) − X(v1.0.1), em pp.

**Decisão H3a (MixedLM): rejeitada** (média de ΔMAPE nas 4 células +3.856 pp)

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3
- (e) PIT KS p > 0.01 em 0/4 células; exige as 4
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.926 (n=18444), próxima rep F×juniores 0.935 (n=9308), próxima rep F×juvenis_a 0.883 (n=7666), próxima rep F×juvenis_b 0.923 (n=7475), próxima rep F×seniores 0.910 (n=52090), próxima rep M×infantis_a 0.946 (n=9660), próxima rep M×juniores 0.950 (n=8808), próxima rep M×juvenis_a 0.961 (n=4051), próxima rep M×juvenis_b 0.909 (n=7125), próxima rep M×seniores 0.915 (n=50215), dia F×infantis_a 0.926 (n=18444), dia F×juniores 0.935 (n=9308), dia F×juvenis_a 0.883 (n=7666), dia F×juvenis_b 0.923 (n=7475), dia F×seniores 0.910 (n=52090), dia M×infantis_a 0.946 (n=9660), dia M×juniores 0.950 (n=8808), dia M×juvenis_a 0.961 (n=4051), dia M×juvenis_b 0.909 (n=7125), dia M×seniores 0.915 (n=50215)
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3
- (c) DM-HLN estat. 7.204, p Holm 2.249e-08; exige p < 0.05 e estat. < 0

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | NI | (a)+(b) | (d) | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 13196 | 30 | 7.041 | 2.612 | +4.429 [+3.805; +5.121] | não | não | não | +4.623 [+4.120; +5.212] | 0 |
| denso | 76451 | 30 | 5.387 | 2.280 | +3.107 [+2.794; +3.409] | não | não | não | +3.433 [+3.201; +3.730] | 0 |
| esparso | 22679 | 30 | 7.026 | 2.511 | +4.516 [+4.088; +5.026] | não | não | não | +4.598 [+4.173; +5.112] | 0 |
| tipico | 62516 | 40 | 5.813 | 2.442 | +3.371 [+3.026; +3.761] | não | não | não | +3.383 [+3.116; +3.710] | 0 |

- NI: IC hi de ΔMAPE < +0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (d) IC hi de ΔCRPS < +0.05 pp em 0/4 células; exige ≥ 3 → falha
- (e) PIT KS p > 0.01 em 0/4 células; exige as 4 → falha
- (f) cobertura 80 % fora de [0.77; 0.83]: próxima rep F×infantis_a 0.926 (n=18444), próxima rep F×juniores 0.935 (n=9308), próxima rep F×juvenis_a 0.883 (n=7666), próxima rep F×juvenis_b 0.923 (n=7475), próxima rep F×seniores 0.910 (n=52090), próxima rep M×infantis_a 0.946 (n=9660), próxima rep M×juniores 0.950 (n=8808), próxima rep M×juvenis_a 0.961 (n=4051), próxima rep M×juvenis_b 0.909 (n=7125), próxima rep M×seniores 0.915 (n=50215), dia F×infantis_a 0.926 (n=18444), dia F×juniores 0.935 (n=9308), dia F×juvenis_a 0.883 (n=7666), dia F×juvenis_b 0.923 (n=7475), dia F×seniores 0.910 (n=52090), dia M×infantis_a 0.946 (n=9660), dia M×juniores 0.950 (n=8808), dia M×juvenis_a 0.961 (n=4051), dia M×juvenis_b 0.909 (n=7125), dia M×seniores 0.915 (n=50215) → falha
- (g) 0 violações de fuga; exige 0 → cumpre
- (a) IC hi < 0 e (b) ΔMAPE ≤ −0.05 pp em 0/4 células (—); exige ≥ 3 → falha
- (c) DM-HLN estat. 7.204, p Holm 2.249e-08; exige p < 0.05 e estat. < 0 (p cru 1.125e-08; p do outro H3 sem resultado: 2p; 40 semanas) → falha
- cobertura 80 % do modelo em teste: próxima rep global 0.919 (só reps do próprio modelo 0.973); dia global 0.919 (só reps do próprio modelo 0.973)
- fallback vazio removido por célula: arranque 513, denso 147, esparso 146, tipico 152
- ajustes do modelo (incluem os do teste de fuga): {'n_fits': 3810, 'n_failed': 0, 'n_convergence_warnings': 0}
- fuga: v1 0, candidato 0
