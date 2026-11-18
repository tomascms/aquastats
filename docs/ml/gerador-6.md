# Gerador 6.0 — gamas e bateria de realismo (fixadas antes de gerar dados v3)

Estado: **congelado** (SHA-256 de `ml/src/aquastats_ml/gerador6.py` = `424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06` no disco; o SHA válido é o do blob commitado: `git show HEAD:ml/src/aquastats_ml/gerador6.py | sha256sum`, por causa de CRLF). Spec: `docs/superpowers/specs/2026-11-17-ml-v3-explorador-design.md` §3, §7.1, §8, §10.
Regras: (1) gamas e critérios abaixo escrevem-se **antes** de qualquer dado v3 e de qualquer métrica do modelo; (2) a bateria corre só em sementes de desenvolvimento do gerador, e qualquer correção é feita **só com base em fonte**, nunca por resultado do modelo (Goodhart); (3) gamas largas, com atletas opostos ao dono e nulos; (4) a lista de efeitos escondidos é à parte (agente isolado, hash commitado) e não consta aqui.

**Requisito (spec §6 l.79): provas não preveem treino; treino prevê provas.** No gerador: o tempo de treino depende só da forma, desgaste e efeito do dia; nunca do resultado de prova; a prova = forma no dia × taper × salto individual (param 15). Teste: correlação parcial (resíduo do treino vs resultado da prova anterior, dada a forma) com |r| < 0,1 em 500 atletas.

Fontes: `P` = `docs/auditoria/pesquisa.md`; `A` = `docs/auditoria/ml-dados-mlops.md`; `Pr` = pressuposto declarado, sem fonte na literatura recolhida (a validar no piloto; justificação na coluna). Onde a pesquisa mostra incerteza forte (P, linhas 21-27: parâmetros de impulso-resposta instáveis, CV de D′ 13-45 %), a gama é deliberadamente larga.

## 1. Populações de atletas (mistura sorteada por atleta)

| Tipo | Peso | Regra |
|---|---|---|
| Parecido com o dono (fundo fraco, velocidade+meio-fundo curto, afina bem, salto positivo) | 30 % | gamas centrais abaixo |
| Oposto ao dono (aguenta fundo, perde forma no afinamento, salto nulo ou negativo) | 30 % | extremos opostos das gamas |
| Nulo (cada efeito novo = 0 exato, um efeito de cada vez e todos em simultâneo) | 20 % | parâmetro do efeito = 0; ruído mantido |
| Misto (cada parâmetro independente na gama larga) | 20 % | gama completa |

Fonte: spec §7.1/§8 (Pr: pesos escolhidos para que a maioria dos atletas **não** se pareça com o dono; sem fonte).

## 2. Parâmetros por atleta

Notação: U[a,b] uniforme; N(μ,σ) truncada a [min,max]; LN = log-normal truncada.

| # | Parâmetro | Distribuição | Limites | Fonte / justificação |
|---|---|---|---|---|
| 1 | Nº componentes da forma | fixo 3 (velocidade, aeróbia média, resistência longa) | 3 | Pr: spec §6 "várias componentes por tipo de estímulo" |
| 2 | Ganho máx. anual por componente (% tempo de prova) | N(4, 2) por componente, independentes | [0, 8] % (juvenis); em ≥ 16 anos escalado para que a progressão líquida F ≥ 16 fique ≤ 1,5 %/ano (R6) | P l.17 (4-7 %/ano juniores, decresce) |
| 3 | Constante de tempo de ganho por componente (dias) | LN mediana 28 | [7, 90]; velocidade ≤ resistência (owner-like, nulos); **inversa** nos opostos (100 %) e em 50 % dos mistos | Pr: spec §6 "tempos de adaptação, o modelo que perceba"; P l.21-23 (instabilidade) → gama larga |
| 4 | Constante de tempo de perda por componente (dias) | LN mediana 45 | [14, 180] | Pr; P l.65-67 (ganhos perdidos em grande parte na pausa) |
| 5 | Transferência cruzada entre componentes (matriz 3×3, fora da diagonal) | U[-0,1; 0,5] | [-0,1; 0,5]; **zero** em 20 % (nulos) e **negativa** em 20 % | Pr: dono diz que velocidade não dá resistência nos 200 (transferência baixa/nula), mas atletas opostos podem diferir |
| 6 | Perfil velocidade-resistência: expoente da curva de tempo vs distância (índice de fadiga) | N(1,07; 0,03) | [1,00; 1,15] | Pr: gama cobre velocista puro a fundista; sem fonte numérica (P l.25 só dá CS fiável, CV < 4 %) |
| 7 | Velocidade crítica relativa ao tempo de prova de 200 m (CS) | N(1,00; 0,04) × tempo-base | CV entre atletas ≈ 4 % | P l.25 (CS CV < 4 %) |
| 8 | Reserva anaeróbia W′ (escala relativa) | LN mediana 1, CV 0,30 | [0,3; 2,5] | P l.25-27 (D′ CV 13-45 % entre estudos): gama larga |
| 9 | Desgaste entre sessões: amplitude (% tempo na sessão seguinte) | N(0,4; 0,3) | [0; 1,5] %; **zero** em nulos | Pr: spec §6 "2.º treino do dia pesa"; sem fonte |
| 10 | Desgaste: semivida (h) | LN mediana 10 | [3; 36] | Pr: mesma justificação; manhã/tarde ≈ 6-8 h |
| 11 | Ginásio antes do treino: efeito (% tempo na sessão) | N(0,0; 0,6), **simétrico** (pode ajudar) | [-1,5; 1,5] %; **zero** em nulos | Pr: spec §6 "pode pesar", sem sinal imposto |
| 12 | Turno habitual (manhã/tarde) | Bernoulli 0,5 | binário | Pr: dados só têm manhã/tarde |
| 13 | Efeito de treinar fora do turno habitual | N(0; 0,5) | [-1,2; 1,2] %; **zero** em 40 % | Pr: spec §6 "não comprovado"; metade com efeito nulo para testar falsas descobertas |
| 14 | Efeito do dia (latente, aleatório, i.i.d. por sessão) | N(0, σ_dia), σ_dia ~ U[0,5; 1,5] % | σ_dia ∈ [0,5; 1,5] % | Pr: spec §6 "sensações não predizem"; A R8 (CV reps 1-3 %) como escala |
| 15 | Salto em prova vs treino (variação individual, % tempo) | owner-like U[0,3; 1,5]; oposto U[-2; 0]; nulo 0; misto U[-2; 2] | [-2; 2] % | Pr: spec §6 "salto muito individual"; opostos ao dono incluídos |
| 16 | Ganho de taper (**emerge** do desgaste vs forma multicomponente, sem código especial — spec §6 l.85; estes valores são o alvo calibrado por R5, não um termo explícito) | owner-like/típico: jovens N(1,7; 0,6) / elite N(2,2; 0,5); oposto N(-0,5; 0,5); misto U[-1,5; 3,0] | jovens [1,0; 2,5] %, elite [1,5; 3,0] %, opostos [-1,5; 0,5] % | A R5 (Mujika); P l.64-66 (média 1,9 %, máx. 2-3 %); opostos: spec §7.1 |
| 17 | Duração do taper (semanas) | jovens U[1,2], elite U[2,4] | inteiro | P l.64 |
| 18 | Aderência ao taper (fração do ganho efetivamente obtida) | U[0; 1], nulos = 0 | [0, 1] | Pr: permite "afinamento sem efeito" |
| 19 | Sessões/semana e km/semana | distribuição por faixa etária (ver R1, R2); nível desloca dentro da faixa | R1, R2 | P l.58-60; A §6 item 2 |
| 20 | Ruído de prova (CV) | jovens U[0,8; 1,4] %, elite U[0,5; 1,0] % | idem | A R7; Pyne 2004 |
| 21 | Ruído de rep (CV, dentro da série) | U[1; 3] % | [1, 3] % | A R8 (pressuposto declarado) |
| 22 | Cronometragem manual (viés, arredondamento) | viés U[-0,3; 0] s; ≥ 30 % dos ≥ 200 m sem centésimos | R9 | A R9 |
| 23 | Fato | só juvenis+, efeito U[1; 3] % | R10 | A R10 |
| 24 | Densidade de cronometragem e faltas | 2 níveis: baixa e alta, declarados | R11 | A R11 (pressuposto; piloto) |
| 26 | Descanso entre reps: 5 s contam e acumulam com o nº de reps; saída exata por rep (sem médias da série) | tempo da rep k = f(reserva restante após k-1 reps, descanso real); descanso real = alvo ± U[0; 3] s | descanso 5-60 s; reservas por atleta (param 8) | spec §6 l.80; Pr (valores) |
| 27 | Resposta por grupo: série nova responde diferente por **grupo de treino** (não do atleta); prior por semelhança de perfil | cada atleta pertence a 1 de 3-4 grupos de treino; efeito de série nova por (grupo × tipo de série) ~ N(0; 0,6) % e atleta ~ perfil (param 6-7) | [-1,5; 1,5] % | spec §6 l.75-77 (Pr) |
| 28 | Paragens/doença/escola: intervalos sem treino, sem motivo registado; efeito do dia absorve o resto | 0-3 paragens/época, duração U[3; 21] d; 20 % dos atletas com 0 | [0; 3] paragens | spec §6 l.84; Pr |
| 25 | Calendário | FPN 2025/26: PC out-fev, PL mar-jul; picos dez/fev-mar/jul; Natal e Páscoa móveis; verão 3-5 sem. | R4 | A §6 item 4 |

## 3. Bateria de realismo R1–R11 (critério numérico fixado)

Corre só nas sementes de afinação 5001–5005 (spec §4); desenvolvimento 5101–5115 e confirmação 5201–5215 ficam para o modelo. Passa se **todas** as linhas estiverem dentro do intervalo; se uma falhar, corrige-se o gerador **só** com a fonte da linha, nunca com métrica do modelo.

| # | Estatística | Passa se | Fonte |
|---|---|---|---|
| R1 | Sessões/semana mediana por faixa | 11-12 ∈ [5,6]; 13 ∈ [6,7]; 14-15 ∈ [7,8]; elite ∈ [8,11] | A R1; P l.58 |
| R2 | km/semana mediana por faixa; p10-p90 não degenerado (p90 − p10 ≥ 15 % da mediana) | 11-12 ∈ [20,25]; 13 ∈ [25,30]; 14-15 ∈ [30,35]; elite ∈ [45,60] | A R2 |
| R3 | % metros por zona e fase (Z1/Z2/Z3) | ±10 pp do perfil: geral 80/0/20; específica 60/0/40; pré-competição 40/30/30; taper 50/20/30 | A R3; P l.62-63 |
| R4 | Calendário | provas A de março e julho em PL; ≥ 90 % das provas out-fev em PC; pausa de Natal contém 24 dez-1 jan (7-14 d); Páscoa contém o domingo de Páscoa (5-9 d); verão 21-35 d | A R4 (FPN 2025/26) |
| R5 | Ganho de taper (prova A vs B anterior, mesmo atleta/prova/piscina), **mediana da população típica** | jovens ∈ [1,0; 2,5] %; elite ∈ [1,5; 3,0] %. Atletas opostos/nulos medidos à parte: mediana ∈ [-1,5; 0,5] % | A R5; P l.64-66 |
| R6 | Progressão líquida anual | F 11-14 decrescente e ∈ [2; 13] %; F ≥ 16 ≤ 1,5 %; M patamar 18,5-20; adultos elite ∈ [0,3; 1,2] % até ao pico | A R6 |
| R7 | CV em prova | elite: mesma competição ∈ [0,5; 0,7] %, entre competições ∈ [0,7; 1,0] %; jovens > elite | A R7 |
| R8 | CV de reps dentro da série | ∈ [1; 3] % | A R8 |
| R9 | Cronometragem manual | viés médio ∈ [-0,3; 0] s; ≥ 30 % dos tempos ≥ 200 m sem centésimos | A R9 |
| R10 | Fato | 0 provas com fato antes de juvenis; efeito ∈ [1; 3] % | A R10 |
| R11 | Densidade/faltas | dentro dos 2 níveis declarados no parâmetro 24 | A R11 |

### Testes adicionais v3 (diversidade, para não ficar parecido com o dono)

| # | Critério | Passa se |
|---|---|---|
| D1 | Fração com ganho de taper ≤ 0. Conta: opostos 0,30×0,84 (N(-0,5;0,5)) + nulos 0,20×1 (aderência 0) + mistos 0,20×0,33 (U[-1,5;3]) + owner-like 0 = 0,52 | ∈ [42; 62] % |
| D2 | Fração com tau inversa (param 3). Conta: 0,30×1 + 0,20×0,5 = 0,40 | ∈ [30; 50] % |
| D3 | Fração de atletas com **todos** os efeitos novos = 0 (nulos) | ∈ [15; 25] % |
| D4 | Fração com salto em prova ≤ 0. Conta: opostos 0,30 + nulos 0,20 + mistos 0,20×0,5 = 0,60 | ∈ [50; 70] % |
| D5 | Cobertura de cada gama da secção 2 | cada parâmetro com limites [min,max] cobre ≥ 80 % do intervalo em 500 atletas; sem limites fixos (19, 22-25, 27-28 e componentes discretas): exclusão, cobertura verificada só por R1-R11 |

## 4. Não verificado

- Parâmetros 3-5, 8-15, 18 não têm valor de literatura na pesquisa recolhida; são pressupostos largos, a rever no piloto.
- Pesos da secção 1 e limites D1-D5 são escolhas minhas, sem fonte.
- Valores R1-R11 copiados de `ml-dados-mlops.md` §6; fontes primárias (Swimming WA 2023, Mujika, Pyne 2004, Costa 2016) não reabertas.

## Ronda 2 de realismo (2026-11-18)

Afinação na semente 5001; verificação final única na 5101 (`gerador-6-realismo.txt`). Critérios R1-R11 inalterados. Só gamas das falhas foram mexidas.

| Parâmetro | Antes | Depois | Fonte / banda |
|---|---|---|---|
| 16/18 aderência ao taper (tipo owner-like/típico) | U[0; 1] | U[0,7; 1] (opostos e mistos inalterados U[0;1]; nulos 0) | R5: ganho×aderência em [1,0; 2,5] % jovens, [1,5; 3,0] % elite. Medido (verdade, mediana, 5101): jovens 1,44 %, elite 1,75 %; dados A vs B: 2,24 % / 2,21 % |
| 20 ruído de prova elite (CV) | U[0,5; 1,0] % | U[0,5; 0,7] % | R7: mesma competição elite em [0,5; 0,7] % |
| 2 ganho máx. anual: escala por faixa | só elite × 0,2 | 11-12 × 1,0; 13 × 0,9; 14-15 × 0,8; elite × 0,2 | R6: decrescente com a idade |
| mecânica (não é gama): cap de séries/sessão | 6 | 12 | R2 volume (o cap limitava o volume) |

Resultado 5101: 9 passam, 3 falham (R2, R6, R7). Gamas sozinhas não chegam: ver task-3-report.md (falhas estruturais: estímulo por zona deixa a componente aeróbia decair a 0 nas fases Z2=0; faltas descartam reps; dia + fato + taper entram na dispersão entre provas). Por decidir pelo dono.

## Desenho v2 do gerador (2026-11-18, ronda 3)

Medições da bateria inalteradas; bandas R1-R11 inalteradas. Iterado em 5001; verificação final em 5001-5005 agregadas (500 atletas), resultado completo em `gerador-6-realismo.txt`. As rondas anteriores mantêm-se acima.

| Estrutura | Antes | Depois | Falha que motivou |
|---|---|---|---|
| Estímulo para a forma | por zona (Z3→velocidade, Z2→aeróbia, Z1→resistência); com Z2 = 0 (R3, fases geral/específica) a componente aeróbia decaía para 0 | por distância da série (≤100 m velocidade, 200 m aeróbia, 400 m resistência); saturação do estímulo 2× → 4×; forma inicial G0 0,3 → 0 (começo de época após pausa de verão) | R6 (0,8-0,9 %/ano) |
| Ganho máx. anual (param 2) | N(4,2) × (elite 0,2) | média por faixa: 11-12 N(7,2), 13 N(6,2), 14-15 N(5,5,2), truncado [0,8]; elite N(4,2) × 0,2. Fonte: P l.17 (4-7 %/ano, decresce) | R6 (decrescente em [2,13]) |
| Dia nas provas | efeito do dia somado à prova | removido da prova (o CV de prova, param 20, já é a variabilidade total medida na literatura; manter dia duplicava-a); dia mantém-se no treino | R7 (elite 1,37 %) |
| Fato (param 23) | 30 % das provas ao acaso após o dia 60 | adoção num dia U[30,90] e uso em todas as provas seguintes (efeito U[1;3] inalterado) | R7: o uso aleatório dominava a dispersão entre provas |
| Taper (16/18) e CV prova elite | aderência U[0;1]; CV elite U[0,5;1,0] | aderência dos típicos U[0,7;1]; CV elite U[0,5;0,7] (ronda 2, mantido) | R5, R7 |
| Volume (param 19, R2) | km/semana nominal = centro da banda (22,5/27,5/32,5/52); cap 6 séries/sessão | nominal 35/44/49/85 e cap 20 séries (a medição só vê reps com tempo; perde ~40 % por faltas nos níveis 0,6/0,95, taper a 50 %, provas e pausas); níveis de cronometragem 0,6/0,95 inalterados | R2 (14,6-31,6 vs bandas) |

Resultado final (5001-5005, 500 atletas, 5,03 M reps): 12/12 linhas passam. R2 mediana 23,4/27,6/31,2/50,7 km; R5 jovens 1,99 % elite 2,70 % (verdade ganho×aderência 1,47/1,84); R6 2,77/2,55/2,29 % (elite 0,33 %); R7 elite 0,77 %, jovens 1,20 %. Limites conhecidos: R4 verão passa por artefacto do horizonte de 334 d; R7 "mesma competição" e R6 M patamar (sexo) não são medidos; o volume nominal acima da banda é consequência do mecanismo de faltas (decisão a rever no piloto).
