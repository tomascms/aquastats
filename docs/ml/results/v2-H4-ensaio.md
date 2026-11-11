# v2-H4-ensaio

*ensaio em sementes de ajuste: valida o avaliador, não decide nada.*

Sementes: 7001–7005 (5); células: arranque, esparso, tipico, denso; horizonte de decisão: dia; ΔX = X(modelo em teste) − X(v1.0.1), em pp.

**Decisão H4: saem: E2, E3, E6, E12** (saem do candidato v2 só se nenhum de H2/H3 tiver ganho)

| pacote | resultado |
|---|---|
| H4-E2 | sai |
| H4-E3 | sai |
| H4-E6 | sai |
| H4-E12 | sai |

## v1 sem E2

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | ≥ +0,05 | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|
| arranque | 13709 | 30 | 2.988 | 2.985 | +0.004 [-0.008; +0.017] | não | -0.000 [-0.005; +0.005] | 1.56e-10 |
| denso | 76598 | 30 | 2.305 | 2.304 | +0.001 [-0.000; +0.003] | não | +0.001 [+0.000; +0.002] | 3.6e-09 |
| esparso | 22825 | 30 | 2.594 | 2.591 | +0.003 [-0.003; +0.009] | não | +0.000 [-0.002; +0.002] | 9.04e-14 |
| tipico | 62668 | 40 | 2.482 | 2.479 | +0.003 [+0.001; +0.008] | não | +0.002 [+0.001; +0.005] | 5.59e-26 |

- ΔMAPE ≥ +0.05 pp em 0/4 células (—); fica com ≥ 3 → **sai**
- DM-HLN (relatado) estat. 1.505, p 0.1403, p Holm das ablações 0.4208, 40 semanas

## v1 sem E3

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | ≥ +0,05 | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|
| arranque | 13709 | 30 | 3.082 | 2.985 | +0.097 [+0.054; +0.164] | sim | +0.064 [+0.033; +0.107] | 1.12e-09 |
| denso | 76598 | 30 | 2.306 | 2.304 | +0.002 [-0.001; +0.004] | não | +0.001 [-0.000; +0.003] | 8.62e-10 |
| esparso | 22825 | 30 | 2.598 | 2.591 | +0.007 [-0.001; +0.019] | não | +0.004 [+0.001; +0.009] | 2.53e-12 |
| tipico | 62668 | 40 | 2.502 | 2.479 | +0.023 [+0.012; +0.058] | não | +0.017 [+0.009; +0.038] | 2.02e-24 |

- ΔMAPE ≥ +0.05 pp em 1/4 células (arranque); fica com ≥ 3 → **sai**
- DM-HLN (relatado) estat. 1.737, p 0.09033, p Holm das ablações 0.3613, 40 semanas

## v1 sem E6

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | ≥ +0,05 | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|
| arranque | 13709 | 30 | 2.985 | 2.985 | +0.000 [+0.000; +0.000] | não | -0.000 [-0.000; -0.000] | 1.37e-17 |
| denso | 76598 | 30 | 2.304 | 2.304 | +0.000 [+0.000; +0.000] | não | -0.000 [-0.000; -0.000] | 3e-16 |
| esparso | 22825 | 30 | 2.591 | 2.591 | +0.000 [+0.000; +0.000] | não | -0.000 [-0.000; -0.000] | 3.8e-15 |
| tipico | 62668 | 40 | 2.479 | 2.479 | +0.000 [+0.000; +0.000] | não | -0.000 [-0.000; -0.000] | 3.76e-19 |

- ΔMAPE ≥ +0.05 pp em 0/4 células (—); fica com ≥ 3 → **sai**
- DM-HLN (relatado) estat. nan, p nan, p Holm das ablações nan, 40 semanas

## v1 sem E12

| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | ≥ +0,05 | ΔCRPS [IC] | PIT KS p |
|---|---|---|---|---|---|---|---|---|
| arranque | 13709 | 30 | 3.014 | 2.985 | +0.029 [-0.011; +0.069] | não | +0.018 [-0.006; +0.045] | 9.33e-14 |
| denso | 76598 | 30 | 2.323 | 2.304 | +0.019 [+0.006; +0.029] | não | +0.006 [-0.003; +0.015] | 4.84e-09 |
| esparso | 22825 | 30 | 2.608 | 2.591 | +0.017 [-0.018; +0.054] | não | +0.014 [-0.007; +0.044] | 5.9e-13 |
| tipico | 62668 | 40 | 2.507 | 2.479 | +0.028 [+0.011; +0.045] | não | +0.009 [-0.006; +0.021] | 2.96e-22 |

- ΔMAPE ≥ +0.05 pp em 0/4 células (—); fica com ≥ 3 → **sai**
- DM-HLN (relatado) estat. 1.269, p 0.212, p Holm das ablações 0.424, 40 semanas
