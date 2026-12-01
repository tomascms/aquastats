# Torneio v4 em clubes simulados — resultados (sintético)

**tudo é sintético; o veredicto real é o piloto.**

Os clubes vêm do gerador 7.0 (dados simulados, nunca atletas reais). Este documento resume o torneio do pré-registo
`docs/ml/pre-registo-v4.md` (com as suas adendas) e da spec `docs/superpowers/specs/2026-11-26-modelo-v4-torneio-design.md`.
Resultado curto: em dev7 o v4 falhou o critério (3) em 5 células e o B só passou depois da recontagem das fugas (adenda de 2026-11-30); em confirm7, corrida única, o B passou
os cinco critérios (`ganho = true`, sem razões de falha).

Fontes dos números: `docs/ml/results/v4-dev7-v4.json`, `v4-dev7-B.json`, `v4-dev7-decisao.json`, `v4-confirm7.json`,
`docs/ml/runs.jsonl` (linha `feito` de confirm7: linha 988) e o pré-registo. Arredondamentos a 3 casas (2 em
percentagens). Os ΔMAPE são em pontos percentuais (pp), negativos = melhor do que o v3.0.

## O que competiu

- **v4** (hierárquico dinâmico, em TypeScript): forma do atleta com nível e tendência locais (filtro de Kalman) partilhada
  entre grupos de rep, desvios do atleta e do clube por grupo, efeitos de contexto e efeito de sessão (spec §7.2).
- **B** (adversário em Python): LightGBM sobre os resíduos do v3.0, reajuste mensal e intervalo conformal (spec §7.3,
  `ml/src/aquastats_ml/v4_b.py`).
- **Referência a bater:** o v3.0, como está. O `v1.0.1` e o `último valor` correm na mesma ponte e só são relatados (números não registados nos JSON de resultados).
- **Hiperparâmetros congelados:**
  - v4, pela adenda 2026-11-28 (secção A.4): `iterations` 3 e `lambdaClub` 1000, `nu` 8, `refitDays` 14, `kappaScale` 80,
    `form.qTrend` 1e-10;
  - B, pela secção 8: `learning_rate` 0,025, `num_leaves` 15, `min_child_samples` 20, `colsample_bytree` 0,5,
    `reg_lambda` 100, 200 árvores.
  - Afinação só em tune7 (20001–20048).

## Sementes e clubes

Cada semente é um clube simulado. Em dev7 e em confirm7 contaram 984 clubes (N da secção 5 e da A.5 do pré-registo).

| Conjunto | Sementes | Uso | Clubes que contaram | n de previsões (horizonte dia) |
|---|---|---|---|---|
| tune7 | 20001–20200 (usadas 20001–20048) | afinação, repetível | não aplicável | não registado |
| dev7 | 21001–21984 | uma corrida por concorrente | 984 | v4: 52 279 119; B: 52 468 630 |
| confirm7 | 23001–23984 | uma única vez, só o B | 984 | 51 059 446 |

O registo de sementes gastas (`SPENT` em `ml/src/aquastats_ml/seeds.py` e `SPENT_SEED_SETS` em
`apps/web/src/lib/ml/runs.ts`) passou a incluir 23001–24000 em 2026-12-01: confirm7 já não decide mais nada.
As linhas SHA de 2026-11-30 para `seeds.py` e `runs.ts` (pré-registo) descrevem os ficheiros que correram. Depois do
confirm7, o commit f0fa75a mudou só `SPENT` nesses ficheiros, e por isso `congelado()` passa a recusar qualquer fase nova,
o que é intencional.

## Concorrente × critério

Critérios (pré-registo, secção 4): (0) fugas = 0; (1) ΔMAPE com IC 95 % BCa por clube, limite superior < 0 e estimativa
≤ −0,05 pp; (2) DM-HLN com estatística < 0 e p < 0,05 (em dev7 ajustado por Holm sobre {v4, B}; em confirm7 sem Holm,
porque corre um só concorrente: `p_holm` = p bruto); (3) em todas as 24 células, limite superior do IC < +0,05 pp;
(4) cobertura a 80 % entre 77 % e 83 %. Horizonte dia, contra o v3.0.

| Corrida | (0) Fugas | (1) ΔMAPE pp [IC 95 % BCa] | (2) DM-HLN estatística | (2) p (Holm em dev7) | (3) Células falhadas | (4) Cobertura | `ganho` |
|---|---|---|---|---|---|---|---|
| v4 dev7 | 0 | −0,536 [−0,579; −0,497] | −2,482 | 0,017 | 5 de 24 | 79,56 % | não |
| B dev7 | 0 (161 antes da adenda de 2026-11-30) | −0,311 [−0,329; −0,296] | −7,733 | 1,3e-09 | 0 de 24 | 80,74 % | sim |
| B confirm7 | 0 | −0,301 [−0,317; −0,287] | −7,913 | 3,4e-10 | 0 de 24 | 80,75 % | sim |

Fonte: `v4-dev7-decisao.json` (v4 e B em dev7, com as fugas depois da adenda) e `v4-confirm7.json`. O `v4-dev7-B.json`
original traz as 161 fugas, a decisão posterior traz a recontagem (ver História). O v4 teve também 189 511 reps `vazias`
(fallback vazio, fora do par e só contadas) em dev7; o B não teve nenhuma, nem em dev7 nem em confirm7.

## As 24 células

**B em confirm7**, limite superior (`hi`) do IC 95 % BCa de ΔMAPE por célula, em pp. O critério (3) exige `hi` < +0,05. A estimativa por célula não está registada; só o `hi`.
Passam as 24; o valor mais alto é −0,071 (limiar / pequeno / baixa). Fonte: `v4-confirm7.json`, `cells`.

| Filosofia / tamanho / densidade | `hi` |
|---|---|
| polarizada / pequeno / baixa | −0,138 |
| polarizada / pequeno / alta | −0,187 |
| polarizada / médio / baixa | −0,097 |
| polarizada / médio / alta | −0,261 |
| polarizada / grande / baixa | −0,196 |
| polarizada / grande / alta | −0,313 |
| limiar / pequeno / baixa | −0,071 |
| limiar / pequeno / alta | −0,298 |
| limiar / médio / baixa | −0,245 |
| limiar / médio / alta | −0,334 |
| limiar / grande / baixa | −0,269 |
| limiar / grande / alta | −0,372 |
| piramidal / pequeno / baixa | −0,127 |
| piramidal / pequeno / alta | −0,220 |
| piramidal / médio / baixa | −0,173 |
| piramidal / médio / alta | −0,275 |
| piramidal / grande / baixa | −0,237 |
| piramidal / grande / alta | −0,344 |
| alta / pequeno / baixa | −0,102 |
| alta / pequeno / alta | −0,110 |
| alta / médio / baixa | −0,114 |
| alta / médio / alta | −0,186 |
| alta / grande / baixa | −0,150 |
| alta / grande / alta | −0,201 |

**As 5 células em que o v4 falhou em dev7**, com o `hi` de cada uma (fontes: `v4-dev7-v4.json` e
`v4-dev7-decisao.json`, `reasons`; as colunas do B são do mesmo tipo, dos JSON de B). Em nenhuma o `hi` do v4 é < +0,05; o B passa nas cinco.

| Célula | `hi` do v4 em dev7 | `hi` do B em dev7 | `hi` do B em confirm7 |
|---|---|---|---|
| polarizada / pequeno / baixa | 0,077 | −0,124 | −0,138 |
| alta / pequeno / baixa | 0,372 | −0,022 | −0,102 |
| alta / pequeno / alta | 0,104 | −0,108 | −0,110 |
| alta / médio / baixa | 0,296 | −0,117 | −0,114 |
| alta / médio / alta | 0,060 | −0,170 | −0,186 |

Quatro das cinco células falhadas são da filosofia `alta`.

## Os outros horizontes

Só relatados (pré-registo, secção 2): não decidem nada. ΔMAPE em pp contra o v3.0, cobertura do intervalo a 80 %.
Fonte: `outros` em cada JSON.

| Corrida | Horizonte | n | ΔMAPE pp | Cobertura |
|---|---|---|---|---|
| v4 dev7 | próxima rep | 52 279 119 | −0,545 | 79,69 % |
| v4 dev7 | semana | 52 279 119 | −0,502 | 78,06 % |
| v4 dev7 | mês | 48 795 712 | −0,292 | 77,61 % |
| B dev7 | próxima rep | 52 468 630 | −0,476 | 80,95 % |
| B dev7 | semana | 52 468 630 | 0,000 | 79,45 % |
| B dev7 | mês | 52 468 630 | 0,000 | 78,50 % |
| B confirm7 | próxima rep | 51 059 446 | −0,452 | 80,94 % |
| B confirm7 | semana | 51 059 446 | 0,000 | 79,46 % |
| B confirm7 | mês | 51 059 446 | 0,000 | 78,50 % |

O B não muda a semana nem o mês: ΔMAPE 0 face ao v3.0 nos dois horizontes, e não mexe nos intervalos do mês. A calibração
do mês é a cobertura do mês, e os 78,50 % do B em confirm7 são a cobertura do próprio v3.0 em clubes sintéticos. O gerador
não reproduz a sub-cobertura real (o pré-registo cita 70–72 % hoje, no v3.0 com dados reais, spec §7.2). Este torneio não
diz portanto nada sobre o objetivo de calibração do mês da spec. O v4 teve 77,61 % em dev7.

## O tempo na equipa demo

- **v4:** razão de tempo v4/v1.0.1 de **1,89** com os valores congelados (v1.0.1 36,63 s, v4 69,34 s; `ml-v4-tempo.ts`,
  adenda 2026-11-28, A.4), abaixo do teto de 2.
- **B:** não medido na equipa demo.

## História

- **2026-11-28.** Antes de qualquer dado de dev7, a adenda da Task 11b corrigiu o arranque a frio do v4 (previsões
  explosivas, declive do perfil) e reafinou só em tune7 `lambdaClub` (de 10 para 1000) e `iterations` (de 1 para 3).
  Mediu também que o puxamento de β não é aprendido com os dados como a spec 7.2 dizia: na maioria das colunas manda o
  chão do EB, e onde há dispersão é um ridge de força fixada por λ.
- **2026-11-28/29.** A corrida de dev7 do v4 arrancou em 2026-11-28; um corte de energia a 2026-11-29 deixou 4 gamas da
  ponte sem manifest (328 sementes). Nada tinha sido calculado nem visto. A adenda de 2026-11-29 retomou-a com a ferramenta
  congelada, sem segunda corrida, e comparou os hashes dos três CSV das sementes já escritas: 307 comparadas, 307 iguais.
- **2026-11-30, decisão de dev7.** O v4 falhou (3) em 5 células. O B falhou (0) com 161 fugas, e portanto ninguém ganhava.
- **2026-11-30, as 161 fugas do B.** Eram do v3.0 (a entrada do B), em 13 clubes. O dono pediu para investigar. O
  `checkSessionLeak` ordenava as séries da sessão pela posição mínima entre atletas e, quando os atletas nadam séries
  diferentes, mexia numa rep própria já nadada. Eram falsos positivos do teste, não fugas dos modelos. Por adenda datada,
  o teste passou a usar a ordem das séries de cada atleta e as fugas foram recontadas: B passou de 161 a 0, v4 ficou em 0.
  Os dados, as previsões e os critérios (1)–(4) não mudaram. A correção de (0) foi feita quando (1)–(4) já eram
  conhecidos (pré-registo, adenda de 2026-11-30). Só com a recontagem o B passa dev7 e vai a confirm7.
- **2026-11-30, tentativa de confirm7 anulada.** A primeira tentativa abortou 1,5 s depois, sem gerar dados: o gerador
  selado recusou a linha `inicio` que o próprio runner acabara de escrever. Nada foi gerado nem visto, por isso, por
  adenda e decisão do dono, a tentativa foi anulada, a proteção corrigida e o confirm7 ficou para uma só corrida.
- **2026-11-30 a 2026-12-01, a corrida única de confirm7**, concorrente B: começou a 2026-11-30 e acabou a
  2026-12-01T17:29Z (linha `feito`, `runs.jsonl` linha 988; 70 684,4 s de relógio total). `ganho = true`, sem razões de
  falha.

## O que isto não prova

- Tudo é sintético. O gerador foi escrito às cegas, sem ver os dados reais do piloto, mas é um modelo do mundo e não o
  mundo.
- Ganhar contra o v3.0 em clubes simulados não diz quanto se ganha em clubes reais. O veredicto real é o piloto.
- Os números aplicam-se ao horizonte dia; o horizonte rep tem a ressalva abaixo. O B não muda semana nem mês.
- **Ressalva do horizonte rep.**
  - Os números do horizonte "próxima rep" só são relatados, não decidem nada, e as fugas neste horizonte não estão provadas.
  - A variável `sess_proprio` do B (`ml/src/aquastats_ml/v4_b.py:79-83`) ordena as reps do próprio atleta pela ordem das
    séries da sessão (`posicao`, escrita pela ponte), e não pela ordem do atleta. Quando os atletas nadam subconjuntos
    diferentes de séries, pode ler reps do próprio atleta nadadas depois. Por isso os números rep do B (ΔMAPE −0,476 pp em
    dev7 e −0,452 pp em confirm7) podem ser ligeiramente otimistas. O efeito não foi medido.
  - A regra dos colegas, nos modelos e no teste de fugas, usa a mesma heurística de ordem da sessão. Por isso "0 fugas" no
    horizonte rep quer dizer "nenhuma fuga sob essa mesma ordem".
  - O horizonte dia, o único que decide, não depende da ordem das séries. O B não constrói variáveis de sessão nesse
    horizonte, e `grp_prev` usa só dias anteriores.
  - O teste de fugas corre em todos os 984 clubes, mas dentro de cada clube só verifica 3 sessões por horizonte
    (`checkSessionLeak`) e 3 cortes (`checkCausality`). "0 fugas" quer dizer "nenhuma encontrada nas sessões verificadas".

## Próximas decisões

São do dono, e nada avança sem a sua autorização:

- como o B entra no piloto: só em sombra registada, ou como segundo concorrente com correção de comparações múltiplas;
- o aditamento datado ao `docs/ml/piloto-v3-pre-registo.md` antes do D0;
- o deploy (API antes da web).

**tudo é sintético; o veredicto real é o piloto.**
