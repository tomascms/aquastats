# Exportação de tabelas para o harness (T29)

`npx tsx scripts/export-synthetic.ts --ml --seeds tune|dev|confirm --out ../../.local/ml/` (git-ignorado; nunca se
faz commit dos CSV). `confirm` exige `--confirm-once` e é recusado depois de existir `seedSet: "v2confirm"` em
`docs/ml/runs.jsonl`; o registo é escrito **antes** da corrida (uma falha acrescenta uma linha `aborted`, mas a
semente fica gasta). Gerador 5.0; células = `arranque|esparso|tipico|denso`; horizontes `próxima rep` e `dia`.

Ficheiros por célula × semente: `<célula>_<semente>_reps.csv`, `<célula>_<semente>_pred.csv`, mais `manifest.json`
(`schemaVersion`, `schema` com as colunas, gerador, SHA-256, sementes, commit, Node, e `causality`: violações do
`checkCausality` do v1.0.1 por célula × semente × horizonte, o critério (g) de H1). UTF-8; vazio = nulo; tempos em
segundos, distâncias e cargas em metros.

## reps (uma linha por rep plausível)

| Coluna | Papel | Nota |
|---|---|---|
| id, data, atleta | chave | |
| sexo, escalão, grupo, distância, estilo, piscina, intensidade | feature | `escalão` pela época da rep (FPN) |
| carga7dM | feature | metros nos 7 dias **anteriores** (o próprio dia não conta) |
| historicoGrupo, semanasHistorico | feature | só dias anteriores |
| deviaFazer | feature | `expectedTimes` só com treinos de datas anteriores, sem melhores de prova; vazio com < 3 reps anteriores |
| timeS | **alvo** | tempo registado |
| **verdade, capacidade, limpa** | **rótulos — nunca features** | verdade sintética (o que o atleta faria / a capacidade) e ausência de erro de digitação; usá-los como entrada é fuga |
| plausible | filtro | sempre `true` (só se exportam reps plausíveis) |

## pred (uma linha por rep × preditor × horizonte)

`preditor` ∈ `v1.0.1`, `v1 sem E2`, `v1 sem E3`, `v1 sem E6`, `v1 sem E12`. `mean`, `lo`, `hi`, `sd`, `df` em segundos
(`df` vazio sem caudas t). `factors`: objeto JSON com os termos do modelo de estado em log-tempo (0,01 ≈ 1 % mais
lento) — `structural, form, returnDeficit, day, session, set` — que somam o log da previsão; para o SHAP.
