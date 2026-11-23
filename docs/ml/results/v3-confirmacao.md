# Confirmação única do v3.0 (sementes 5201–5215)

**Dados sintéticos** do gerador 6.0 (`efeitos=None`, sem efeitos selados), 100 atletas × 334 dias por semente. Não são dados reais: as conclusões valem para o gerador, não para o mundo real (pré-registo v3 §1).

- Modelo em teste: **v3.0** final (Adenda A2) = v1.0.1 `max-dn` + pacote 1 com o descanso do site, max(0, `sendOffSeconds` − ritmo causal), R = 60 s, λ = 100.
- Referência: **v1.0.1** `max-dn` (Adenda A1).
- Critério (Adenda A2 (iv); pré-registo §8, "Confirmação (F18, G2, H2)"): superioridade no total, (a)–(d), (g) e a guarda R16, horizonte dia, 4 células. Decide `v3_eval.decide`, a função que decidiu o pacote 1 (runs.jsonl l.67). (e) e (f) só se relatam: o pacote 7 não foi aceite.
- Corrida única: 2026-11-19T16:58:16.570Z, commit `07223f8`; `runs.jsonl` `kind: "confirmacao"` (`inicio`, depois `feito`).

## Veredicto: **PASSA**

Todos os critérios pré-registados passam: (a)+(b), (c), (d), (g) e a guarda R16.

## Critérios (horizonte dia, 4 células)

| critério | valor | exige | resultado |
|---|---|---|---|
| (a)+(b) | 4/4 células (arranque, esparso, tipico, denso) | IC sup. de ΔMAPE < 0 e ΔMAPE ≤ −0,05 pp, nas mesmas ≥ 3/4 | passa |
| (c) DM-HLN agregado | estat. -12,760, p 7,04e-17 (× 8 = 5,63e-16), 48 semanas | p < 0,05/8 e estat. < 0 | passa |
| (d) | 4/4 células (arranque, esparso, tipico, denso) | IC sup. de ΔCRPS < +0,05 pp em ≥ 3/4 | passa |
| (g) | fugas: v1.0.1 0 (ponte, `checkCausality`), v3.0 0 (`causality.py`) | 0 | passa |
| guarda R16 | vs acumulado (= v1.0.1) 4/4; vs v1.0.1 4/4 | ≥ −2,0 pp e ≥ −3,0 pp, cada em ≥ 3/4 | passa |

Por célula:

| célula | n | clusters | MAPE v3.0 (%) | MAPE v1.0.1 (%) | ΔMAPE (pp) [IC 95 % BCa] | (a)+(b) | ΔCRPS (pp) [IC 95 % BCa] | (d) | cob. 80 % v3.0 | cob. 80 % v1.0.1 | guarda −2,0 pp | guarda −3,0 pp |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| arranque | 758115 | 1500 | 4,699 | 4,798 | -0,099 [-0,104; -0,094] | passa | -0,068 [-0,071; -0,065] | passa | 81,3 % | 80,7 % | passa | passa |
| esparso | 611880 | 1056 | 4,084 | 4,201 | -0,117 [-0,124; -0,110] | passa | -0,079 [-0,083; -0,075] | passa | 81,0 % | 80,1 % | passa | passa |
| tipico | 7945947 | 1479 | 4,207 | 4,321 | -0,114 [-0,118; -0,110] | passa | -0,077 [-0,079; -0,074] | passa | 80,9 % | 80,1 % | passa | passa |
| denso | 5843317 | 793 | 4,702 | 4,824 | -0,122 [-0,128; -0,116] | passa | -0,080 [-0,083; -0,076] | passa | 80,8 % | 79,9 % | passa | passa |

Reps fora do par por fallback vazio (§4.4): arranque 0, denso 0, esparso 0, tipico 0.

## (e) e (f): só relatados, não decidem (o pacote 7 não foi aceite)

(e) calibração PIT do v3.0, horizonte dia: D = max sobre τ ∈ {0,1; …; 0,9} de |F_PIT(τ) − τ|; teto X = 3,0 pp por célula.

| célula | n PIT | D (pp) | D ≤ 3,0 pp | KS p |
|---|---|---|---|---|
| arranque | 758115 | 3,81 | não | 0 |
| denso | 5843317 | 2,35 | sim | 0 |
| esparso | 611880 | 1,54 | sim | 5,64e-133 |
| tipico | 7945947 | 1,50 | sim | 0 |

(f) cobertura do intervalo a 80 % por horizonte × faixa; banda [77; 83] %, grupos com n ≥ 200. No horizonte rep o v3.0 é o v1.0.1 (Adenda A2).

| horizonte | faixa | n | cob. 80 % | em [77; 83] % | n ≥ 200 |
|---|---|---|---|---|---|
| próxima rep | 11-12 | 3184105 | 80,8 % | sim | sim |
| próxima rep | 13 | 3452048 | 80,9 % | sim | sim |
| próxima rep | 14-15 | 4457362 | 80,8 % | sim | sim |
| próxima rep | elite | 4065744 | 80,6 % | sim | sim |
| dia | 11-12 | 3184105 | 80,9 % | sim | sim |
| dia | 13 | 3452048 | 81,0 % | sim | sim |
| dia | 14-15 | 4457362 | 80,9 % | sim | sim |
| dia | elite | 4065744 | 80,8 % | sim | sim |

Horizonte mês: não calculado. A ponte do gerador 6.0 só exporta os horizontes rep e dia; o mês era do pacote 7, que não correu.

## Limitações conhecidas

- Dados sintéticos (gerador 6.0): as conclusões valem para o gerador, não para o mundo real. Mantêm-se as limitações de realismo do pré-registo §1.
- O ganho do pacote 1 é um teto, porque foi afinado com conhecimento do código do gerador.
- No gerador 6.0 o ritmo não depende da zona (Adenda A1).
- A entrada do site é o ciclo de saída, não o descanso planeado: o v3.0 é uma variante mais ruidosa do pacote 1 aceite com o alvo exato (Adenda A2 (ii)). As reps sem ciclo ou sem historial do tipo ficam iguais ao v1.0.1.
- (e) e (f) não decidem; o horizonte mês de (f) não foi calculado.

## Código congelado (SHA-256 do blob em HEAD)

| ficheiro | SHA-256 |
|---|---|
| `apps/web/scripts/ml-v1-gerador6.ts` | `ad3fbedd6887a101e39d9da8d89cd21345341edd2bbf3b54a538a333cd8ece67` |
| `apps/web/src/i18n/en.ts` | `2e8b2c83fa577c943e60c78c4921ed4305c6940844eb53cef6d4b1d95212146b` |
| `apps/web/src/i18n/index.ts` | `26f887a3caaccc9a0965259bf1c57fc89b21efd662eac615bbad47763ed902a1` |
| `apps/web/src/i18n/pt.ts` | `ec7bedd548e64c7191a873852925d859cd6edc0997dbd720bf3c9c2a9103c160` |
| `apps/web/src/lib/athlete-volume.ts` | `5ccdb0e6e1a5f7b9b2533eee72f01632c6ce7c845e072a134f7064603699b4e3` |
| `apps/web/src/lib/coach-analysis.ts` | `e6036bbc9eda72afdc3479f381b94f87ae9d1d46e12204f321c9e0781e4ee843` |
| `apps/web/src/lib/coach-verdict.ts` | `7db7970d901cb4659e6ceec82ee92c57df37fbc2e711e1bc87290bfbbb4e2d61` |
| `apps/web/src/lib/dates.ts` | `93eafe57859daed8368bda73cc9740b2db524ff3b8ff30b803e3d47b7f31e43f` |
| `apps/web/src/lib/distances.ts` | `f35cdcea174724582a528b846b261e1afa10b9be6da801a27d5986e84beebff5` |
| `apps/web/src/lib/groups.ts` | `d14ad88492d157bcdaed2088d4ec312f53e5df2feb393566eb16e70ab28a9422` |
| `apps/web/src/lib/indicators.ts` | `d4ada8c4079f13ffb4512a71b548139bd266dc69d7c99a0f63688a89ff5af6c2` |
| `apps/web/src/lib/labels.ts` | `90aeef184479c0cca2cf037f86a21f80e46a3440f3c05e9bd7681470fc83f503` |
| `apps/web/src/lib/load.ts` | `e325d688693474409deaf8657f5b4326377e75d812596bfc7b856a698bc76573` |
| `apps/web/src/lib/ml/backtest.ts` | `69b5094ed4341b2fb1c5c4e24eb051f1cdcb8f7998ab6f0f03b453a577644edb` |
| `apps/web/src/lib/ml/calibration.ts` | `856049f7c315655dc822bed6678213c322870ef70a2a7eb8f02b1afa35531500` |
| `apps/web/src/lib/ml/ensemble.ts` | `17ae36a583917ffc5b153834a1af06cfba1c1356f4bc1b59a4d44098bc5ae374` |
| `apps/web/src/lib/ml/fatigue.ts` | `09fb226baa26dd48e35d4e60625cd35885422ebb6dda4ed67aacffceef2aa0f1` |
| `apps/web/src/lib/ml/forecaster.ts` | `e18242fc6ffa0172e9ad2a17cf3cbf2fb246058e4d862caeba29fff050ad9f9a` |
| `apps/web/src/lib/ml/legacy-baseline.ts` | `a89ca47c41dd905d8eb176d2d6f828528a1dada118467b1547bbe9106ff1db12` |
| `apps/web/src/lib/ml/ml-export.ts` | `7b67bad0873d9baa8a14308d4e88ad2d09d0802f10c3d8bcee508387bb0527ec` |
| `apps/web/src/lib/ml/predictors.ts` | `7e71a62632c8fb4a1940a4ab5ef8362ea4ad8682e5ba4e1169d3483984807012` |
| `apps/web/src/lib/ml/quality.ts` | `9ba6895f40f5405e82d58a0bacad862bbc9f9740c3ffe599fba69ad7ff8495b2` |
| `apps/web/src/lib/ml/realism.ts` | `6fc4f655d102e7148780b02a1e7f76cce30ed69c980e8d5d04feb4b604678b40` |
| `apps/web/src/lib/ml/registry.ts` | `6aa7ca29fc692cdf4673965f6edd45e2c757e9abb5dd79a3dac11bba2b8f69be` |
| `apps/web/src/lib/ml/rng.ts` | `e8411c4d7d0398a1ff0b78a63e326267ab93ee4599de37e9e7792f2d7aedf3b0` |
| `apps/web/src/lib/ml/runs.ts` | `3034dfd8c99f0bb6161317098298499da4f160634c6b62f0c59df66f0df89a2b` |
| `apps/web/src/lib/ml/state-model.ts` | `c8782e9a2eb6e119f31a0abb3504c651fad48a6633912a8f1f1d0b9874f0bdb3` |
| `apps/web/src/lib/ml/synthetic.ts` | `6c6bec19c5c0586dfb460a1cb90ac99d79afb0193f01a18a2aff0cc761c00d0b` |
| `apps/web/src/lib/ml/v1.ts` | `9910c7cb3b2dfc46bfc1be10ff2de53adcac689d91bc754b35fbbdcaec14dfb1` |
| `apps/web/src/lib/ml/v3.ts` | `f2bee6111bf194a6ff42aba610ebd8f4593680aca0eded6a772c88740179a938` |
| `apps/web/src/lib/race-analysis.ts` | `4687c9b9fb669a6875dd63030083148cadb87c6bb37f4e79d88c23e0079e1313` |
| `apps/web/src/lib/race.ts` | `dfb01c74e928894bf7f77c76d205317293b31411d15779697e40ee1e8886fa41` |
| `apps/web/src/lib/rankings.ts` | `e54c1141ecd5ef678e28a9bd47e6598be9bf4257cda4ad1c1a2d754977af2869` |
| `apps/web/src/lib/season.ts` | `d3df41c2ddcf21ce42f9b7829878c288a848101344c0b5fa486aa95df2a6e2a1` |
| `apps/web/src/lib/send-off.ts` | `903472a43d2ba0655c52ec5858791c6979f754df9703f00a1645d2a3547da468` |
| `apps/web/src/lib/set.ts` | `fb0955dd308d024294b51ce9d4e3262deaf2615740608b0048e24f9e5df64296` |
| `apps/web/src/lib/swim-time.ts` | `87726ef13c4757549fdb085ca231d955519e07bb5a6a551d45c7655bba7e9d17` |
| `apps/web/src/lib/training-context.ts` | `ca3152f8ac40d6c90be77b8b82ee760dba1c3c006354450dc2cf65e273bda0e9` |
| `apps/web/src/lib/training-prediction.ts` | `2a88fe352317b71c1e1bf6dab205e183b6eae407a04fe9f94876fddb5cfee316` |
| `apps/web/src/lib/types.ts` | `a2da003f0c3ccd0960104874c48d29bc9da56b058788fb573cf2c6abc31f168a` |
| `ml/src/aquastats_ml/baselines.py` | `152e3f4ddd0e053531eda2a2b32d5d17feda2480efa5e9e5d761ac08be0b306e` |
| `ml/src/aquastats_ml/causality.py` | `2057351dccff25f758e6bb9effed5090c7516eb3d969b530e0565f2a4b034a33` |
| `ml/src/aquastats_ml/data.py` | `582ff5dc8bd9cea60b168ed193e2f495585b8284c62902f497f7194c6a65e2d9` |
| `ml/src/aquastats_ml/export6.py` | `be33617a341fd3103be02427e323df5f891197db9960802a12bc7776e8965874` |
| `ml/src/aquastats_ml/fallback.py` | `f99222a641013edde0308edf7ffc8d27c232cf9efd860add9c25580ba9d40313` |
| `ml/src/aquastats_ml/gerador6.py` | `424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06` |
| `ml/src/aquastats_ml/h1.py` | `f82e701fbbe2447c7a1f7242d629db0cf03e2658d96168fa1807b38047b29894` |
| `ml/src/aquastats_ml/metrics.py` | `f60a4b6dfb1f4a669d01cfb7db441a778f63f41370c6d8559810bf06d540490a` |
| `ml/src/aquastats_ml/runlog.py` | `500d169284451204ebbcf31d26fe95ece6ec5c756989cec6f77926ca46d7a9e1` |
| `ml/src/aquastats_ml/seeds.py` | `64c18e3a2ca4684842fe6ef3712844e58316183ff64aabbe1591faeeadb593d0` |
| `ml/src/aquastats_ml/stats.py` | `694a2931c583f762441165a54bc1e188b2c4eb1cc782fd7bef0037925d948b56` |
| `ml/src/aquastats_ml/v3_eval.py` | `4d742bfb69c03ad0b94ea5b6f5e4c36868b2db2ca5a7739ddcff76163ceb6f69` |
| `ml/src/aquastats_ml/v3_model.py` | `f6e39faafdcc6da7126e9a671b063b883eaa0d8b0ff2f20c1cd2abd7638a4862` |
| `ml/src/aquastats_ml/v3_site.py` | `9ca04004e0e5bf062dd2784de196956cbbf0312b6fb232b9858d8ab09497559d` |
| `ml/scripts/confirmar_v3.py` | `534f785f0d47130986c87fc29fc6f9c6daa7d74ff45df6fe3950e8239de18ead` |
| `docs/ml/pre-registo-v3.md` | `81a25ab57fbcb49e5229505a00f8ceee8e04de5514cc664950c8c0912b02ad3f` |

**Veredicto global: PASSA.** O v3.0 cumpre todos os critérios pré-registados nesta corrida, sobre dados sintéticos.
