# Gerador 7.0 — gamas da estrutura e bateria de realismo (fixadas antes de gerar)

Estado: gamas e critérios escritos **antes** de gerar qualquer clube e antes de qualquer métrica de modelo.
Requisito: design v4 §7.1 (colado no brief do agente do gerador). Formato observável: `ml/src/aquastats_ml/g7_formato.py`.

Isolamento:
- O código (`gerador7.py`, `gerar7.py`, `bateria7.py`), o datasheet com as formas funcionais (`datasheet-g7.md`) e a verdade (`verdade/<conjunto>/<semente>.json`) ficam na pasta selada `$AQUASTATS_G7_SELADO`, fora do repositório.
- No repositório ficam só: este ficheiro, `gerador-7.sha256` (um SHA-256 por `.py` selado), `gerador-7-realismo.txt` (bateria com números) e as linhas de `runs.jsonl`.
- Este ficheiro **não** descreve formas funcionais nem tamanhos de efeitos. Quem escreve os modelos lê só os dados observáveis e as gamas daqui.

Regras: (1) a bateria corre só em tune7 (20001–20200); (2) se uma linha falhar, o gerador corrige-se só pelo critério da bateria (não há métricas de modelo); cada tentativa fica numa linha de `runs.jsonl` (`seedSet` `g7tune7`, `kind` `bateria`); (3) o gerador congela (SHA) quando a bateria passa; (4) dev7 e confirm7 não são gerados nesta fase.

Fontes: `P` = `docs/auditoria/pesquisa.md`; `A` = `docs/auditoria/ml-dados-mlops.md`; `G6` = `docs/ml/gerador-6.md`; `Pr` = pressuposto declarado, sem fonte (a validar no piloto).

## 1. Unidade e saídas

- **Unidade:** um clube × uma época de 334 dias desde 1 set 2025 (segunda-feira), com o calendário do G6 (param 25): provas A a 13 dez, 14 mar e 18 jul; provas B a 18 out, 15 nov, 17 jan, 14 fev, 25 abr, 23 mai e 20 jun; pausas de Natal (24 dez–1 jan) e Páscoa (2–8 abr). A pausa de verão (ago) fica fora do horizonte (último dia 31 jul 2026).
- **Observável** (`<out>/<conjunto>/<semente>.json`): o `Dataset` (como `export6.dataset()`) sem `truth` nem `athleteTypes`. Cada sessão de grupo é um `Workout` com `athleteIds` = presentes, `groups` = grupo, `focus` escrito pelo treinador (com faltas), blocos e séries planeadas; `timeLogs` só das reps cronometradas; `races`; `athletes` com `group`, `dateOfBirth` e `wellness` (`sleepHours`, `gym`, `gymWhen`, com faltas). Turno só manhã ou tarde. Sem RPE, sem `recovery`, sem motivo de pausa.
- **Etiqueta** (`<out>/<conjunto>/cells.csv`, colunas `seed,filosofia,tamanho,densidade`).
- **Selada** (`$AQUASTATS_G7_SELADO/verdade/<conjunto>/<semente>.json`): `truth` (tempo nadado por rep, alinhado aos `timeLogs`, e erros de digitação), `athleteTypes` e os efeitos por clube, atleta e sessão.

## 2. Células e amostragem dos clubes

| Eixo | Níveis | Definição | Fonte |
|---|---|---|---|
| filosofia | polarizada, limiar, piramidal, alta | filosofia de intensidade do clube (§3, S8–S11) | design §7.1 |
| tamanho | pequeno < 20, médio 20–45, grande > 45 atletas | `g7_formato.size_label` | design §7.4 |
| densidade | baixa, alta | mistura de modos de cronometragem dos grupos (§3, S15) | design §7.1; A R11 |

- **tune7** (mistura realista, Pr; eixos independentes): filosofia polarizada 20 %, limiar 30 %, piramidal 35 %, alta 15 %; tamanho pequeno 35 %, médio 45 %, grande 20 %; densidade baixa 60 %, alta 40 %. Sem fonte sobre clubes portugueses: assume-se que clubes de formação concentram-se em limiar/piramidal (P §2.1: 44–46 % do tempo em 2–4 mmol/L) e que clubes pequenos e médios são a maioria.
- **dev7 e confirm7**: célula da semente s = `CELL_ORDER[(s − primeira) % 24]`, primeira = 21001 ou 23001 (`check_stratified` devolve `[]`).
- A célula sorteia-se primeiro; a estrutura do clube sorteia-se condicionada a ela.

## 3. Gamas da estrutura (por clube)

Notação: U[a;b] uniforme; LN log-normal truncada.

| # | Elemento | Gama | Fonte |
|---|---|---|---|
| S1 | Grupos de treino | 1–6; nº condicionado ao tamanho: pequeno 1–3, médio 1–5, grande 2–6 | design §7.1; Pr (condicionamento) |
| S2 | Atletas por grupo | 4–30, LN mediana 12; rejeição até o total cair no tamanho da célula | design §7.1; Pr |
| S3 | Escalão e idades | faixa do grupo entre as do G6 (11-12, 13, 14-15, elite ≥ 16 anos), pesos 30/25/30/15 %; 85 % dos atletas na faixa do grupo, 15 % na adjacente; idade U dentro da faixa (elite 16–25) | G6 §2; Pr (pesos e mistura) |
| S4 | Sessões/semana por grupo | 4–12; por faixa do grupo: 11-12 {4..7}, 13 {5..8}, 14-15 {6..9} (pesos 15/35/35/15 %), elite {8..12} (15/30/30/15/10 %) | A R1; P l.58; design §7.1 |
| S5 | Bidiários/semana | 0–5; máximo por faixa 11-12 1, 13 2, 14-15 3, elite 5; dias de treino = sessões − bidiários; folgas 0–4 (domingo primeiro, as outras sorteadas) | design §7.1; Pr |
| S6 | Turno | só manhã/tarde; dias simples à tarde (jovens 85 %, elite 60 % dos grupos), sábado de manhã; bidiário = manhã + tarde | Pr; G6 (P3: só manhã/tarde) |
| S7 | km/semana planeados por grupo | centro por faixa 23 / 28 / 33 / 54 km × fator do grupo LN (σ 0,15) truncado [0,6; 1,5] | A R2 (bandas); Pr (fator) |
| S8 | Fração de sessões fortes (limiar, VO2/velocidade, ritmo de prova) | clube: polarizada U[15;30] %, limiar U[30;55] %, piramidal U[25;45] %, alta U[60;100] %; grupo = clube ± N(0; 5 pp), truncado [15;100] % | design §7.1 (15–100 %); P §2.1 (TID); Pr (cortes) |
| S9 | Fortes seguidos permitidos | por clube, prob. polarizada 20 %, limiar 50 %, piramidal 40 %, alta 100 %; sempre permitidos com fração > 50 % | design §7.1; Pr |
| S10 | Recuperação presente | por clube, prob. polarizada 90 %, limiar 60 %, piramidal 70 %, alta 30 %; ausente com fração 100 % | design §7.1; Pr |
| S11 | Tipos de sessão | aeróbio, limiar, VO2/velocidade, ritmo de prova, recuperação/técnica, misto; mistura dentro dos fortes e dos não fortes por filosofia; grupos à volta do clube (Dirichlet) | design §7.1; Pr |
| S12 | Repertório | 3–8 séries-modelo por tipo de sessão por clube, repetidas na época; ao usar: ±1–2 reps (30 %), saída ±5 s (30 %), estilo (10 %); o volume que falta enche-se com séries aeróbias | design §7.1; Pr |
| S13 | Periodização | 3 macrociclos (até 13 dez, 14 mar, 18 jul); fases como no G6: geral (set–nov), específica, pré-competição (3 sem antes do taper), taper (jovens 1–2 sem, elite 2–3); rampa de volume em set (0,75 → 1 em 6 sem), descarga a cada 4.ª semana (× 0,85), volume no taper U[45;65] % | G6 (`_fase`, param 17); P l.64 |
| S14 | Competições | datas A/B do G6; sem treino no dia de prova; cada atleta vai a cada competição com 85 %, 2 provas de um repertório próprio de 3 | G6 param 25; Pr |
| S15 | Cronometragem (densidade) | modo por grupo: "todas" (todas as séries principais, todos os atletas), "algumas" (uma série por sessão, parte das reps), "alguns atletas" (30–60 % do grupo); clube alta 60/30/10 %, baixa 10/45/45 %; sessões sem tempos: alta U[2;10] %, baixa U[15;40] % | design §7.1; A R11 (pressuposto) |
| S16 | Cronometrista por grupo | viés U[−0,3; 0] s, DP U[0,05; 0,2] s, décimas em U[30;80] % das reps ≥ 200 m; 15 % dos grupos registam ao segundo nas séries aeróbias ≥ 200 m | A R9, M2 (Godolphin & Faux) |
| S17 | Erros de digitação | U[0,2; 1,2] % dos tempos por clube; 4 tipos (minuto, dezena de segundos, dígitos trocados, segundo) | A §1 (0,3–1 % no 4.0, pressuposto) |
| S18 | Faltas individuais | assiduidade por atleta U[75;98] %; 0–3 paragens/época de 3–21 dias, 20 % sem paragens | G6 param 28; Pr |
| S19 | `focus` | palavra do treinador por tipo (vocabulário do clube, sinónimo 20 %), em falta U[5;60] % das sessões, trocada em 5 % | design §7.1; Pr |
| S20 | `wellness` | atletas que reportam U[10;90] % por clube; dias reportados U[30;95] % por atleta; `sleepHours` nulo U[0;30] % das entradas; `gym` strength/mobility/explosive; `gymWhen` before/after, nulo nos dias com dois treinos de água e em 20 % dos outros | design §7.1; `types.ts`; Pr |
| S21 | Ginásio | grupos 13+ com 0–3 dias/semana (elite 1–4), presença 85 % | Pr (A M5) |
| S22 | Tipos de atleta | owner-like, oposto, nulo, misto: 30/30/20/20 % como no G6 §1 | G6 §1 |
| S23 | Piscina de treino | 40 % dos clubes treinam em PL mar–jul e set; os restantes sempre em PC; provas pelo calendário (PC out–fev) | G6 param 25; Pr |

Os efeitos (forma multicomponente por atleta, efeito comum da sessão, efeito individual do dia, fadiga do grupo,
contexto) e as suas formas, que variam entre clubes, estão só no datasheet selado.

## 4. Bateria de realismo (só tune7, 200 clubes; critérios fixados antes de gerar)

Passa se **todas** as linhas passarem. "Semana normal" = segunda a domingo dentro da época, sem dia de pausa global,
sem dia de prova e sem dia de taper do grupo. A faixa do grupo e o tipo do atleta vêm da verdade selada.

| # | Estatística | Passa se | Fonte |
|---|---|---|---|
| R1 | Workouts por grupo-semana normal, mediana por faixa do grupo | 11-12 ∈ [5;6]; 13 ∈ [6;7]; 14-15 ∈ [7;8]; elite ∈ [8;11] | G6 R1; A R1 |
| R2 | km/semana planeados (Σ reps × distância × rounds) por grupo-semana normal, mediana por faixa; p90 − p10 ≥ 15 % da mediana | 11-12 ∈ [20;25]; 13 ∈ [25;30]; 14-15 ∈ [30;35]; elite ∈ [45;60] | G6 R2; A R2 (aqui mede-se o plano, observável) |
| R3 | Zonas por fase | **não se aplica**: a filosofia muda a distribuição por desenho; substituída por N1 | — |
| R4 | Calendário | provas A de março e julho 100 % em PL; ≥ 90 % das provas out–fev em PC; em ≥ 95 % dos clubes, a maior sequência de dias sem treino que contém 24 dez–1 jan tem 7–14 d e a que contém 5 abr tem 5–9 d. Verão: fora do horizonte, não medido | G6 R4; A R4 |
| R5 | Ganho de taper: prova A vs prova B anterior mais próxima (mesmo atleta, prova e piscina), mediana | owner-like: jovens ∈ [1,0; 2,5] %, elite ∈ [1,5; 3,0] %; opostos + nulos ∈ [−1,5; 0,5] % | G6 R5; A R5 |
| R6 | Progressão na época (verdade: ganho de forma no último dia de treino, prova de 100 m, % do tempo), mediana por faixa do atleta | 11-12 > 13 > 14-15, todas ∈ [2; 13] %; elite ∈ [0,3; 1,2] %. Sem sexo no 7.0: linhas F ≥ 16 e M patamar não se aplicam | G6 R6; A R6 |
| R7 | CV entre competições, **só provas B** (sem taper; responde à questão do dono em `datasheet-gerador.md` §9): DP agrupado dos resíduos (% do tempo) à reta por atleta/prova/piscina com ≥ 3 provas, gl = n − 2 | elite ∈ [0,7; 1,0] %; jovens > elite. "Mesma competição" não medida (1 prova por evento) | G6 R7; A R7 (Pyne 2004) |
| R8 | CV das reps dentro da série (mesmo atleta, workout e bloco, ≥ 4 reps com tempo, sem a rep 1, sem séries com erro de digitação), mediana | ∈ [1; 3] % | G6 R8; A R8 |
| R9 | Cronometragem: viés médio (registado − nadado, sem erros de digitação); tempos ≥ 200 m sem centésimos (cc múltiplo de 10) | viés ∈ [−0,3; 0] s; ≥ 30 % | G6 R9; A R9 |
| R10 | Fato (verdade): provas com fato antes de juvenis (< 15 anos no ano civil em que a época acaba); efeito por atleta | 0 provas; efeito ∈ [1; 3] % | G6 R10; A R10 |
| R11 | Densidade, mediana sobre os clubes do nível: (a) mediana das reps com tempo por atleta-sessão com tempos; (b) fração de atleta-sessões (presentes) com algum tempo; (c) tempos por atleta-semana | alta: (a) ∈ [8; 30], (b) ∈ [50; 100] %; baixa: (a) ∈ [3; 15], (b) ∈ [10; 70] %; (c) alta > baixa | G6 R11; A R11 (pressuposto) |
| D1 | Fração de atletas com ganho de taper efetivo ≤ 0 (verdade) | ∈ [42; 62] % | G6 D1 |
| D2 | Fração com tau inversa (verdade) | ∈ [30; 50] % | G6 D2 |
| D3 | Fração de nulos (verdade) | ∈ [15; 25] % | G6 D3 |
| D4 | Fração com salto em prova ≤ 0 (verdade) | ∈ [50; 70] % | G6 D4 |
| N1 | Fração de sessões fortes por clube (verdade: tipos limiar, VO2/velocidade, ritmo de prova sobre todos os workouts) | todos os clubes ∈ [12; 100] %; mediana polarizada ∈ [15; 32] %, limiar ∈ [30; 55] %, piramidal ∈ [25; 47] %, alta ∈ [60; 100] %; mínimo ≤ 25 % e máximo ≥ 80 % entre clubes | Pr (largo), design §7.1 |
| N2 | Parte da variância explicada pela sessão, por clube (verdade, reps com tempo sem erro): var(componente comum da sessão) / var(comum + individual + ruído da rep), sem a forma nem o tempo-base | mediana entre clubes ∈ [5; 40] %; p10 ≥ 1 %; p90 ≤ 70 %; p90 − p10 ≥ 10 pp | Pr (largo; não escolhido por quem escreve modelos) |
| N3 | Volume por grupo: média de km/semana planeados nas semanas normais; taper: km por workout nos dias de taper ÷ km por workout nas semanas normais, por grupo | ≥ 95 % dos grupos ∈ [10; 90] km; p90/p10 ≥ 1,25 em cada faixa; mediana do rácio de taper ∈ [0,35; 0,80] | Pr (largo); P l.64 |
| E1 | Estrutura | 100 % dos clubes com 1–6 grupos e 100 % dos grupos com 4–30 atletas | design §7.1 |
| E2 | Calendário semanal (grupo-semanas normais) | ≥ 95 % com 4–12 workouts e 0–5 dias com dois workouts | design §7.1 |
| E3 | Repertório: fração de blocos principais cuja assinatura (reps, distância, intensidade, estilo) já apareceu no clube, mediana por clube | ≥ 50 % | design §7.1 (os clubes repetem séries) |
| E4 | Erros de digitação (verdade) | taxa agregada ∈ [0,3; 1,0] %; ≥ 90 % dos clubes ∈ [0,1; 1,5] % | A §1; S17 |
| E5 | Assiduidade: Σ presentes ÷ Σ atletas do grupo nos workouts, mediana por clube | ∈ [75; 95] % | S18 |
| E6 | `focus` em falta (mediana por clube); `wellness` | ∈ [10; 50] %; há entradas com `sleepHours` nulo e com `gymWhen` nulo; 0 entradas com `gymWhen` não nulo num dia em que o atleta esteve em dois workouts | S19, S20 |
| E7 | Mistura de tune7 | cada filosofia ≥ 10 % dos clubes, cada tamanho ≥ 10 %, cada densidade ≥ 25 % | §2 |

Contagem para o relatório: 24 linhas avaliadas (R3 fica de fora).

## 5. Uso do CLI

Corre-se sempre de `ml/` com o venv da worktree. `gerar7.py` escreve o observável em `--out` e a verdade na pasta selada.

```
cd ml
UV_NATIVE_TLS=1 uv run python "$AQUASTATS_G7_SELADO/gerar7.py" --conjunto tune7 --sementes 20001-20200 --out ../.local/ml/g7/obs [--jobs 8]
UV_NATIVE_TLS=1 uv run python -m aquastats_ml.g7_formato ../.local/ml/g7/obs/tune7
UV_NATIVE_TLS=1 uv run python "$AQUASTATS_G7_SELADO/bateria7.py" --obs ../.local/ml/g7/obs/tune7
```

- `--conjunto` ∈ {tune7, dev7, confirm7}; `--sementes a-b` tem de estar dentro do conjunto (`seeds.SEED_SETS`); confirm7 passa por `seeds.check_confirm7`.
- Saída: `<out>/<conjunto>/<semente>.json` e `<out>/<conjunto>/cells.csv` (fundido por semente se o conjunto for gerado por partes).
- dev7/confirm7: validar também a estratificação com `python -m aquastats_ml.g7_formato <out>/dev7 --estratificado 21001` (confirm7: 23001).
- `bateria7.py` só aceita tune7, escreve o relatório e acrescenta a linha da tentativa a `docs/ml/runs.jsonl`.

## 6. Não verificado

- Os pesos da mistura de tune7, as gamas S1–S23 marcadas Pr e os alvos N1–N3, E1–E7 são pressupostos largos, sem fonte nem tempos reais.
- Sem sexo; sem pausa de verão no horizonte; o plano dos treinos é observável, por isso R1, R2 e N3 medem o plano e não o nadado.

congelado em 2026-11-27

bateria7.py recongelado em 2026-11-27, antes de qualquer métrica de modelo: retirada a opção `--sem-registo` (cada corrida fica no registo); gerador7.py, gerar7.py e os dados de tune7 não mudaram. As 2 corridas sem linha (ensaio de fumo e tentativa 1) ficaram registadas depois em `runs.jsonl` (`kind` `nota`).
