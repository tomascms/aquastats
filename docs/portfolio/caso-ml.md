# Caso de estudo: prever o tempo de cada repetição de treino

Resumo honesto. O modelo em produção é o **v1.0.1**, um modelo de estado hierárquico escrito em TypeScript que corre
no browser. Está em **modo sombra**: grava as previsões num ledger e o treinador continua a ver o modelo anterior. Uma
segunda geração (v2) testou dois modelos de bibliotecas conhecidas, LightGBM com quantis e CQR e um modelo de efeitos
mistos. **Nenhum bateu o v1**, e a fase parou pela regra fixada antes de correr. O que ficou provado: o v1.0.1 bate
três baselines simples, em desenvolvimento e numa confirmação de uso único. Tudo foi medido **só em dados
sintéticos**, porque a produção ainda não tem tempos reais.

Os números abaixo vêm todos de [`docs/ml/results/`](../ml/results/README.md) e de
[`docs/ml/experiments.md`](../ml/experiments.md), e cada um tem a ligação para a sua fonte.

## 1. Problema

Um treinador cronometra dezenas de repetições por treino. Para cada repetição ainda por nadar, o site mostra
**quanto deve demorar**, um **intervalo a 80 %** e os 2 ou 3 fatores que mais pesam. Os dados são escritos à mão: têm
falhas, erros de digitação, atletas novos sem histórico e paragens longas. Uma previsão sem intervalo, ou que falha
num atleta novo, não serve ao treinador. Por isso o modelo é avaliado em **todas** as repetições. Quando o modelo não
tem previsão própria, quem responde é a cadeia de fallback. Descrição completa:
[`docs/ml/README.md`](../ml/README.md).

## 2. Dados

Não há tempos reais: a base de produção tinha 0 tempos na última consulta
([`experiments.md` §3, critério C6](../ml/experiments.md)). Por isso toda a validação usa um **gerador sintético
fisiológico**, documentado num datasheet ao estilo de Gebru et al.:
[`docs/ml/datasheet-gerador.md`](../ml/datasheet-gerador.md). A v2 usa o gerador 5.0, congelado e identificado pelo
SHA-256 no pré-registo ([`experiments.md` §4.1](../ml/experiments.md)).

- Quatro células de decisão: `arranque`, `esparso`, `tipico` e `denso`.
- As sementes estão separadas por papel: **ajuste 7001–7005**, **desenvolvimento 7101–7115** e **confirmação
  8001–8015, de uso único** ([§4.3](../ml/experiments.md)). As sementes gastas em fases anteriores são recusadas
  por código.
- O harness em Python lê CSV exportados do gerador TypeScript. Os rótulos de verdade nunca entram como features
  ([`exportacao-tabelas.md`](../ml/exportacao-tabelas.md)).
- **Goodhart:** o gerador partilha formas funcionais com o modelo, como a lei de potência e W′. Por isso os ganhos
  do v1 são um limite superior ([`experiments.md` §2.6](../ml/experiments.md)).

## 3. Baselines

O v1.0.1 compara-se com três baselines, todas com a mesma cadeia de fallback
([§4.4](../ml/experiments.md)):

- **"devia fazer"** ([código](../../ml/src/aquastats_ml/baselines.py)), a heurística que o site já usava: tempos esperados a partir de treinos anteriores;
- **média móvel k = 5** do mesmo grupo (distância, estilo, piscina e intensidade);
- **ridge linear**, com α = 100 afinado só nas sementes de ajuste.

## 4. Modelo

O **v1.0.1** é um filtro de Kalman robusto por atleta. Junta priors fisiológicos (velocidade crítica e Riegel,
estilos, material, viragens, idade), uma estimativa da equipa por shrinkage e uma forma em várias escalas (sessão,
dia, nível e défice de regresso). Cada atleta tem ainda um perfil de fadiga dentro da série. Os intervalos vêm de
conformal adaptativo com caudas t. O modelo está congelado em `apps/web/src/lib/ml/v1.ts` e protegido por um teste
"golden". Ficha completa: [`docs/ml/README.md` §2](../ml/README.md).

Candidatos da v2, pré-registados ([§4.2](../ml/experiments.md)):

- **H2:** LightGBM com quantis 10/50/90 e CQR, só com features do passado;
- **H3a:** `statsmodels` MixedLM com efeitos de atleta e de prova. A variante bayesiana **H3b** (`bambi`) não era
  executável com os recursos disponíveis, cerca de 127 h de CPU com amostragem divergente
  ([emenda 4.5.5](../ml/experiments.md)).
- **H4:** ablações do v1. Não chegou a correr, porque a regra de paragem atuou antes.

## 5. Validação

Tudo foi fixado **antes** de correr ([§4.5](../ml/experiments.md)):

- IC 95 % BCa por bootstrap com clusters por atleta-na-semente (B = 2000);
- Diebold–Mariano (HLN) com Holm dentro de cada hipótese;
- ganho mínimo de 0,05 pp;
- critérios de cobertura e de PIT;
- fuga 0;
- uma única corrida por experiência em desenvolvimento;
- regra de paragem: 2 pacotes seguidos sem ganho.

Cada corrida fica registada antes de começar em [`docs/ml/runs.jsonl`](../ml/runs.jsonl), um ficheiro onde só se
acrescentam linhas e que guarda os SHA-256 do código e do gerador.

![Vantagem do v1.0.1 em MAPE, por hipótese e célula, com IC 95 %](img/delta-mape.svg)

*O gráfico vem de [`v2-h1.json`](../ml/results/v2-h1.json), [`v2-h2.json`](../ml/results/v2-h2.json) e
[`v2-h3a.json`](../ml/results/v2-h3a.json). Os valores positivos significam que o v1.0.1 é melhor.*

| Hipótese (dev 7101–7115) | Resultado | Fonte |
|---|---|---|
| H1: v1.0.1 bate as 3 baselines | **aceite**: IC < 0 nas 4 células contra cada baseline. DM-HLN p Holm entre 5,9e-6 e 6,2e-13. Fuga 0 | [`v2-h1.md`](../ml/results/v2-h1.md), [§5 H1](../ml/experiments.md) |
| H2: LightGBM + CQR não é pior que o v1 | **rejeitada**: ΔMAPE entre +2,68 e +5,11 pp, todos os IC acima de +0,05. Cobertura 0/12 grupos | [`v2-h2.md`](../ml/results/v2-h2.md), [§5 H2](../ml/experiments.md) |
| H3a: MixedLM não é pior que o v1 | **rejeitada**: ΔMAPE entre +2,97 e +4,13 pp. PIT e cobertura falham | [`v2-h3a.md`](../ml/results/v2-h3a.md), [§5 H3](../ml/experiments.md) |
| Regra de paragem | H2 e H3 sem ganho dão 2 pacotes seguidos sem ganho: o H4 não corre e **não há candidato v2** | [§5, regra de paragem](../ml/experiments.md) |

**Porque é que a v2 perdeu.** O MAPE do v1.0.1 no horizonte dia é de 2,56 a 2,90 %. O do LightGBM é de 5,24 a
8,01 % e o do MixedLM de 5,53 a 7,02 % ([`v2-h2.json`](../ml/results/v2-h2.json),
[`v2-h3a.json`](../ml/results/v2-h3a.json)). Só o primeiro fator abaixo está medido. Os outros dois são uma leitura
que nenhuma experiência testou:

- **Os candidatos precisam de dados para arrancar.** O LightGBM só prevê depois de 1000 linhas de treino mais
  200 de calibração ([emenda 4.5.5](../ml/experiments.md)). Até lá, quem responde é a cadeia de fallback. Medido: a
  cadeia de fallback serve 22,9 % das reps no LightGBM e 5,6 % no MixedLM ([§5 H2 e H3](../ml/experiments.md)).
  Não medido: quanto isso pesa no ΔMAPE (o MixedLM perde com só 5,6 % de fallback).
- **Leitura:** o v1 aprende online por atleta, com priors fisiológicos que, no gerador, têm a forma certa. Este é o
  limite de Goodhart da secção 2.
- **Leitura:** os candidatos só veem features tabulares de cada rep: carga a 7 dias, histórico do grupo, "devia
  fazer" e categorias (`ml/src/aquastats_ml/models/`). Não têm um estado do atleta que evolua dia a dia.

**Confirmação de uso único (8001–8015).** Sem candidato v2, o pré-registo manda confirmar só o H1
([§5, nota](../ml/experiments.md)). A confirmação **passa**: o v1.0.1 cumpre todos os critérios contra as 3
baselines, com ΔMAPE de −2,66 a −13,80 pp e fuga 0 ([`confirmacao-v2.md`](../ml/results/confirmacao-v2.md)).
O avaliador `h1.py` foi refatorado entre o desenvolvimento e a confirmação, e o hash dele mudou. O caminho do H1 não
muda: correr o `h1.py` atual nas sementes de ajuste 7001–7005 dá 0 diferenças face a `v2-h1-ensaio.json`
(tolerância 1e-12; [§5, correções de 2026-11-11](../ml/experiments.md)). As sementes 8001–8015 ficam gastas.

O v1.0 já tinha passado uma confirmação anterior contra o seu antecessor, no gerador 3.0 com as sementes 4001–4015:
ΔMAPE agregado de −0,161 pp [−0,213; −0,113] ([`experiments.md` §3](../ml/experiments.md),
[`confirmacao-v1.md`](../ml/results/confirmacao-v1.md)). Os MAPE de geradores diferentes não se comparam.

## 6. Incerteza

![Cobertura do intervalo a 80 % por modelo, com a faixa pré-registada](img/cobertura.svg)

*O gráfico vem dos mesmos três JSON. A leitura é literal: uma rep servida pelo fallback não tem intervalo no produto e
conta como não coberta ([emenda 4.5.5](../ml/experiments.md)).*

- **v1.0.1:** cobertura global de 0,795. Os 12 grupos sexo × escalão ficam todos em [0,77; 0,83]. O KS rejeita a
  uniformidade do PIT em todas as células, mas com 39 a 226 mil reps o teste deteta desvios pequenos. Em `tipico` a
  fiabilidade é 0,50 → 0,484, 0,80 → 0,796 e 0,95 → 0,963: o centro é um pouco estreito e as caudas um pouco largas
  ([§5 H1](../ml/experiments.md)). No v1 estes valores são só relatados e não decidem.
- **H2:** cobertura de 0,617, demasiado baixa por causa do fallback sem intervalo. Nas reps do próprio LightGBM é de
  0,799. Esse valor é relatado e não decide.
- **H3a:** cobertura de 0,911, com intervalos largos de mais. Nas reps do próprio MixedLM é de 0,965.

**Explicações.** O harness tem uma verificação da ordem dos fatores, `aquastats_ml.fidelity`. É uma **verificação de
autoconsistência do substituto**: um LightGBM ajustado aos `factors` exportados concorda com eles quase por construção.
**Não prova que as explicações do v1 sejam fiéis.** Uma prova real exigiria uma ablação por perturbação dos inputs,
que fica como trabalho futuro ([`harness.md`](../ml/harness.md)).

## 7. Produção

- **Modo sombra.** O modelo que o treinador vê, o campeão, é o `atual`. O v1.0.1 é o desafiante em sombra. Antes de
  cada treino, o site grava a previsão dos dois modelos em `prediction_ledger` (migração 010). Na base de dados, esta
  tabela só aceita novas linhas: um trigger recusa UPDATE e DELETE. A API recusa previsões que cheguem depois de o
  tempo existir. Os interruptores `ML_CHAMPION` e `ML_SHADOW` são lidos em tempo de execução, por isso a reversão não
  precisa de uma build ([`monitorizacao.md`](../ml/monitorizacao.md)).
- **Promoção** só com dados reais: pelo menos 200 reps emparelhadas em pelo menos 6 semanas, ΔMAPE com IC < 0, e CRPS
  e cobertura não piores ([`docs/ml/README.md` §5](../ml/README.md)).
- **Ledger de corridas.** Cada corrida do harness, também as falhadas, acrescenta linhas a
  [`runs.jsonl`](../ml/runs.jsonl): pré-registo, `ok` ou `aborted`, sementes e SHA-256. A guarda de uso único das
  sementes de confirmação lê este ficheiro.
- **ML no browser.** O modelo corre num Web Worker
  ([ADR 0003](../adr/0003-snapshot-e-modelo-fora-do-main-thread.md)). Não há servidor de inferência nem custo por
  previsão.

## 8. Limites

- **Só sintético.** O v1.0.1 nunca foi avaliado em tempos reais, e o gerador é uma hipótese sobre a realidade.
- **Goodhart.** O gerador e o v1 partilham formas funcionais. A vantagem do v1 sobre a v2 pode ser, em parte, uma
  vantagem de quem conhece o gerador.
- **O PIT do v1 não é uniforme pelo KS.** Isto não decide, mas é real.
- **A fidelidade das explicações não está provada** (ver a secção 6).
- **O H4 não correu.** Não se sabe se algum dos componentes E2, E3, E6 ou E12 do v1 é dispensável.
- **A monitorização com dados reais é manual** (`npm run ml:ledger-report`). Os alertas só contam se aparecerem em 2
  janelas seguidas ([`monitorizacao.md` §3](../ml/monitorizacao.md)).

## Reproduzir

Só nas sementes de ajuste, porque as de desenvolvimento e de confirmação são de uso único. Primeiro exporta-se o
gerador (Node). Depois corre um único comando de benchmark (Python/uv), que é um ensaio e não decide nada:

```bash
cd apps/web && npm ci && npx tsx scripts/export-synthetic.ts --ml --seeds tune --out ../../.local/ml/
cd ../../ml && uv run python -m aquastats_ml.benchmark --seeds tune --experiment H1 --save ensaio-local
```

O benchmark acrescenta linhas a `docs/ml/runs.jsonl` e escreve em `docs/ml/results/`: numa reprodução, não commitar
essas alterações.

Os gráficos desta página regeneram-se a partir dos JSON versionados. Este comando não corre modelos nem gasta
sementes:

```bash
cd ml && uv run python -m aquastats_ml.charts   # escreve docs/portfolio/img/{delta-mape,cobertura}.svg
```
