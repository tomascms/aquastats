# Modelo de previsão de treino — estado atual (baseline)

Documento do ponto de partida, antes de qualquer melhoria. Resultados do backtest em
[`results/baseline.md`](results/baseline.md).

## O que existe

| Ficheiro | Função | Onde aparece |
|---|---|---|
| `apps/web/src/lib/training-context.ts` | `annotateTrainingReps`: transforma treinos + tempos numa linha por repetição, com contexto (piscina, distância, estilo, intensidade, material, saída, posição na série, carga antes, carga semanal, sono, ginásio). `isPlausibleRep` descarta tempos fisicamente impossíveis (< 0,4 s/m ou > 3 s/m). | Análise › Treino |
| `apps/web/src/lib/training-prediction.ts` | `predictTrainingTargets` (tempo estimado por rep), `learnedPatterns` (efeitos aprendidos), `formTimeline` (índice de forma semanal), `formBefore` (forma nas 4 semanas antes de uma prova). | Painel de treino, Análise de série, Provas × preparação |
| `apps/web/src/lib/race-analysis.ts` | Métricas de prova a partir das marcas (velocidade, SR, DPS, índice de braçada, subaquáticos, quebra). Sem previsão. | Análise de prova |
| `apps/web/src/lib/race-factors.ts` | Correlação de Pearson entre fatores de preparação e métricas de prova (só reporta \|r\| ≥ 0,5 com n ≥ 4). | Provas × preparação |
| `apps/web/src/lib/season.ts` | Volume por banda de intensidade, carga semanal (volume × esforço), ACWR semanal (semana ÷ média das 4 anteriores), taper em degraus. | Época |

## Como `predictTrainingTargets` estima uma repetição

1. **Grupo** = piscina | distância | estilo | intensidade | material. Nunca compara entre grupos
   (um 50 em piscina de 25 m nunca informa um 50 em piscina de 50 m).
2. **Nível** = mediana ponderada (meia-vida 28 dias) das reps **de datas anteriores** do mesmo
   grupo. Exige ≥ 2 reps anteriores; sem isso, não há estimativa.
3. **Contexto** = regressão ridge (λ = 4, intercepto não penalizado, pesos com meia-vida de 180
   dias) do desvio relativo `tempo / nível − 1` sobre 20 variáveis: dia da semana (7), manhã,
   2.º treino do dia, posição na série, saída face à habitual, partida do bloco, km antes no treino,
   km na semana, dias seguidos, regresso de paragem, horas de sono abaixo de 8, ginásio
   (força/explosivo/mobilidade). Só entra quando há ≥ 8 amostras; o ajuste é limitado a ±8 %.
4. **Banda** = ± 1 desvio-padrão residual da regressão (ou dispersão do grupo quando não há
   regressão), com mínimo de 0,5 %. Corresponde a ≈ 68 % se os erros forem normais.
5. **Confiança** = "alta" com ≥ 8 reps no grupo e ≥ 30 amostras de regressão; "média" com ≥ 4 reps
   no grupo; senão "baixa".
6. **Sem fuga temporal**: o nível e a regressão só usam datas estritamente anteriores
   (verificado no harness ao perturbar o futuro: 0 previsões alteradas).

## Pontos fracos identificados (a confirmar/medir no backtest)

- **Arranque a frio**: um grupo novo precisa de 2 reps anteriores; nada é partilhado entre grupos,
  piscinas, atletas ou equipa. Em dados esparsos, ~50 % das reps ficam sem estimativa.
- **Regressão não robusta**: mínimos quadrados sobre desvios relativos; um erro de registo
  ("+1 minuto" num 50) vale um desvio de +200 % e arrasta coeficientes e o desvio residual.
- **20 variáveis com λ = 4** (quase sem regularização face a centenas de amostras), efeitos iguais
  para todas as intensidades.
- **Banda não calibrada**: largura vem do resíduo dentro da amostra, não do erro fora da amostra.
- **Confiança heurística**: não verificada contra o erro real.
- **Forma = mediana**: não separa tendência real de ruído nem quantifica a incerteza do estado.
- `season.ts`: ACWR semanal (média simples), sem modelo fitness-fadiga; taper só por volume.

## Gerador 4.0 — avaliação de desenvolvimento (2026-10-12)

**Estatuto: desenvolvimento, não confirmação.** As sementes 6201–6215 foram usadas **duas vezes**: o gerador mudou
entre as duas execuções (5.º congelamento) e a primeira já tinha sido vista. O pré-registo previa uma única execução
([`protocolo.md`](protocolo.md), adenda gerador 4.0), por isso os números abaixo não são confirmatórios. As sementes
6201–6215 (tal como 4001–4015 e 2001–2015) estão gastas. Horizonte dia, v1.0.1 contra "último valor". Resultado
completo: [`results/confirmacao-gerador4.md`](results/confirmacao-gerador4.md).

A tabela vem da segunda execução, a que está em `results/confirmacao-gerador4.json`
(`node scripts/ml-card-table.mjs`, a partir de `apps/web`). Uma versão
anterior deste documento mostrava a primeira execução (por exemplo arranque 1,52 % → 1,34 %), que foi sobrescrita e já
não existe nos ficheiros.

| Célula | Reps comuns | MAPE último valor | MAPE v1.0.1 | ΔMAPE pp [IC 95 %] | Cobertura 80 % (todas as reps do v1.0.1) |
|---|---|---|---|---|---|
| arranque | 6389 | 1,51 % | 1,32 % | -0,188 [-0,212; -0,166] | 79,2 % |
| esparso | 10132 | 1,43 % | 1,21 % | -0,218 [-0,237; -0,200] | 79,6 % |
| tipico | 40312 | 1,52 % | 1,30 % | -0,216 [-0,230; -0,205] | 79,6 % |
| denso | 67386 | 1,53 % | 1,31 % | -0,215 [-0,231; -0,200] | 79,4 % |

- MAPE e Δ sobre as reps em que as duas previsões existem. A cobertura é sobre todas as reps previstas pelo v1.0.1
  (mais que as comuns).
- M1 ✓ (IC < 0 nas 4), M2 ✓ (cobertura 79,2–79,6 %), M3 ✓ (fuga 0). Todos os subgrupos (sexo, escalão, estilo) e
  atípicos melhoram; nenhum atleta piora com IC > 0.
- O "NÃO MANTER" do ficheiro vem das regras R3/R4 do protocolo de experiências (CRPS e calibração contra o campeão),
  que não se aplicam a um campeão sem intervalo ("último valor"). Os critérios desta adenda são M1–M3.
- **Não comparar com o gerador 3.0** (1,56–2,98 %): o MAPE mais baixo vem de dados completos sem erros de digitação
  e com muitas reps fáceis (aquecimento, A1) agora cronometradas, não de uma melhoria do modelo.
- Limite: tudo continua a ser sintético; em dados reais o v1.0.1 não foi avaliado (0 tempos reais).
  O gerador partilha formas funcionais com o modelo (ver [`experiments.md`](experiments.md) §2.6): os ganhos são um
  limite superior.

### Onde o modelo não ajuda

Medição descritiva, **sementes de ajuste 1–5**, uma execução, gerador 4.0, sem teste emparelhado
([`../auditoria/evidencia/ml-baselines-tune.txt`](../auditoria/evidencia/ml-baselines-tune.txt)). Serve para dizer onde
o modelo não ganha, não para o provar.

- **Com 32 ou mais reps de histórico o v1.0.1 empata com o modelo atual no horizonte dia** (MAPE típico 1,28 % contra
  1,25 %; denso 1,30 % contra 1,30 %).
- **Horizonte mês: cobertura nominal 80 %, medida 70–72 %** em esparso, típico e denso (79 % no arranque).
- No horizonte mês o MAPE do v1.0.1 (2,6–8,1 %) está medido em 100 % das reps; o das baselines (1,8–2,1 %), só nas
  14–81 % em que prevêem. São conjuntos diferentes e não se comparam: as comparações (tabela acima, `results/`) usam
  só as reps comuns. Na mesma lógica, no arranque o v1.0.1 sobre todas as reps tem MAPE 1,98 % (`results[0].predictors["v1.0 + qualidade + conformal"].day.overall.mapePct.mean`, 8637 reps, `results/confirmacao-gerador4.json`) contra 1,51 % do
  "último valor" nas suas.
- Tudo sintético: sem tempos reais, não há evidência de que o empate ou a cobertura se mantenham.

## Avaliação de desenvolvimento após o 5.º congelamento do gerador (4.0, sementes 6201–6215, usadas 2×)

Resultado tal como saiu (`docs/ml/results/confirmacao-gerador4.md`): v1.0.1 bate "último valor" em todas as
células decisivas. MAPE dia 1,21–1,32 % vs 1,43–1,53 %; ΔMAPE agregado −0,209 pp, limite unilateral
(Bonferroni) −0,195 pp < 0. M1 passa (como avaliação de desenvolvimento, não confirmatória: sementes usadas 2×). Horizonte mês continua melhor que o campeão em todos os cenários
(ΔMAPE −0,10 a −0,63 pp).
