# Registo de experiências do modelo (Aquastats)

Todas as tentativas, incluindo as falhadas. A secção **Pré-registo** foi escrita e guardada em git
**antes** de correr qualquer experiência da fase final; o **Registo** é preenchido à medida que cada
experiência corre e nunca é reescrito depois de visto o resultado.

## 1. Onde está a margem (estado de partida, gerador 3.0)

Medido em sementes que já não decidem nada (ajuste 1–5 e antigas de teste 1001–1005), campeão
atual (`modelo de estado + qualidade + conformal`, "estado 2.0") contra o oráculo (a melhor previsão
possível, conhecida só no sintético). Script: `scripts/ml-error-sources.ts`.

| Horizonte | arranque | esparso | típico | denso |
|---|---|---|---|---|
| dia — campeão / oráculo | 3,11 % / 0,96 % | 2,86 % / 0,99 % | 2,01 % / 1,01 % | 1,70 % / 1,00 % |
| próxima rep — campeão / oráculo | 1,37 % / 0,74 % | 1,35 % / 0,76 % | 1,23 % / 0,77 % | 1,16 % / 0,76 % |

Com o gerador 3.0 (atletas heterogéneos) a margem é **maior** do que os 0,35–0,45 pp do gerador
2.0: 0,7–2,2 pp no horizonte dia. Mas o oráculo conhece o perfil verdadeiro de cada atleta; uma boa
parte desta margem é a parte individual de coisas que o atleta ainda nunca fez (abaixo), que nenhum
modelo pode saber antes de as ver. A margem **alcançável** é menor e não é observável diretamente.

De onde vem o erro redutível (campeão − oráculo), horizonte **dia**, todos os cenários:

| Fonte | % das reps | Erro campeão | % do erro redutível |
|---|---|---|---|
| Tipo de rep que o atleta nunca nadou (fator ainda no prior) | 27 % | 2,79 % (vs 1,58 % conhecidas) | **55 %** |
| Primeiras 2 semanas do atleta | 6 % | 4,12 % | 21 % |
| Atletas atípicos | 19 % | 2,27 % (vs 1,83 %) | 26 % |
| Reps em que a série quebra (precipício) | 7 % | 3,00 % | 14 % |
| Intensidades MAX / P200 | 18 % | 2,81 % / 2,24 % | 28 % |

Horizonte **próxima rep**: a 1.ª rep de cada série tem 36 % do erro redutível (1,75 % vs 0,88–1,27 %
nas seguintes) e as reps com precipício 34 %. Depois da 1.ª rep o filtro já corrige a série
(*nowcasting* já existe: o efeito de sessão e o fator do tipo de rep aprendem rep a rep).

Consequência para a ordem: o pacote com mais valor esperado no horizonte que decide (dia) é **P3**
(partilha entre eventos / arranque a frio dentro do atleta), não P1.

## 2. Pré-registo da fase final

### 2.1 Sementes

| Conjunto | Células de decisão | Regimes (`multiano`, `regresso-*`) | Matriz | Uso |
|---|---|---|---|---|
| Ajuste | 1–5 | 1–3 | 1–5 | Desenho e hiperparâmetros (também 1001–1015, já vistas) |
| Desenvolvimento | **3001–3015** | 3001–3010 | 3001–3005 | Decisão de cada experiência |
| Fadiga (tentativa única) | **2001–2015** | — | — | Só a experiência E12 |
| Confirmação | **4001–4015** | 4001–4010 | — | **Uma única vez**, no modelo final combinado |

Sementes já usadas para decidir (1001–1015) nunca mais decidem nada. O gerador fica congelado na
versão **3.0** durante toda a fase (nenhuma alteração ao gerador depois de ver resultados).

### 2.2 Regras de decisão de cada experiência

Contra o campeão do momento (o atual, depois o atual + cada experiência aceite), nas sementes de
desenvolvimento, nas mesmas reps, no **horizonte de decisão** da experiência (dia, salvo indicação):

- **R1–R6** como no protocolo (R1: ΔMAPE com IC 95 % < 0 em ≥ 3 de 4 células; R2: nenhuma célula
  pior que +0,05 pp; R3: ΔCRPS ≤ 0 em todas; R4: erro de calibração a 80 % não sobe > 1 pp em
  nenhuma; R5: 0 previsões alteradas pelo teste de fuga, incluindo a reconstrução do ledger;
  R6: atípicos não pioram mais de 0,10 pp).
- **R9 — comparações múltiplas** (novo): o ΔMAPE *agregado* (média das 4 células por semente) tem
  de ter o limite superior do intervalo unilateral a 1 − 0,05/15 (= 99,67 %, Bonferroni sobre o
  orçamento de 15 experiências) abaixo de 0. Bonferroni porque as decisões são sequenciais (é o
  limiar que o Holm usa para a primeira rejeição); no fim relata-se também o Holm de todas.
- **R10 — paridade** (novo): em nenhum subgrupo (sexo; escalão por idade; especialidade = estilo
  principal) com ≥ 200 reps o ΔMAPE agregado passa +0,10 pp, nem o erro de calibração a 80 % sobe
  mais de 2 pp.
- Experiências de incerteza (P2): métrica primária **CRPS** — R1 e R9 aplicam-se ao CRPS e o MAPE
  só tem de cumprir R2.
- Experiências que por construção não mudam o horizonte dia (verificado: previsões idênticas)
  decidem-se no horizonte que mudam (adenda 1 do protocolo).
- Heterogeneidade antes de rejeitar (R7) e gating por atleta como no protocolo; a versão por
  atleta conta como **mais uma** experiência do orçamento.
- Quebra (R8) como no protocolo.
- Sem segundas tentativas: uma experiência que falhe não é afinada nas sementes de
  desenvolvimento e repetida. Afinação só nas sementes de ajuste, antes de correr em
  desenvolvimento.

### 2.3 Orçamento e critério de paragem

- **Orçamento: 15 experiências** (E1–E15 abaixo; as condicionais só gastam orçamento se correrem).
- Ordem dos pacotes de melhoria: **P3 → P1 → P2 → P4 → P5 → P7 → P8**.
- **Paragem**: dois pacotes de melhoria seguidos sem nenhuma experiência aceite, ou orçamento
  esgotado → congela-se o modelo combinado (v1.0) → corre-se a confirmação **uma vez** → entrega.
  Não se otimiza mais depois disso, passe ou não a confirmação.
- A tentativa de fadiga (E12, decidida antes) e a previsão de provas (P6, capacidade nova com
  métrica própria) correm uma vez cada, independentemente da paragem, e não contam para a regra
  dos "dois pacotes seguidos".
- "Pára se uma fase não ganhar" = uma experiência que falhe não entra no modelo e não é forçada.

### 2.4 Critério de confirmação (modelo final v1.0 vs estado 2.0, sementes 4001–4015)

- C1: ΔMAPE agregado nas 4 células de decisão, IC 95 % < 0 (um único teste).
- C2: ΔCRPS ≤ 0 em todas as células de decisão.
- C3: cobertura a 80 % entre 77 % e 83 % em cada célula de decisão, ou não pior que a do campeão.
- C4: nenhuma célula de decisão pior que +0,05 pp de MAPE.
- C5: 0 fugas (rolante, horizontes, ledger).
- C6: dados reais, só leitura: sem regressões grosseiras (> 0,3 pp de MAPE) se houver ≥ 200 reps
  cronometradas; caso contrário, "não avaliável" e dito explicitamente.
- Relatados (não decidem): próxima rep, semana, mês, regimes (4001–4010), ano, paridade.

Se falhar, o v1.0 fica mesmo assim em sombra (não muda nada para o treinador), marcado como "não
confirmado", e o campeão continua.

### 2.5 Experiências

| Id | Pacote | Hipótese | Horizonte / métrica | Aceitação | Orçamento |
|---|---|---|---|---|---|
| E1 | P3 | O expoente de Riegel muda com a distância: um expoente para ≤ 100 m e outro para > 100 m (o 2.º encolhido para o 1.º) liga melhor 50/100 aos 200/400 e à velocidade crítica | dia / MAPE | R1–R6, R9, R10 | 1 |
| E2 | P3 | O estilo principal do atleta (campo do site) é relativamente mais rápido: o fator desse estilo parte de "equipa − δ", δ aprendido dos colegas (prior 2 % ± 2 %) | dia / MAPE | idem | 1 |
| E3 | P3 | Os resultados de provas (campo do site: resultados e recordes) são observações do mesmo motor (MAX, da partida, com fato, fator "prova" aprendido): ajudam o arranque a frio de atletas novos e as reps MAX/ritmo de prova | dia / MAPE | idem | 1 |
| E4 | P1 | Resíduos autocorrelacionados dentro da série: somar ρ × (erro da rep anterior da mesma série) à previsão seguinte (ρ afinado no ajuste); ganho medido por posição na série | próxima rep / MAPE | idem no horizonte próxima rep | 1 |
| E5 | P1 | As variâncias do filtro (nível, dia AR(1), sessão, rep) foram afinadas com o gerador 2.0; re-estimadas por verosimilhança preditiva nas sementes de ajuste do gerador 3.0 melhoram dia e próxima rep | dia / MAPE (próxima rep relatado) | idem | 1 |
| E6 | P2 | Caudas pesadas: distribuição preditiva Student-t (ν afinado no ajuste) em vez de normal, com o mesmo intervalo conformal | dia / CRPS | R1, R9 em CRPS; R2–R6, R10 | 1 |
| E7 | P2 | Conformal também estratificado por semanas de histórico do atleta (atletas novos): cobertura certa por tamanho do grupo e por atleta | dia / CRPS e erro de calibração | R1, R9 em CRPS; R4 com cobertura por estrato relatada | 1 |
| E8 | P4 | Contexto individual com sinal e atraso (sono de 2 noites, ginásio na véspera, turno) melhora atletas com efeitos fortes (incluindo efeitos invertidos dos atípicos) | dia / MAPE + R7 por atleta | idem | 1 |
| E9 | P4 | Encolhimento local: quando os erros de um atleta num fator apontam sempre para o mesmo lado, a força do prior da equipa nesse fator desce (o grupo pesa menos quando a evidência individual o contradiz) | dia / MAPE, atípicos | idem | 1 |
| E10 | P4 | (Condicional) versão por atleta de uma experiência de P1–P4 que falhe a regra mas cumpra o critério da R7 | dia / MAPE | idem | 1 |
| E11 | P5 | O défice de regresso depende da duração da pausa com uma forma aprendida da equipa (em vez de fixa) e do escalão; velocidade de aprendizagem maior nas 2 primeiras semanas | dia, células de regime (3001–3010), 2 primeiras semanas | R1–R6 nas 4 células de regime; células de decisão sem piorar (R2) | 1 |
| E12 | Fadiga | Tentativa única: fadiga individual só ativa depois de ≥ N séries do atleta (N escolhido no ajuste), sem a dimensão "sensibilidade ao volume" (não identificável), probabilidade de quebra recalibrada no ajuste | dia / MAPE + quebra | R1–R6, R9, R10 e R8; se falhar, sai do produto | 1 |
| E13 | P6 | Previsão de tempos de prova a partir do estado (motor, Riegel, forma no dia da prova, fato, fator prova) com intervalo conformal | provas sintéticas / MAPE e cobertura | MAPE < referência (melhor tempo anterior + desenvolvimento esperado) com IC < 0; cobertura 80 % ± 5 pp | 1 |
| E14 | P7 | (Condicional: ≥ 2 candidatos que ganham em células diferentes e com correlação dos erros < 0,8) combinação com pesos online | dia / MAPE | idem | 1 |
| E15 | P8 | Aprendizagem ativa: sugerir o dado em falta (ou a série a cronometrar) que mais reduz a incerteza vs ao acaso, mesmo orçamento | redução de MAPE nas reps seguintes | IC < 0 | 1 |

Não se testa uma matriz atleta × evento de baixo rank genérica: no gerador 3.0 as zonas, estilos e
material de cada atleta são sorteados **independentemente**, por isso essa estrutura não tem nada
que aproveitar além do que E1–E3 já cobrem; testá-la seria gastar orçamento numa experiência que
não pode ganhar, e acrescentar correlações ao gerador para a fazer ganhar seria Goodhart. Fica
como limite documentado.

### 2.6 Hipóteses do gerador 3.0 e onde o modelo as pode estar a aproveitar (Goodhart)

| Hipótese do gerador | O modelo usa a mesma forma? | Risco |
|---|---|---|
| Tempo de uma rep = estrutura (lei de potência por troços, ≤ 100 m / > 100 m) × zona × estilo × material, multiplicativo | Sim (log-linear); E1 copia os troços | Ganho de E1 é um limite superior; na realidade a curva é mais suave |
| Zonas de treino = frações fixas da velocidade crítica, por atleta | Sim | Treinadores reais podem nadar "A2" de forma inconsistente |
| Estilo principal 2–5 % relativamente mais rápido | E2 aprende δ da equipa (prior 2 %) | Moderado |
| Ruído da rep Student-t (4–6 gl) por atleta + erro de cronometragem absoluto | E6 usa t; o filtro já tem ruído relativo + absoluto | Caudas reais podem ser diferentes |
| Forma: impulso-resposta de 3 componentes, choque diário AR(1), choque de sessão normal | O filtro tem nível + AR(1) diário + sessão | Estrutura muito parecida: o ganho do filtro é otimista |
| Défice de regresso após pausa com forma exponencial | O modelo usa uma forma parecida | Otimista nos regressos |
| W′ com precipício, recuperação exponencial | fatigue.ts usa a mesma física | Otimista (já se viu que mesmo assim não passou) |
| Provas = esforço máximo da partida com fato e −1 % de "dia de prova" | E3/E13 aprendem o fator prova (não o fixam) | Moderado; provas reais têm táticas e eliminatórias |
| Erros de digitação de 4 tipos | A deteção de suspeitos foi desenhada a olhar para estes tipos | Otimista |
| Efeitos de contexto pequenos, com sinal individual | E8 | Bem-estar raro → difícil de aprender também na realidade |
| Progressão suave por idade cronológica (gerador 4.0) | Sim: `DEVELOPMENT_BY_AGE` (`state-model.ts`) tem a mesma forma por idade; adulto sem progressão líquida | Ganho no arranque otimista (auditoria SY-8) |

### 2.7 Robustez (engenharia, não conta para o orçamento)

Cadeia de degradação (estado → mediana → último valor → "sem estimativa", nunca NaN), determinismo
e versão do modelo; orçamento de desempenho e estado incremental por equipa (checkpoint, sem
reprocessar o histórico a cada pedido); testes por propriedades (monotonia, sem fuga, invariância a
reordenação, dados em falta e erros de digitação, sondas contrafactuais); paridade por subgrupo;
interruptor de emergência e alertas de deriva/calibração a partir do ledger; sem alegações médicas.

## 3. Registo

### Tentativas anteriores (gerador 2.0 e 3.0)

| Data | Fase | Mudança | Sementes | Resultado | Decisão |
|---|---|---|---|---|---|
| 2026-10-05 | 1 | Qualidade de dados + conformal | 1001–1015 | MAPE −0,07 a −0,26 pp; calibração −6 a −25 pp | Mantida |
| 2026-10-05 | 2 | Modelo de estado hierárquico | 1001–1015 | MAPE −0,20 a −0,36 pp | Mantida |
| 2026-10-05 | 3 | Contexto (turno, 2.º treino, sono, ginásio) | 1001–1015 | ≈ 0 | Rejeitada |
| 2026-10-05 | 4 | Banister | 1001–1015 | +0,05 pp com poucos dados | Rejeitada |
| 2026-10-05 | 5 | Ensemble online | 1001–1015 | +0,01 pp | Rejeitada |
| 2026-10-05 | 6 | Sazonalidade + âncoras | 1001–1010 (regimes) | ano 3,36 → 2,63 %; mês 2 de 4 | Rejeitada pela regra; âncoras só no ano, em sombra (decisão do utilizador) |
| 2026-10-05 | (i) | Aprendizagem ativa (que série cronometrar) | 1001–1015 | −0,16 / −0,065 pp vs acaso | Positiva |
| 2026-10-05 | v3-1 | Fadiga individual com precipício | 1001–1015 | típico/denso −0,08 pp, arranque/esparso n.s.; R1, R3 ✗ | Rejeitada |
| 2026-10-05 | v3-1 R7 | A mesma, por atleta | 1001–1015 | −0,04 pp em 2 de 4; nunca pior | Rejeitada |
| 2026-10-05 | v3-1 R8 | Probabilidade de quebra | 1001–1015 | Brier melhor em 2 de 4 | Rejeitada |

### Fase final

| Id | Data | Sementes | Resultado (pp, IC) | Regras | Decisão |
|---|---|---|---|---|---|
| E1 | 2026-10-05 | ajuste 1–5 | ΔMAPE agregado −0,010 pp; CRPS pior em arranque (+0,021) e esparso (+0,007) | — | **Abandonada no ajuste** (não gastou orçamento): o expoente único já é compensado pelos fatores de zona e de ritmo de prova |
| E2 | 2026-10-05 | desenv. 3001–3015 | agregado −0,021 (lim. 99,67 %: −0,010); arranque −0,028 [−0,054; −0,005], esparso −0,044, típico −0,009, denso −0,005 | R1–R10 ✓ | **Aceite** ([resultado](results/final-E2.md)) |
| E3 | 2026-10-05 | desenv. 3001–3015 | agregado −0,054 (lim. −0,022); arranque −0,090 [−0,155; −0,029], esparso −0,092, típico −0,026, denso −0,009 | R1–R10 ✓ | **Aceite** ([resultado](results/final-E3.md)); campeão = atual + E2 + E3 |
| E4 | 2026-10-05 | ajuste 1–5 | próxima rep: ρ = 0,1 → −0,005 pp; ρ ≥ 0,2 pior | — | **Abandonada no ajuste**: o filtro já absorve a correlação dentro da série |
| E5 | 2026-10-05 | ajuste 1–5 | 1.ª procura (por engano otimizou MAPE em vez da verosimilhança pré-registada): dia −0,027 mas CRPS pior e próxima rep +0,05 — descartada antes de qualquer corrida em desenvolvimento; procura pré-registada (verosimilhança dia + próxima rep): agregado −0,009 pp, R1/R9 falham | — | **Abandonada no ajuste**; P1 fecha sem experiência aceite (1.º pacote sem ganho) |
| E6 | 2026-10-05 | desenv. 3001–3015 | ΔCRPS agregado −0,006 (lim. −0,004); arranque −0,013 [−0,016; −0,009], esparso −0,008, típico −0,002, denso −0,001; MAPE e intervalo iguais | R1–R10 ✓ (CRPS) | **Aceite** ([resultado](results/final-E6.md)); ν = 4 escolhido no ajuste |
| E7 | 2026-10-05 | ajuste 1–5 | ΔCRPS agregado +0,007 pp (pior); calibração ligeiramente melhor | — | **Abandonada no ajuste** |
| E8 | 2026-10-05 | desenv. 3001–3015 | agregado −0,017 (lim. −0,010); arranque +0,003, esparso +0,002 (n.s.), típico −0,019 [−0,030; −0,009], denso −0,053 [−0,071; −0,038]; R7: 18 % dos atletas melhoram, 5 % pioram | R1 ✗ (2 de 4) | **Rejeitada** ([resultado](results/final-E8.md)); nas células de decisão não há bem-estar (só turno/2.º treino); critério da R7 não cumprido → E10 não corre |
| E9 | 2026-10-05 | ajuste 1–5 | agregado +0,025 pp (pior; denso +0,051): reabrir a incerteza de um fator persegue o ruído do dia | — | **Abandonada no ajuste**; E10 não corre; P4 fecha sem experiência aceite |
| E11 | 2026-10-05 | ajuste (regimes 1–3) | mais incerteza no regresso: pior (+0,003 a +0,010 pp); forma do défice 14 d: −0,001 pp; o erro nas 2 primeiras semanas após a pausa (1,32–1,46 %) já não é maior que o das semanas seguintes | — | **Abandonada no ajuste**; P5 fecha sem experiência aceite. Escalão não testado: no gerador o destreino não depende da idade e na realidade a evidência é fraca |

**Paragem (2026-10-05):** P4 e P5 seguidos sem experiência aceite → fim dos pacotes de melhoria (P7 e P8 não correm). Correm ainda, como pré-registado, E12 (fadiga, sementes 2001–2015) e E13 (provas). Depois: congelar v1.0 = estado + E2 + E3 + E6 (+ E12 se passar) e confirmação única.
| E12 | 2026-10-05 | fadiga 2001–2015 (única) | agregado −0,092 (lim. −0,033); arranque −0,068 [−0,135; −0,001], esparso −0,081 [−0,169; 0,005], típico −0,115, denso −0,105; quebra: Brier melhor que a taxa da equipa em 4 de 4 (−0,021 a −0,030); 27 % dos atletas melhoram, 3 % pioram | R1–R10 ✓, R8 ✓ | **Aceite** ([resultado](results/final-E12.md)). Afinado no ajuste: sem dimensão de volume, N = 0 (ativar só depois de N séries piorava no ajuste), recalibração da quebra a = −1,352, b = 0,472. Arranque passa por pouco. A quebra passa a R8 **só em sintético**: a prescrição continua fora da interface (decisão do utilizador) |
| E13 | 2026-10-05 | desenv. 3001–3015 | na véspera: modelo vs melhor tempo anterior + desenvolvimento −0,186 [−0,233; −0,141] pp, cobertura 80 % = 83,4 % (3304 provas); 28 dias antes: −0,071 [−0,103; −0,039], cobertura 83,3 % (no arranque a referência ganha: 1,73 % vs 1,65 %); oráculo ≈ 0,47 % | IC < 0 ✓, cobertura ✓; fuga 0 (teste em `races.test.ts`) | **Aceite** ([resultado](results/final-E13.md)) |

**Modelo congelado v1.0 (2026-10-05):** estado + E2 (estilo principal) + E3 (provas como observações) + E6 (caudas t, ν = 4) + E12 (fadiga individual com precipício, quebra recalibrada) + E13 (previsão de provas). Orçamento gasto em desenvolvimento: 6 de 15 (E2, E3, E6, E8, E12, E13); 7 abandonadas no ajuste (E1, E4, E5, E7, E9, E11) ou não ativadas (E10); E14/E15 não correm (paragem).

### Confirmação (2026-10-05, sementes 4001–4015, uma única vez)

v1.0 vs estado 2.0 (o campeão antes da fase final), células de decisão, horizonte dia
([resultado](results/confirmacao-v1.md); provas: [resultado](results/confirmacao-v1-provas.md)):

| Cenário | estado 2.0 | v1.0 | ΔMAPE [IC 95 %] | ΔCRPS | Cobertura 80 % (campeão) |
|---|---|---|---|---|---|
| arranque | 3,15 % | 2,98 % | −0,169 [−0,259; −0,087] | −0,164 | 77 % (75 %) |
| esparso | 2,98 % | 2,76 % | −0,221 [−0,343; −0,116] | −0,168 | 80 % (78 %) |
| típico | 2,00 % | 1,85 % | −0,146 [−0,193; −0,100] | −0,110 | 79 % (78 %) |
| denso | 1,67 % | 1,56 % | −0,106 [−0,134; −0,078] | −0,082 | 80 % (79 %) |

- **C1** ΔMAPE agregado −0,161 [−0,213; −0,113] ✓ · **C2** CRPS melhor em todas ✓ · **C3** cobertura ✓ ·
  **C4** nenhuma pior ✓ · **C5** fuga 0 ✓ · **C6** dados reais: **não avaliável** (0 tempos na base de
  produção; 2 atletas, 2 treinos, 1 competição, 0 resultados — consulta só de leitura).
  **Confirmação: PASSA.**
- Relatados: semana −0,10 a −0,23 pp; mês −0,06 a −0,18; ano (multi-ano) −0,061; regressos de
  agosto −0,10 a −0,12 (dia); paridade: todos os subgrupos melhoram (−0,08 a −0,20 pp); quebra:
  Brier melhor que a taxa da equipa em 4 de 4; 26 % dos atletas melhoram com IC < 0, 2 % pioram.
- **Regressão assinalada**: próxima rep pior com poucos dados — arranque +0,073 [0,013; 0,130],
  esparso +0,081 [0,049; 0,111] (melhor em típico −0,028 e denso −0,042). Vem da fadiga individual
  com pouca informação; abaixo do limiar de +0,3 pp, mas real.
- Provas: na véspera −0,183 [−0,231; −0,136] pp vs melhor tempo anterior, cobertura 83,6 %;
  28 dias antes −0,072 [−0,106; −0,034], cobertura 83,8 % (no arranque a referência ganha).

**Holm** sobre as 6 experiências corridas em desenvolvimento/fadiga (E2, E3, E6, E8, E12, E13):
todas têm p < 0,001 (aproximação normal a partir dos intervalos bootstrap), abaixo do limiar de
Holm mais exigente (0,05/6); E8 foi rejeitada pela R1 (ganho só com muitos dados), não pela
significância. Nenhuma decisão muda.

**Fim da otimização.** O v1.0 fica congelado; qualquer melhoria futura é uma versão nova.

## 4. Pré-registo v2 (gerador 5.0)

Escrito em 2026-11-09, **antes de qualquer corrida do v2**: nenhuma métrica de modelo foi calculada com o gerador
5.0 e nenhum resultado aparece nesta secção. **Vinculativo:** tarefas seguintes não editam esta secção; qualquer
mudança entra só como subsecção "Emenda AAAA-MM-DD" acrescentada no fim, com o motivo.

*2026-11-09, ronda de revisão 1 (antes de qualquer corrida; sem métricas v2, só exportações das sementes de ajuste
7001–7005):* §4.3 corrigida no lugar e §4.5 acrescentada para fechar graus de liberdade apontados na revisão
(pacote, estatística de decisão, DM-HLN, CRPS, escolha do candidato, confirmação, bootstrap, horizontes, fallback
vazio). **Em caso de diferença, §4.5 prevalece sobre §4.4.**

*2026-11-09, ronda de revisão 2 (correção pré-dados, mesmas condições):* §4.5 corrigida no lugar — CRPS por pinball
para todos os modelos, PIT só para modelos com distribuição, série única do DM-HLN com HAC, empates, a que modelo se
aplicam (e)/(f), H1 falhada na confirmação, fallback vazio por par.

*2026-11-09, ronda de revisão 3 (correção pré-dados; sem métricas v2, só exportações das sementes de ajuste
7001–7005):* §4.5.1 acrescentada (índice de semana do DM-HLN, horizonte de (d) e do DM-HLN, amostra de (e)/(f),
distribuição de referência do HLN). A partir daqui vale a regra de emendas acima.

### 4.1 Âmbito

- Gerador: **5.0**, congelado no commit `852d61a` (tag local `gerador-5.0`), `apps/web/src/lib/ml/synthetic5.ts`
  SHA-256 `a44a24744d5c6f6c403db1782015958c3ee23aabc824c44c41f7cf0c47aa3d06` (igual ao de
  `docs/ml/datasheet-gerador.md`). Outro SHA-256 em `runs.jsonl` invalida a corrida para este pré-registo.
- Modelo de referência: **v1.0.1** (congelado, `apps/web/src/lib/ml/v1.ts`).
- Questão aberta: a **QUESTÃO PARA O DONO (R7)** do datasheet (juntar provas A e B no CV entre competições) está por
  decidir. Diz respeito à bateria de realismo, não ao modelo, e **não altera nenhum critério** deste pré-registo.

### 4.2 Texto do plano-mestre (copiado literalmente)

Plano-mestre (`docs/superpowers/plans/2026-11-05-auditoria-plano.md`, Fase 3, passo 2):

> **Pré-registo v2** em `docs/ml/experiments.md`: H1–H4, critérios (IC por bootstrap por cluster de atleta BCa < 0
> em ≥ 3/4 células; DM-HLN + Holm p < 0,05; ganho mínimo ≥ 0,05 pp; cobertura 80 % ∈ [77, 83] por horizonte e
> grupo com n ≥ 200; PIT KS p > 0,01; fuga 0 com o teste da T16), sementes **7001–7005 ajuste, 7101–7115
> desenvolvimento, 8001–8015 confirmação de uso único**, avaliação em **todas** as reps com cadeia de fallback.

Plano-mestre, passo 4: **Regra de paragem:** 2 pacotes seguidos sem ganho, orçamento esgotado, ou **H1 falha** →
parar; o produto fica com a heurística + modelo atual, e isso documenta-se. Máx. 8 experiências.

`docs/auditoria/ml-modelacao.md` §5:

> **Hipóteses (uma por linha, decididas no horizonte dia, células de decisão):**
> - H1 — v1.0.1 bate a heurística "devia fazer", média móvel (k = 5) e ridge linear **em todas as reps** (baselines
>   com cadeia de fallback), ΔMAPE < 0 com DM-HLN + Holm sobre as baselines.
> - H2 — LightGBM quantis (10/50/90) + CQR, com features só do passado, não é pior que o v1 (margem 0,05 pp) com
>   cobertura 80 % ± 3 pp por grupo sexo × escalão.
> - H3 — modelo de efeitos mistos (atleta, prova; `statsmodels` MixedLM → `bambi`) não é pior que o v1.
> - H4 — ablação: retirar cada um de E2/E3/E6/E12 do v1 piora ≥ 0,05 pp (senão o componente sai em v2).
>
> **Critérios pré-registados:** ΔMAPE em todas as reps com IC 95 % (bootstrap por cluster de atleta, BCa) < 0 em
> ≥ 3 de 4 células; DM-HLN p < 0,05 após Holm; ganho mínimo relevante ≥ 0,05 pp (ou ≥ 0,3 × CV intra-atleta);
> CRPS e PIT sem degradação (KS do PIT p > 0,01); cobertura 80 % ∈ [77 %, 83 %] por horizonte e por grupo com
> n ≥ 200; fuga 0 com o teste reforçado (ML-5).
>
> **Regra de paragem:** máx. 8 experiências; parar após 2 pacotes seguidos sem ganho ou se H1 falhar (nesse caso
> o produto fica com a heurística + modelo atual, e isso documenta-se).

### 4.3 Sementes

| Conjunto | Sementes | Uso |
|---|---|---|
| ajuste | 7001–7005 | afinação; pode repetir-se |
| desenvolvimento | 7101–7115 | decide H1–H4; **uma corrida por experiência**, sem segunda tentativa |
| confirmação | 8001–8015 | **uso único**; recusada por código depois da primeira corrida (guarda implementada nas T30/T40; gastas na confirmação de 2026-11-11) |

Fonte única em código: `V2_SEED_SETS` (`apps/web/src/lib/ml/runs.ts`); o harness Python repete os mesmos números e
um teste compara-os (T30). Gastas, **nunca decidem nada**: 2001–2015, **4001–4015** (confirmação v1), 6201–6215;
já vistas: 1001–1015, 3001–3015, 6001–6200. Demo: 9001+.

### 4.4 Concretizações (o texto acima não as fixa; fixadas aqui antes de correr)

- **Células:** `arranque`, `esparso`, `tipico`, `denso` do gerador 5.0, horizonte **dia**. **Grupos** (cobertura):
  sexo × escalão FPN.
- **Cadeia de fallback** (todos os modelos e baselines): previsão própria → média móvel k = 5 do mesmo grupo
  (distância, estilo, piscina, intensidade) do atleta → mediana da equipa nesse grupo → ritmo mediano da equipa ×
  distância. Cada rep regista que elo a serviu.
- **Ganho mínimo:** vale o do plano-mestre (≥ 0,05 pp); o "0,3 × CV intra-atleta" de §5 é só relatado.
- **H1** = superioridade (critérios completos) do v1.0.1 sobre cada baseline; família Holm = as 3 baselines.
- **H2/H3** = não-inferioridade: limite superior do IC de ΔMAPE < +0,05 pp em ≥ 3/4 células, mais cobertura e PIT.
  Conta como **ganho** só se também cumprir os critérios de superioridade.
- **H4** = 4 ablações (E2, E3, E6, E12); o componente sai do candidato v2 se a ablação não piorar ≥ 0,05 pp; sair
  conta como ganho (modelo mais simples).
- **Testes:** DM-HLN sobre perdas agregadas por atleta-semana; Holm dentro de cada hipótese; no fim relata-se Holm
  das 8 experiências.
- **Orçamento (8):** H1 (1) → H2 LightGBM + CQR (1) → H3 MixedLM (1) + bambi (1) → H4 (4).
- **Se H1 falhar:** paragem, sem confirmação; 8001–8015 ficam por gastar.
- **Confirmação:** candidato v2 congelado vs v1.0.1, mais a afirmação H1, **uma única vez** em 8001–8015, relatada
  passe ou não. Sem candidato → confirma-se só H1.

### 4.5 Regras de decisão fixadas (2026-11-09, rondas de revisão 1 e 2, sem métricas v2)

Cada regra leva a justificação numa linha. ΔMAPE = MAPE(modelo em teste) − MAPE(referência), em pp, no horizonte
**dia**, por célula; negativo = o modelo em teste erra menos.

- **Pacote** = uma experiência (uma corrida em desenvolvimento): H1, H2 (LightGBM + CQR), H3a (MixedLM), H3b
  (bambi), H4-E2, H4-E3, H4-E6, H4-E12, por esta ordem; orçamento = 8 pacotes. *Porquê:* a unidade do orçamento e
  a da paragem passam a ser a mesma, sem agrupamentos escolhidos depois.
- **Paragem:** H1 falha → parar logo. Senão, a partir de H2, parar depois de **2 pacotes seguidos sem ganho** (ex.:
  H2 e H3a sem ganho → H3b e H4 não correm) ou com os 8 gastos. *Porquê:* é a regra do plano-mestre aplicada à
  unidade acima; H1 é uma porta, não um ganho.
- **Superioridade** (H1, e "ganho" em H2/H3), em **≥ 3 das 4 células, com (a) e (b) nas mesmas células**:
  (a) limite superior do IC 95 % BCa de ΔMAPE < 0; (b) estimativa pontual de ΔMAPE ≤ −0,05 pp; mais, uma vez
  agregado sobre as 4 células, (c) DM-HLN p < 0,05 após Holm, com sinal a favor do modelo; e ainda (d) CRPS,
  (e) PIT, (f) cobertura e (g) fuga como abaixo. *Porquê:* o IC dá a evidência e o ganho mínimo a relevância; a
  relevância vai na estimativa pontual, como no plano-mestre, e não num limite do IC, para não exigir duas vezes.
- **Não-inferioridade** (H2/H3): em ≥ 3/4 células, limite superior do IC 95 % BCa de ΔMAPE < +0,05 pp; mais
  (d)–(g). DM-HLN **não decide** a NI (só relatado). *Porquê:* um teste de NI é a comparação do IC com a margem;
  o DM testa diferença zero, que não é a hipótese.
- **H4 (ablação):** ΔMAPE = MAPE(v1 sem o componente) − MAPE(v1). O componente **fica** só se a estimativa pontual
  for ≥ +0,05 pp em ≥ 3/4 células; senão **sai** (= ganho). IC, DM-HLN e Holm das 4 ablações só relatados.
  *Porquê:* tirar um componente é simplificar; basta não haver perda relevante, sem exigir significância.
- **DM-HLN:** perda = APE de cada rep; diferença de perdas = APE(modelo em teste) − APE(referência), rep a rep.
  **Uma série semanal única** que junta as **15 sementes de desenvolvimento** e as **4 células**: o valor de cada
  semana é a média, ponderada pelo número de reps, das diferenças de todas as reps com esse índice de semana de
  calendário. Variância HAC de Newey–West com ⌊T^(1/3)⌋ desfasamentos (T = n.º de semanas), depois a correção HLN;
  bicaudal, com sinal a favor do modelo exigido. Um teste por comparação. Holm dentro de cada hipótese: H1 =
  família das 3 baselines; H2 = 1 comparação; H3 = família {MixedLM, bambi}; H4 relatado. No fim relata-se Holm
  das 8. *Porquê:* semanas com peso igual e reps com peso igual dentro de cada semana (não é exatamente o peso do
  MAPE, que pesa cada rep por igual); o HAC cobre a autocorrelação deixada pelos efeitos persistentes de atleta.
- **(d) CRPS sem degradação:** para **todos** os modelos, v1 incluído, CRPS aproximado por 2 × média do pinball em
  τ ∈ {0,1; 0,5; 0,9}, normalizado pelo tempo observado (em %, unidades do MAPE), calculado da mesma forma em
  todo o lado; limite superior do IC 95 % BCa de ΔCRPS < +0,05 pp em ≥ 3/4 células. Uma baseline só pontual tem
  os 3 quantis iguais à previsão, e então esta aproximação dá exatamente o erro absoluto (o APE). *Porquê:* um só
  método serve modelos t (v1) e só de quantis (LightGBM + CQR) sem ajustar distribuições; a margem do MAPE vale
  porque o CRPS generaliza o erro absoluto.
- **(e) PIT:** KS do PIT contra U(0, 1) com p > 0,01 em cada uma das 4 células, no horizonte dia. Só para modelos
  com distribuição completa (v1, MixedLM, bambi). **Não se aplica a modelos só com quantis** (LightGBM + CQR): esses
  são julgados pela cobertura (f) em vez do PIT. *Porquê:* o PIT não está definido a partir de 3 quantis sem uma
  regra de caudas inventada.
- **(f) Cobertura 80 %** ∈ [77, 83] % por horizonte e por grupo (sexo × escalão FPN) com n ≥ 200, nos horizontes
  **rep e dia** (os dois que o exportador da T29 gera; o rótulo `próxima rep` do export é o horizonte rep); grupos
  com n < 200 só relatados. *Porquê:* "por horizonte" do plano-mestre aplicado aos horizontes que existem no harness.
- **A que modelo se aplicam (e) e (f):** só ao modelo em teste — o v1.0.1 em H1, o modelo de H2/H3 em
  desenvolvimento e o **candidato selecionado** na confirmação; as baselines pontuais não têm PIT nem intervalo.
- **(g) Fuga:** 0 violações com o `checkCausality` da T25/T16, nos horizontes rep e dia.
- **Bootstrap:** BCa por cluster de atleta, B = 2000 reamostragens, `numpy.random.default_rng(0)`; os mesmos
  clusters reamostrados para todas as comparações da mesma corrida (pares). *Porquê:* B ≥ 2000 é o habitual para
  BCa e uma semente fixa torna o IC reproduzível.
- **Fallback vazio:** se o último elo (ritmo mediano da equipa × distância) não existir para a rep, a rep sai da
  avaliação dos dois modelos **desse par de comparação** (não globalmente) e é contada e relatada por célula e por
  par. *Porquê:* os dois modelos comparados são avaliados no mesmo conjunto de reps, sem inventar uma previsão.
- **Escolha do candidato v2** (determinística): entre H2, H3a e H3b com ganho, o melhor M* é o de menor média, sobre
  as 4 células, da estimativa pontual de ΔMAPE. **Empate** = |média(M) − média(M*)| ≤ 0,01 pp, sempre medido contra
  M* (não entre pares, por isso não há cadeias: A~M*, B~M* e A≁B não importa). Entre M* e os empatados com ele
  escolhe-se o mais simples na ordem fixa MixedLM < bambi < LightGBM. As saídas do H4
  aplicam-se só se nenhum de H2/H3 tiver ganho: o candidato é então o v1 sem **todos** os componentes que saíram,
  em conjunto. Sem ganho em lado nenhum → sem candidato. *Porquê:* a regra fica escrita antes de ver resultados.
- **Confirmação (8001–8015, uma vez):** (i) H1 passa se o v1.0.1 cumprir a superioridade acima sobre as 3
  baselines; (ii) candidato de H2/H3 passa se cumprir a superioridade sobre o v1.0.1; candidato do H4 passa se
  cumprir a não-inferioridade sobre o v1.0.1. Critérios, células, B e semente iguais aos do desenvolvimento.
  Relatado passe ou não; não há segunda corrida. Se H1 falhar em desenvolvimento, para-se **sem corrida de
  confirmação**, mostre (ii) o que mostrar. Se (i) falhar na confirmação, aplica-se a regra de paragem: o produto
  fica com a heurística + modelo atual e o v2 **não** entra, mesmo que (ii) passe. O v2 só entra em sombra se (i) e
  (ii) passarem. *Porquê:* H1 é a porta de toda a fase; um v2 sem baselines batidas não tem referência.

#### 4.5.1 Ronda de revisão 3 (2026-11-09, correção pré-dados)

Prevalece sobre o resto de §4.5 onde houver diferença.

- **N1 — índice de semana do DM-HLN:** semanas inteiras contadas desde a primeira data do dataset (2025-09-01),
  índice = ⌊(data − 2025-09-01) / 7 dias⌋; a série é ordenada por esse índice. *Porquê:* o número de semana ISO
  reinicia em janeiro e baralharia a ordem de que depende a variância Newey–West.
- **N2/N3 — horizonte:** o CRPS (d) e o DM-HLN aplicam-se **por horizonte**, nas mesmas 4 células de (a). *Porquê:*
  juntar horizontes misturaria erros de escala diferente numa só estatística.
- **N4 — amostra de (e) e (f):** usam as reps reduzidas do par, a mesma amostra da comparação. *Porquê:* o critério
  probabilístico e o de erro ficam medidos sobre exatamente as mesmas reps.
- **N5 — distribuição de referência:** a estatística HLN compara-se com t(T − 1). *Porquê:* é a convenção de Harvey,
  Leybourne & Newbold (1997) para amostras finitas.

*2026-11-09, ronda de revisão 4 (correção pré-dados; sem métricas v2, só exportações das sementes de ajuste
7001–7005):* duas regras acrescentadas a §4.5.1; prevalecem sobre §4.5, incluindo "A que modelo se aplicam (e) e (f)".

- **Decisão só nas células de (a):** os critérios (d) e DM-HLN decidem apenas dentro das 4 células de (a); qualquer
  horizonte fora dessas células, incluindo rep se não for célula, é só relatado e nunca decide. *Porquê:* uma única
  unidade de decisão (horizonte dia, 4 células) evita multiplicar critérios e testes.
- **(e) e (f) só no candidato:** aplicam-se apenas ao modelo candidato; para o v1, que é a referência, os valores
  de (e) e (f) são relatados e nunca bloqueiam nada. *Porquê:* a calibração exige-se ao modelo que pode entrar no
  produto; o v1 já está congelado e em produção.

#### 4.5.2 H3: efeitos aleatórios cruzados (2026-11-10, nota pré-dados)

H3 pré-regista efeitos aleatórios "atleta, prova" (§4.2); prevalece sobre qualquer simplificação. A exportação não
tem coluna de prova: **prova realiza-se como estilo × distância**, a chave de grupo das baselines. Os efeitos são
**cruzados** (interceptos aleatórios independentes de atleta e de prova; em statsmodels, um grupo constante e
`vc_formula` com `atleta` e `prova`; em bambi, `(1|atleta) + (1|prova)` com `sample_new_groups=True`). Efeitos fixos:
carga7dM, historicoGrupo, semanasHistorico, log da distância, sexo, piscina, intensidade. Variância preditiva: SE
dos efeitos fixos + variância dos efeitos aleatórios (condicional se o atleta/prova foi visto, completa se não) +
residual. Valores fixos, sem afinação: MIN_TRAIN = 200, refit_days = 7. Nenhum dado de desenvolvimento foi visto.

#### 4.5.3 Emenda 2026-11-10: concretizações do avaliador H1 (nota pré-dados)

Escrita com o avaliador (`ml/src/aquastats_ml/h1.py`) antes de qualquer exportação ou corrida em 7101–7115; só as
sementes de ajuste 7001–7005 foram usadas (ensaio `v2-h1-ensaio`, que não decide nada). Não muda nenhum critério;
fixa a leitura mais conservadora onde o texto acima deixa a implementação em aberto.

- **Amostra e alvo:** todas as reps exportadas (o exportador só traz reps plausíveis; `limpa` não filtra); APE e CRPS
  normalizados pelo tempo observado `timeS`, nunca pela `verdade` sintética.
- **Cluster do bootstrap:** atleta **dentro da semente** (os ids de atleta repetem-se entre sementes, que são equipas
  independentes). Mesmo `default_rng(0)` e mesmos clusters em todos os pares; se o fallback vazio tirar um atleta
  inteiro de um par, o número de clusters por célula fica relatado.
- **Quantis e PIT do v1:** q_τ = mean + sd · t_df⁻¹(τ) (os `lo`/`hi` exportados coincidem com q10/q90); PIT =
  F_t((y − mean)/sd; df), só nas reps servidas pelo próprio v1 (elo 0).
- **Fronteiras, sem arredondar:** (a) limite superior < 0 estrito; (b) ≤ −0,05 pp inclusivo; (c) p Holm < 0,05
  estrito e estatística < 0 (diferença = APE(v1) − APE(baseline)), h = 1; (d) limite superior < +0,05 pp estrito.
  p em falta (NaN) ou célula sem dados contam como falha.
- **(d) e (a)/(b):** as ≥ 3/4 células de (d) contam-se à parte; "mesmas células" só se exige a (a) e (b), como escrito.
- **Empate:** a regra de empate de §4.5 (≤ 0,01 pp) serve só para escolher o candidato v2 e não se aplica a H1. Um
  empate entre o v1 e uma baseline não cumpre (a)/(b): H1 é rejeitada.
- **(e)/(f) em H1:** pela ronda 4 de §4.5.1, os valores do v1 são relatados e não decidem. A cobertura conta como não
  coberta uma rep com intervalo em falta (servida por fallback); grupos sexo × escalão com n < 200 só relatados.
- **(g) Fuga:** v1 pelo `checkCausality` TS da T25, corrido pelo exportador sobre os mesmos dados e registado em
  `manifest.json` (`causality`, por célula × semente × horizonte rep e dia); baselines pelo `causality.py` em todas
  as células × sementes, horizontes rep e dia. Qualquer violação, ou registo do v1 em falta, faz falhar (g).
- **Ridge:** α = 100, escolhido numa grelha {0,01; 0,1; 1; 10; 100; 1000} só em 7001–7005 (`v2tune-ridge-*` em
  `runs.jsonl`); fixo antes de H1.

*2026-11-10, correção de redação (pré-dados; nenhum critério muda):* o cluster atleta-dentro-da-semente acima é a
unidade **correta** (equipas independentes por semente), não a "leitura mais conservadora"; juntar ids iguais entre
sementes criaria clusters artificiais.

#### 4.5.4 Emenda 2026-11-10: concretizações dos avaliadores H2–H4 (nota pré-dados)

Escrita com os avaliadores (`ml/src/aquastats_ml/h234.py`) antes de qualquer corrida de H2–H4 em 7101–7115; só as
sementes de ajuste 7001–7005 foram usadas (ensaios `v2-H2-ensaio`, `v2-H3a-ensaio`, `v2-H4-ensaio`, que não decidem
nada). Não muda nenhum critério; fixa a leitura mais literal onde o texto acima deixa a implementação em aberto. Vale
tudo o que §4.5.3 fixou para H1 (amostra, alvo `timeS`, cluster atleta-na-semente, B, semente, fallback vazio por par).

- **Sentido:** ΔX = X(modelo em teste) − X(v1.0.1) em H2/H3; em H4, X(v1 sem o componente) − X(v1.0.1). A diferença do
  DM-HLN tem o mesmo sentido (estatística < 0 = a favor do modelo em teste).
- **Fronteiras, sem arredondar:** NI com limite superior < +0,05 pp estrito; (e) p > 0,01 estrito, nas 4 células;
  (f) [0,77; 0,83] inclusivo; (a), (b), (c), (d) como em §4.5.3; H4 fica com estimativa ≥ +0,05 pp, inclusivo. Célula
  sem dados ou p em falta contam como falha (em H4, uma célula em falta não conta para o componente ficar).
- **Classificação H2/H3:** "rejeitada" sem NI; "não pior" com NI = (NI em ≥ 3/4 células) + (d) + (e) + (f) + (g);
  "ganho" = NI + (a)+(b) nas mesmas ≥ 3/4 células + (c). A média de ΔMAPE da escolha do candidato é a média simples
  das 4 estimativas pontuais por célula; no empate (≤ 0,01 pp) só se tolera o erro de vírgula flutuante (10⁻¹²).
- **(c) Holm:** H2 = 1 comparação (p cru). H3 = família {MixedLM, bambi}, mas os dois pacotes correm em separado: o
  pacote que corre sem o p do outro (H3a sempre; H3b se o H3a não tiver resultado) usa 2p, o majorante do p de Holm
  qualquer que seja o outro; o H3b usa o Holm completo com o p cru do H3a (`v2-h3a.json`). A classificação do H3a é a
  da sua corrida e não muda depois.
- **(e) PIT:** MixedLM e bambi preveem uma normal no log-ritmo; PIT = Φ((log y − log q50) / sd), sd = (log q90 − log
  q50) / z₀,₉, só nas reps servidas pelo próprio modelo (elo 0). LightGBM + CQR: não se aplica (§4.5).
- **(f) Cobertura:** sobre as reps do par (N4), como no H1: uma rep servida pelo fallback não tem intervalo e conta
  como **não coberta**. Um horizonte sem nenhum grupo com n ≥ 200 falha (não há o que verificar). A cobertura só das
  reps do próprio modelo é relatada e não decide.
- **(g) Fuga:** H2/H3 = 0 violações do candidato com `causality.py` (horizontes rep e dia, todas as células ×
  sementes) **e** registo do v1 do exportador completo e a 0. Em H4 a regra é só a estimativa pontual (§4.5): (g) não
  entra; a fuga das ablações não é verificada aqui (o exportador só regista a do v1) e fica para a confirmação de um
  candidato H4, cuja não-inferioridade inclui (g).
- **Paragem e ordem por código:** em desenvolvimento o avaliador recusa, antes de registar a corrida, um pacote fora da
  ordem de §4.5 ou depois de a regra de paragem ter parado. `--experiment H4` avalia as ablações por ordem (E2, E3,
  E6, E12), cada uma um pacote; quando a regra para, as seguintes ficam "não corre" e não são avaliadas. No ensaio em
  ajuste avaliam-se todas e anota-se onde pararia.
- **bambi:** a preditiva de §4.5.2 calcula-se pelos momentos da posterior, sem sorteios: efeitos fixos + efeito do
  grupo visto; grupo novo = mistura dos grupos existentes em cada sorteio da posterior, que são os momentos exatos do
  `sample_new_groups=True` do bambi 0.21 (sorteia um grupo existente ao acaso); mais σ². Assim a previsão de uma rep não
  depende das outras reps pedidas (o teste de fuga) nem de ruído de Monte Carlo. `cores=1`; um `SamplingError` do
  PyMC é um ajuste falhado (fallback), como os erros numéricos.
- **MixedLM e bambi:** uma previsão que transborde (exp(log-ritmo ± z·sd) não finito) fica sem previsão e entra o
  fallback, como já acontecia com uma variância não finita.

*2026-11-10, acrescento (pré-dados; nenhum critério muda):* uma previsão exportada com `df` vazio ("sem caudas t",
`docs/ml/exportacao-tabelas.md`; é o caso de "v1 sem E6") é normal: quantis e PIT com t de df = ∞. O ensaio H4 em
7001–7005 parou num IC com quantis em falta por causa disto, antes da correção.

## 5. Registo v2

### H1 — v1.0.1 vs baselines (desenvolvimento 7101–7115, 2026-11-10, corrida única)

Exportação `export-ml-dev` (commit `29d7da6`, `dirty: false`, 120 registos de fuga do v1). A avaliação é
`python -m aquastats_ml.benchmark --seeds dev --experiment H1 --save v2-h1`, com pré-corrida às
2026-11-10T01:30:54.083Z e linha `ok` às 2026-11-10T01:46:56.830Z em `runs.jsonl`. O registo marca `dirty: true`
porque a linha da exportação ainda não estava no commit. Resultados completos em `docs/ml/results/v2-h1.{md,json}`.
Horizonte dia; ridge α = 100 (afinado só em 7001–7005). ΔX = X(v1.0.1) − X(baseline), em pp; IC 95 % BCa por
cluster atleta-na-semente, B = 2000, `default_rng(0)`.

| célula | n | vazias removidas | ΔMAPE vs devia fazer | ΔMAPE vs média móvel 5 | ΔMAPE vs ridge | ΔCRPS vs devia fazer / média móvel / ridge [limite sup.] | PIT KS p do v1 |
|---|---|---|---|---|---|---|---|
| arranque | 38 893 | 1 475 | −4,93 [−5,45; −4,53] | −5,79 [−6,30; −5,38] | −13,71 [−14,80; −12,62] | −5,91 [−5,50] / −6,77 [−6,35] / −14,70 [−13,60] | 1,1e-6 |
| esparso | 66 148 | 483 | −4,53 [−4,98; −4,14] | −5,52 [−5,94; −5,10] | −11,75 [−12,75; −10,86] | −5,53 [−5,13] / −6,52 [−6,10] / −12,75 [−11,86] | 5,7e-26 |
| tipico | 189 254 | 577 | −3,10 [−3,31; −2,91] | −4,24 [−4,46; −4,01] | −12,11 [−12,90; −11,36] | −4,03 [−3,83] / −5,17 [−4,93] / −13,04 [−12,29] | 6,4e-57 |
| denso | 226 309 | 394 | −2,73 [−2,93; −2,56] | −3,90 [−4,13; −3,69] | −11,29 [−12,22; −10,50] | −3,64 [−3,46] / −4,80 [−4,59] / −12,19 [−11,40] | 1,9e-40 |

As reps de fallback vazio são as mesmas nos 3 pares: o 1.º dia de cada equipa, sem passado. O v1 nunca ficou vazio.

| critério | devia fazer | média móvel 5 | ridge |
|---|---|---|---|
| (a)+(b) nas mesmas células | 4/4 cumpre | 4/4 cumpre | 4/4 cumpre |
| (c) DM-HLN estat. / p / p Holm (40 semanas) | −5,24 / 5,9e-6 / 5,9e-6 cumpre | −8,04 / 8,5e-10 / 1,7e-9 cumpre | −10,91 / 2,1e-13 / 6,2e-13 cumpre |
| (d) ΔCRPS limite sup. < +0,05 | 4/4 cumpre | 4/4 cumpre | 4/4 cumpre |
| (g) fuga | v1 0 (checkCausality TS, 120 registos); baselines 0 (rep e dia, todas as células × sementes) — cumpre | | |

**(e) e (f) do v1 são só relatados e não decidem, pela ronda 4 de §4.5.1** (o v1 é a referência congelada).
- **(f) Cobertura 80 %:** global 0,795 em rep e em dia. Os 12 grupos sexo × escalão têm todos n ≥ 200 e ficam
  todos dentro de [0,77; 0,83]. Em rep vão de 0,782 (M infantis B, n = 3 043) a 0,799 (M seniores); em dia vão de
  0,789 (M infantis B) a 0,799.
- **(e) PIT:** o KS rejeita a uniformidade em todas as células (p entre 1,1e-6 e 6,4e-57), e falharia o limiar
  p > 0,01 se decidisse. Com n de 39 a 226 mil reps, o KS deteta desvios pequenos. A fiabilidade em `tipico`
  (nominal → observada) é 0,50 → 0,484, 0,80 → 0,796 e 0,95 → 0,963: o centro é um pouco estreito e as caudas um
  pouco largas.

**Decisão H1: aceite.** O v1.0.1 cumpre (a)+(b), (c), (d) e (g) contra cada uma das 3 baselines. A fase continua
para H2 (T37); 8001–8015 continuam por gastar até à confirmação.

#### 4.5.5 Emenda 2026-11-10: decisões sobre os ensaios H2–H4 (nota pré-dados)

Escrita depois dos ensaios em 7001–7005 (`v2-H2-ensaio`, `v2-H3a-ensaio`, `v2-H4-ensaio`) e antes de qualquer corrida de
H2–H4 em 7101–7115; nenhum dado de desenvolvimento de H2–H4 foi visto.

- **H3b (bambi) não corre: não é executável com os recursos disponíveis.** Orçamento 0 €, CPU local, pytensor sem
  g++ (modo Python): ~40 s por ajuste, ~11 430 ajustes em desenvolvimento (avaliação + teste de fuga, os mesmos do
  H3a), ≈ 127 h; e na janela de treino grande a amostragem dá 928 de 1000 sorteios divergentes, por isso a posterior
  não seria fiável. Não gasta orçamento de experiências. Na regra de paragem H3 = H3a e o H3b conta como **sem
  ganho**. O avaliador recusa `--experiment H3b` em desenvolvimento antes de registar a corrida.
- **(f) mantém a leitura literal** (§4.5.3/§4.5.4): uma rep servida pelo fallback não tem intervalo no produto e conta
  como não coberta. A cobertura só das reps do próprio modelo (elo 0) é relatada ao lado e não decide. A leitura
  **mantém-se, não muda**, apesar de o ensaio em ajuste ter mostrado que penaliza o H2 (cobertura 0,62 com fallback,
  0,79 só nas reps do LightGBM, que só prevê depois de 1000 linhas de treino + 200 de calibração).
- **H4, limitação conhecida do critério pré-registado:** a ablação de E6 só muda a calibração (o intervalo, não a
  média), por isso o ΔMAPE é 0 por construção e, com o critério só de MAPE, o E6 sai do candidato. O critério não
  muda; o efeito do E6 na calibração só pode aparecer na confirmação de um candidato H4 (não-inferioridade com (e)/(f)).
- **Incidente dos ensaios em paralelo:** três ensaios em ajuste escreveram ao mesmo tempo no `runs.jsonl` e perdeu-se
  uma linha de pré-corrida (ensaio H4, ~02:17:09Z), assinalada depois numa linha `note` (02:42:23Z). A partir daqui,
  as corridas em desenvolvimento são **só sequenciais**.

#### 4.5.6 Emenda 2026-11-10: pacote de desenvolvimento abortado (nota pré-dados)

Decisão do coordenador antes de qualquer corrida em desenvolvimento do H2–H4 (sem métricas v2 de desenvolvimento):

- Um pacote de desenvolvimento **abortado** (OOM, crash) conta como **sem ganho**. Fica registado no `runs.jsonl`
  e a sequência continua. Gasta orçamento, como qualquer pacote corrido.
- Abortado = a experiência tem linhas em `v2dev` (o pré-registo, ou também a linha `aborted`) mas nenhuma linha `ok`.
  Basta o pré-registo, porque o SO pode matar o processo por OOM antes de escrever a linha `aborted`.
- A verificação de ordem aceita o pacote anterior abortado como corrido sem ganho. A regra de paragem conta-o como
  sem ganho. A regra de uma corrida por experiência (§4.3) continua a recusar repetir o pacote abortado.
- Posição: a §4.5.5 está depois da §5 (Registo v2) por ter sido acrescentada ao fim do ficheiro. Não foi movida para
  junto da §4.5.4 porque movê-la seria editar texto já escrito.

### H2 — LightGBM quantis + CQR vs v1.0.1 (desenvolvimento 7101–7115, 2026-11-11, corrida única)

Mesma exportação `export-ml-dev` do H1 (commit `29d7da6`, `dirty: false`, 120 registos de fuga do v1, 0 violações;
`dataSha256` igual ao das linhas do H1). A avaliação é
`python -m aquastats_ml.benchmark --seeds dev --experiment H2 --save v2-h2`, no commit `664b2b7` (pré-corrida
`dirty: false`), com pré-corrida às 2026-11-11T13:06:50.184Z e linha `ok` às 2026-11-11T14:31:50.912Z em
`runs.jsonl`. A linha `ok` marca `dirty: true` porque a própria corrida já tinha escrito o `runs.jsonl` e os
resultados. Resultados completos em `docs/ml/results/v2-h2.{md,json}`. Horizonte dia; ΔX = X(LightGBM + CQR com a
cadeia de fallback) − X(v1.0.1), em pp; IC 95 % BCa por cluster atleta-na-semente, B = 2000, `default_rng(0)`.

| célula | n | vazias removidas | MAPE H2 | MAPE v1 | ΔMAPE [IC 95 %] | ΔCRPS [IC 95 %] |
|---|---|---|---|---|---|---|
| arranque | 38 893 | 1 475 | 8,007 | 2,894 | +5,11 [+4,74; +5,58] | +5,50 [+5,13; +5,95] |
| esparso | 66 148 | 483 | 7,361 | 2,896 | +4,47 [+4,14; +4,84] | +4,37 [+4,06; +4,71] |
| tipico | 189 254 | 577 | 5,949 | 2,649 | +3,30 [+3,11; +3,51] | +2,92 [+2,75; +3,11] |
| denso | 226 309 | 394 | 5,243 | 2,564 | +2,68 [+2,52; +2,84] | +2,37 [+2,24; +2,50] |

Média de ΔMAPE nas 4 células: +3,89 pp.

| critério | resultado |
|---|---|
| NI: limite sup. de ΔMAPE < +0,05 em ≥ 3/4 | 0/4 — falha |
| (d) limite sup. de ΔCRPS < +0,05 em ≥ 3/4 | 0/4 — falha |
| (e) PIT | não se aplica (modelo só de quantis); julgado por (f) |
| (f) cobertura 80 % em [0,77; 0,83], grupos n ≥ 200, rep e dia | 0/12 grupos dentro, em rep e em dia — falha |
| (g) fuga | v1 0; candidato 0 (rep e dia, todas as células × sementes) — cumpre |
| (a)+(b) nas mesmas células | 0/4 — falha |
| (c) DM-HLN estat. / p / p Holm | +5,10 / 9,1e-6 / 9,1e-6 (H2 é uma só comparação, §4.5.2: p Holm = p cru) — falha (estatística > 0: o v1 é melhor) |

- **(f) Cobertura, leitura literal (§4.5.5):** global 0,617 em rep e em dia. Os 12 grupos sexo × escalão vão de
  0,602 (M seniores, n = 174 248) a 0,656 (M infantis B, n = 3 043), todos abaixo de 0,77. Só nas reps servidas
  pelo próprio LightGBM (elo 0), a cobertura é 0,799. Este valor é relatado e não decide.
- **Fallback:** 22,9 % das reps avaliadas são servidas pela cadeia de fallback (elos 1–3), sem intervalo. O valor
  sai de 1 − 0,617/0,799, porque essas reps contam como não cobertas. As reps de fallback vazio (o 1.º dia de cada
  equipa) são as mesmas do H1 e foram removidas.

**Decisão H2: rejeitada.** O H2 falha a não-inferioridade, (d) e (f), e não tem ganho. Na regra de paragem conta
como pacote sem ganho.

### H3 — efeitos mistos: H3a MixedLM vs v1.0.1; H3b bambi não executável (desenvolvimento 7101–7115, 2026-11-11, corrida única)

Antes da corrida, o `runs.jsonl` tinha a linha `ok` do H2 (2026-11-11T14:31:50.912Z, decisão `rejeitada`), e não
uma linha `aborted`. Mesma exportação `export-ml-dev` do H1 e do H2. A avaliação é
`python -m aquastats_ml.benchmark --seeds dev --experiment H3a --save v2-h3a`, no commit `2a0f4d7` (pré-corrida
`dirty: false`), com pré-corrida às 2026-11-11T14:32:57.982Z e linha `ok` às 2026-11-11T15:07:43.779Z em
`runs.jsonl`. A linha `ok` marca `dirty: true` pela mesma razão que o H2. Resultados completos em
`docs/ml/results/v2-h3a.{md,json}`. O H3b (bambi) não corre (§4.5.5). Mesmas convenções do H2:
ΔX = X(MixedLM com a cadeia de fallback) − X(v1.0.1).

| célula | n | vazias removidas | MAPE H3a | MAPE v1 | ΔMAPE [IC 95 %] | ΔCRPS [IC 95 %] | PIT KS p (n) |
|---|---|---|---|---|---|---|---|
| arranque | 38 893 | 1 475 | 6,474 | 2,894 | +3,58 [+3,31; +3,91] | +3,86 [+3,61; +4,17] | 0,0 (31 287) |
| esparso | 66 148 | 483 | 7,021 | 2,896 | +4,13 [+3,85; +4,48] | +4,04 [+3,80; +4,34] | 0,0 (59 236) |
| tipico | 189 254 | 577 | 5,917 | 2,649 | +3,27 [+3,10; +3,43] | +3,08 [+2,95; +3,20] | 0,0 (182 513) |
| denso | 226 309 | 394 | 5,533 | 2,564 | +2,97 [+2,80; +3,16] | +2,99 [+2,85; +3,13] | 0,0 (218 653) |

Média de ΔMAPE nas 4 células: +3,49 pp. Os p do KS são 0,0 em vírgula flutuante, ou seja, menores do que o menor
número representável. Ajustes do MixedLM: 11 400, 0 falhados, 0 avisos de convergência.

| critério | resultado |
|---|---|
| NI: limite sup. de ΔMAPE < +0,05 em ≥ 3/4 | 0/4 — falha |
| (d) limite sup. de ΔCRPS < +0,05 em ≥ 3/4 | 0/4 — falha |
| (e) PIT KS p > 0,01 (log-normal) nas 4 | 0/4 — falha |
| (f) cobertura 80 % em [0,77; 0,83], grupos n ≥ 200, rep e dia | 0/12 grupos dentro, em rep e em dia — falha |
| (g) fuga | v1 0; candidato 0 — cumpre |
| (a)+(b) nas mesmas células | 0/4 — falha |
| (c) DM-HLN estat. / p / p Holm | +7,86 / 1,4e-9 / 2,9e-9 (H3b sem resultado: 2p) — falha (estatística > 0: o v1 é melhor) |

- **(f) Cobertura, leitura literal:** global 0,911 em rep e em dia. Os grupos vão de 0,899 (M juvenis A,
  n = 36 608) a 0,932 (M juniores, n = 32 395), todos acima de 0,83, ou seja, intervalos largos de mais. Só nas reps
  do próprio MixedLM (elo 0), a cobertura é 0,965. Este valor é relatado e não decide.
- **Fallback:** 5,6 % das reps avaliadas são servidas pela cadeia de fallback (1 − 0,911/0,965). As reps de
  fallback vazio são as mesmas do H1 e do H2.

**Decisão H3: sem ganho.** O H3a é rejeitado: falha a não-inferioridade, (d), (e) e (f). O H3b não é executável e
conta como sem ganho (§4.5.5).

### Regra de paragem depois do H3 (2026-11-11)

O código (`h234.stop_reason` sobre `history_from_runs` de `v2dev`) dá
`[H1 aceite, H2 rejeitada, H3a rejeitada, H3b não executável]` → «2 pacotes seguidos sem ganho».
`check_order_and_stop("H4", …)` recusa o H4.

**2 pacotes seguidos sem ganho → parar; H4 não corre.** Não há candidato v2 (`choose_candidate`: nenhum ganho em
H2/H3 e nenhum H4). As sementes 8001–8015 não são usadas. O v1.0.1 continua a ser o modelo em produção.

### Confirmação v2: sem candidato, só H1 (2026-11-11, nota antes da exportação)

Não há candidato v2 para congelar (paragem acima). Pelo pré-registo (§4.4: «Sem candidato → confirma-se só H1»), a
confirmação em 8001–8015 avalia só a afirmação H1: v1.0.1 vs "devia fazer", média móvel k = 5 e ridge. O avaliador é
`ml/src/aquastats_ml/h1.py` com os mesmos critérios e parâmetros do H1 em dev (refatorado em 3360145/1d2e709, hash diferente; pela leitura do diff o caminho H1 não muda), com os critérios de §4.5 e §4.5.3, ridge α = 100 (afinado só em
7001–7005), B = 2000 e `default_rng(0)`; nenhum código que mexa nos números muda. O harness fica congelado no commit
desta nota.

Corrige-se a penúltima frase da secção acima («As sementes 8001–8015 não são usadas»): pelo §4.4 só ficariam por
gastar se H1 tivesse falhado; H1 foi aceite, por isso são usadas **uma vez**, nesta confirmação. É uma exportação TS
(`export-synthetic.ts --ml --seeds confirm --confirm-once`) e uma avaliação
(`python -m aquastats_ml.benchmark --seeds confirm --experiment H1 --save confirmacao-v2`). O resultado relata-se
passe ou falhe. Uma corrida abortada conta como gasta e não se repete.

### Confirmação v2: só H1 (confirmação 8001–8015, 2026-11-11, uma única vez)

Exportação `export-ml-confirm` (commit `8d0a033`, `dirty: false`, 120 registos de fuga do v1, 0 violações), para
`.local/ml-confirm/`. A avaliação é
`python -m aquastats_ml.benchmark --seeds confirm --experiment H1 --save confirmacao-v2`, com pré-corrida às
2026-11-11T15:17:30.350Z e linha `ok` às 2026-11-11T15:35:49.395Z em `runs.jsonl`. O registo marca `dirty: true`
porque a linha da exportação ainda não estava no commit, como no H1 de desenvolvimento. Resultados completos em
`docs/ml/results/confirmacao-v2.{md,json}`. Horizonte dia; ridge α = 100; avaliador `h1.py` refatorado depois do H1 em dev (hash diferente), sem efeito no caminho H1 pela leitura do diff; não demonstrado por reexecução (sementes gastas).
ΔX = X(v1.0.1) − X(baseline), em pp; IC 95 % BCa por cluster atleta-na-semente, B = 2000, `default_rng(0)`.

| célula | n | vazias removidas | ΔMAPE vs devia fazer | ΔMAPE vs média móvel 5 | ΔMAPE vs ridge | PIT KS p do v1 |
|---|---|---|---|---|---|---|
| arranque | 39 174 | 1 475 | −5,029 [−5,580; −4,551] | −5,829 [−6,388; −5,328] | −13,804 [−15,036; −12,601] | 5,33e-13 |
| esparso | 67 675 | 445 | −4,642 [−5,025; −4,307] | −5,574 [−5,995; −5,193] | −12,145 [−13,193; −11,146] | 2,01e-47 |
| tipico | 187 926 | 534 | −3,014 [−3,200; −2,814] | −4,191 [−4,386; −3,969] | −11,419 [−12,231; −10,673] | 8,77e-52 |
| denso | 229 982 | 417 | −2,659 [−2,855; −2,471] | −3,805 [−4,029; −3,581] | −11,480 [−12,483; −10,596] | 1,54e-27 |

| critério | devia fazer | média móvel 5 | ridge |
|---|---|---|---|
| (a)+(b) nas mesmas células | 4/4 cumpre | 4/4 cumpre | 4/4 cumpre |
| (c) DM-HLN estat. / p / p Holm (40 semanas) | −4,872 / 1,874e-05 / 1,874e-05 cumpre | −7,346 / 7,205e-09 / 1,441e-08 cumpre | −11,691 / 2,562e-14 / 7,687e-14 cumpre |
| (d) ΔCRPS limite sup. < +0,05 | 4/4 cumpre | 4/4 cumpre | 4/4 cumpre |
| (g) fuga | v1 0 (checkCausality TS, 120 registos); baselines 0 (rep e dia, todas as células × sementes) — cumpre | | |

**(e) e (f) do v1 são só relatados e não decidem (ronda 4 de §4.5.1).** (f) Cobertura 80 %: global 0,795 em rep e
0,796 em dia; nenhum grupo sexo × escalão com n ≥ 200 fora de [0,77; 0,83]. (e) O KS rejeita a uniformidade do PIT
em todas as células (p entre 8,77e-52 e 5,33e-13), como no desenvolvimento.

**Confirmação H1: passa.** O v1.0.1 cumpre (a)+(b), (c), (d) e (g) contra cada uma das 3 baselines em 8001–8015,
como em desenvolvimento. As sementes 8001–8015 ficam gastas (`SPENT_SEED_SETS.v2confirm`).

v2 não entra no produto; v1.0.1 continua em produção.

### Correções ao registo v2 (2026-11-11, revisão final; nada acima foi reescrito)

- **(a) `dataSha256` não é o hash da exportação.** Em `runs.jsonl` é o SHA-256 de `ml/src/aquastats_ml/data.py` (a
  chave vem do nome do módulo em `benchmark.py`); o hash dos CSV exportados não fica registado em lado nenhum. Onde
  o H2 diz "`dataSha256` igual ao das linhas do H1" como prova de "mesma exportação", a prova certa é outra: o hash
  do gerador (`generatorSha256`) não mudou e o n por célula é idêntico no H1, H2 e H3a.
- **(b) O caminho H1 foi demonstrado igual por reexecução.** Correr o `h1.py` atual (o da confirmação) nas sementes
  de ajuste 7001–7005 dá 0 diferenças face a `v2-h1-ensaio.json` (produzido com o `h1.py` do desenvolvimento), com
  tolerância absoluta 1e-12 em n, MAPE, ΔMAPE e IC, ΔCRPS e limite superior, e estatística e p do DM; as duas
  decisões são `aceite`. Substitui "não demonstrado por reexecução (sementes gastas)" na confirmação: as sementes
  de ajuste podem repetir-se.
- **(c) A regra "o H2 é uma só comparação" está em §4.5 (DM-HLN) e §4.5.4 (c)**, não em §4.5.2 (essa é a nota dos
  efeitos cruzados do H3), como se cita no H2 e em `results/v2-h2.md`.
- **(d) Edições no lugar depois da confirmação.** O commit `9394dcb` alterou no lugar as linhas 291 (dentro de §4.3),
  656 (a nota antes da exportação) e 673 (a confirmação), contra a regra deste documento de só emendar em
  subsecção. O texto novo é mais exato; o original fica no git (`git show 9394dcb -- docs/ml/experiments.md`).

- **ML v3 (2026-11-18):** pré-registo dos pacotes, mínimos de recuperação de parâmetros e do explorador em `docs/ml/pre-registo-v3.md` (escrito antes de qualquer corrida do modelo).

## 6. Modelo comum com várias equipas (auditoria de pré-lançamento)

### 6.1 Perguntas e critérios (2026-12-31, escritos antes de qualquer corrida)

**Porquê agora.** O dono confirmou em 2026-12-31 que o modelo é um só, comum a todas as equipas, e que podem entrar
outras equipas durante o piloto. A versão comum nunca foi medida com vários clubes: o torneio v4 mediu um modelo por
clube, e a spec de 2026-12-07 (§1, "Risco aceite") deixou a primeira medição para o piloto, com um só clube.

**O que corre.** O código de produção, sem mudanças: `redeRows` (aparelho) faz as linhas e `rede_train.train_rede`
(servidor) treina e dá a correção fora da amostra de cada rep (origem móvel, blocos de 28 dias).

**Dados.** Gerador 7.0, 24 clubes, um por célula (4 filosofias × 3 tamanhos × 2 densidades), sementes
**20101–20124**: do conjunto tune7 (repetível), nunca usadas. Em cada clube os efeitos do sono, do ginásio, da fadiga
e das pausas têm formas próprias, e há quatro tipos de atleta: `dono`, `oposto` (reage ao contrário), `nulo` (quase não
reage) e `misto`.

**Medida.** MAPE do horizonte dia, contra o tempo nadado. ΔMAPE em pontos percentuais (pp), sempre nas mesmas reps;
uma rep sem correção conta com a base, como na app. Cada clube conta uma vez.

| | Pergunta | Passa se |
|---|---|---|
| P1 | **Equipas e treinos diferentes.** Com os 24 clubes a treinar juntos, a correção ajuda cada um? (contra a base) | média < 0; média < 0 em cada filosofia; nenhum clube pior do que a base em mais de 0,10 pp |
| P2 | **Atletas que reagem de formas diferentes.** E em cada tipo de atleta? (cada atleta conta uma vez, com pelo menos 100 reps) | média ≤ 0 em cada um dos quatro tipos |
| P3 | **Equipa nova.** Um clube que chega hoje, com um modelo treinado só pelos outros 23 | média ≤ 0; nenhum clube pior do que a base em mais de 0,10 pp |
| P4 | **Entra uma segunda equipa.** Pares de filosofias diferentes: A = 20101–20112, B = A + 12; cada clube sozinho contra os dois juntos, nos dois sentidos (24 medições) | nenhum clube piora mais de 0,10 pp |
| P5 | **Dados maus de uma equipa.** Um clube envia 300, 1000, 3000 ou 10 000 linhas falsas, com o alvo log em +1, +0,3, ±0,3 à sorte ou +0,1 | os outros clubes pioram no máximo 0,10 pp (critério M5 da auditoria) |

**Se alguma falhar:** junta-se ao treino a proteção mais simples que a resolva, e repete-se nas mesmas sementes
(desenvolvimento). A versão final corre **uma única vez** em 24 clubes novos, sementes **20125–20148**, com os mesmos
critérios.

**O que isto não faz.** Não muda nenhum limiar, data ou critério do piloto. São dados simulados: o veredicto real é o
piloto.

### 6.2 Desenvolvimento nas sementes 20101–20124 (2026-12-31)

**O treino como estava.** Todas as reps (1 303 829); P3 não correu nesta versão.

| | Resultado | Passa |
|---|---|---|
| P1 | média −0,305 pp (erro de 3,18 % para 2,88 %); polarizada −0,291, limiar −0,416, piramidal −0,284, alta −0,231; pior clube +0,030 | sim |
| P2 | `dono` −0,355, `oposto` −0,329, `nulo` −0,351, `misto` −0,270 | sim |
| P4 | média −0,020; pior +0,123 (20122 com 20110), única das 24 acima de 0,10 | **não**, por 0,023 |
| P5 | +1: +0,131 com 1000 linhas, +0,812 com 3000, +2,236 com 10 000; +0,3 com 10 000: +0,315; os outros abaixo de 0,04 | **não** |

Para comparar: com um modelo por clube, a média é −0,252 e dois clubes ficam piores do que a base (+0,106 e +0,154).

**Versões comparadas**, numa amostra de até 20 000 reps por clube (415 466 no total; o portátil não tem memória para
tudo em paralelo). P5 é o pior dos quatro alvos com 3000 e 10 000 linhas, e +1 com 300 e 1000.

| Versão | P1 média / pior | P4 pior | P5 pior |
|---|---|---|---|
| Como estava | −0,303 / +0,036 | +0,039 | +2,413 |
| Alvo limitado a ±0,15 | −0,305 / +0,028 | +0,041 | +0,059 |
| … e mais árvores com mais clubes | −0,323 / +0,014 | +0,054 | +0,036 |
| ±0,15, idade em anos inteiros, sem sono nem recuperação com 2+ clubes | −0,304 / +0,010 | +0,039 | +0,117 |
| … e sem ginásio | −0,304 / −0,001 | +0,047 | +0,087 |
| **±0,10, idade inteira, sem bem-estar com 2+ clubes (escolhida)** | **−0,305 / −0,007** | **+0,049** | **+0,029** |

- **Bem-estar fora com dois ou mais clubes** (sono, recuperação e ginásio): custa 0,001 pp. O consentimento para guardar
  esses dados só fala da própria equipa.
- **Folhas com pelo menos 3 atletas**, nenhum com mais de 90 % das reps, no modelo que vai para os aparelhos: com os 24
  juntos saem 0,04 % das folhas e a média fica em −0,304; com um clube sozinho saem 3,8 % e a média passa de −0,260 a
  −0,259 (pior diferença +0,013, num clube de 10 atletas).
- **Mais árvores:** 0,018 pp a menos, mas o modelo a descarregar mais do que duplica. Não entrou.
- **P3 com a versão escolhida** (amostra): média −0,265; 22 dos 24 clubes melhoram com um modelo que nunca os viu; pior
  +0,042.

**Versão final:** `rede_train.py` com `MAX_RESIDUAL = 0.10`, `MIN_SWIMMERS = 3`, `MAX_SHARE = 0.9`, idade em anos
inteiros e `WELLNESS` fora do treino com mais do que um clube. Os hiperparâmetros não mudam.

### 6.3 Confirmação, sementes 20125–20148 (2026-12-31, uma única vez)

Código do commit `e0cc7af`, todas as reps dos 24 clubes; em P3, cada treino usa no máximo 250 000 reps sorteadas, para caber
no tempo. **Passa em tudo.**

| | Resultado | Passa |
|---|---|---|
| P1 | média −0,269; polarizada −0,228, limiar −0,361, piramidal −0,217, alta −0,270; os 24 clubes melhoram (o que menos melhora, −0,052) | sim |
| P2 | `dono` −0,297, `oposto` −0,252, `nulo` −0,309, `misto` −0,309 | sim |
| P3 | média −0,229; 23 dos 24 melhoram; pior +0,029 | sim |
| P4 | média −0,013; pior +0,043 | sim |
| P5 | pior +0,068 (10 000 linhas falsas com +1) | sim |

Com um modelo por clube, nas mesmas sementes: média −0,246 e dois clubes piores do que a base.

### 6.4 Mudança depois da confirmação: bem-estar só com autorização (2026-12-31, antes de correr)

O dono decidiu que o modelo aprende com todas as equipas também o sono, o ginásio e a recuperação. Em vez de saírem com
dois ou mais clubes, entram só dos atletas que o autorizaram à parte (migração 026); quem se opõe não entra com nada. O
resto da versão final fica igual.

A confirmação de §6.3 mediu a versão sem bem-estar, por isso a versão nova tem a sua: **uma única vez**, em 24 clubes nunca
usados, sementes **20149–20172**, com os critérios de §6.1 e 60 % dos atletas, sorteados, a autorizar. Se falhar, volta-se à
versão de §6.3. Enquanto não houver 200 reps cronometradas em produção não há modelo treinado, por isso o resultado chega
antes de contar para alguém.

### 6.5 Confirmação da versão com autorização, sementes 20149–20172 (2026-12-31, uma única vez)

Código do commit `e534485` (o que ficou em produção), todas as reps dos 24 clubes (1 123 285; em P3, no máximo
250 000 por treino, como em §6.3), 60 % dos atletas a autorizar. **Não passa em tudo:** P4 falha por 0,004 pp numa das 24
medições.

| | Resultado | Passa |
|---|---|---|
| P1 | média −0,264; polarizada −0,338, limiar −0,191, piramidal −0,350, alta −0,176; os 24 clubes melhoram (o que menos melhora, −0,047) | sim |
| P2 | `dono` −0,259, `oposto` −0,240, `nulo` −0,269, `misto` −0,255 | sim |
| P3 | média −0,227; os 24 clubes melhoram com um modelo que nunca os viu (o que menos melhora, −0,024) | sim |
| P4 | média −0,008; pior **+0,104** (20165 com 20153), a única das 24 acima de 0,10; a seguinte, +0,041 | **não**, por 0,004 |
| P5 | pior +0,013 | sim |

Com um modelo por clube, nas mesmas sementes: média −0,237 e um clube pior do que a base (+0,054).

**Diagnóstico (feito depois, não muda o veredicto).**

- O clube 20165 fica com 2,871 % de erro com a segunda equipa, contra 2,767 % sozinho e 3,031 % sem modelo: continua a
  ganhar com o modelo, mas menos.
- O bem-estar pesa pouco. Nos mesmos 12 pares, com a regra de §6.3 (sem bem-estar com dois clubes): a mesma média, −0,008,
  e o pior é o mesmo clube, com +0,094. Com outros dois sorteios de quem autoriza, esse clube dá +0,101 e +0,105; com todos
  a autorizar, +0,112.

**Consequência.** A regra escrita em §6.4 antes de correr manda voltar à versão de §6.3: com dois ou mais clubes no treino,
o bem-estar fica de fora. Com um só clube as duas versões são iguais. Em produção não há modelo treinado nem segunda equipa,
por isso nenhuma previsão foi afetada. O código volta a essa regra antes de D0 (`rede_train.inputs`). A
autorização continua a pedir-se e serve enquanto houver um só clube.
