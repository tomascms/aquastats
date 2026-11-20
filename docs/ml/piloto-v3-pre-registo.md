# Pré-registo da avaliação real do piloto v3 (2026-11-19, antes do primeiro tempo)

Spec: `docs/superpowers/specs/2026-11-17-ml-v3-explorador-design.md` §7.5 e §11 ("o piloto tem regra de promoção
própria, adaptada a um clube"). Base: `docs/ml/monitorizacao.md` §3–§4 e `promotionReport` em
`apps/web/src/lib/ml/ledger.ts`. Protocolo de recolha: `docs/ml/piloto-v3-protocolo.md`. Este documento não tem
resultados: só regras e limiares.

**Alterações.** Commitado antes do primeiro tempo do piloto. Até D0 (§8), só em subsecção datada, nunca no lugar, e
nunca com base em qualquer comparação do v3 com o `atual` em dados reais (a sombra grava em produção desde
2026-11-19). Depois de D0, nenhum limiar, período, olhar ou critério muda. Os únicos aditamentos previstos são o de
início (§8) e o de erro técnico (§6).

## 1. O que se compara

| Papel | Modelo | Chave no ledger (`model@version`) | Intervalo nominal |
|---|---|---|---|
| Campeão | `atual` (mediana + ridge, o que o treinador vê) | `atual@1` | 68,27 % (±1 desvio) |
| Desafiante em sombra | v3.0 = v1.0.1 + pacote 1 (pré-registo v3, Adenda A2) | `v3@3.0` | 80 % |

- **Par** = a mesma rep real (chave `workoutId|blockId|athleteId|repNumber`, `repKey`) com previsão gravada das duas
  chaves e tempo reconciliado (`reconcile`: rep não saltada e com tempo de relógio; um tempo corrigido conta com o
  valor presente no momento do olhar). As duas previsões gravam-se no mesmo momento, antes de o tempo existir (a API
  recusa as que chegam depois).
- **Horizonte dia**: o único que o ledger grava (`horizon = "day"`). É também o único em que o v3.0 difere do v1.0.1.
- Só linhas da equipa do piloto e só estas duas chaves. Outra versão de qualquer dos modelos não conta.
- **Só dados reais.** A confirmação sintética do v3.0 (`docs/ml/results/v3-confirmacao.md`, PASSA, gerador 6.0) foi a
  condição para entrar em sombra. Não é evidência real: não entra em nenhum cálculo deste pré-registo, não se soma a
  ele e o resultado do piloto não a cita como resultado real.

## 2. Separação temporal

- **D0** = a segunda-feira fixada no aditamento de início (§8). Semana k = datas `targetDate` de D0 + 7·(k − 1) a
  D0 + 7·k − 1. Semana do calendário = `weekStartMonday(targetDate)`, como em `promotionReport`.
- **Rodagem: semanas 1 e 2. Avaliação: da semana 3 em diante.** E0 = D0 + 14 (segunda-feira da semana 3).
- Porquê **2** semanas:
  1. Fica igual à célula **arranque** do pré-registo v3 (R17: < 14 dias desde a primeira rep cronometrada). Duas
     semanas tiram do regime de arranque os atletas que começam com o piloto, antes de qualquer rep contar. Não se
     inventa um número novo.
  2. O treinador e os atletas aprendem o protocolo: abrir a sessão antes do tempo, ciclo de saída, ginásio. Os erros de
     execução destas semanas ficam fora da comparação.
  3. 2 + 6 = 8 semanas: cabe no "≥ 6–8 semanas" da spec §7.5, com as 6 semanas mínimas da monitorização §4 todas na
     avaliação.
- **O que decide cada período:**
  - **Rodagem:** nada sobre os modelos. Só contagens: reps com tempo, pares, e a taxa de emparelhamento (pares / reps
    com tempo). Servem para ver se a recolha funciona e para corrigir a execução do protocolo. Nenhuma métrica de erro
    do `v3@3.0` se calcula com estas semanas, nem agora nem depois.
  - **Avaliação:** a decisão de promoção (§4), uma única vez (§3).
- Os modelos usam, em cada previsão, todo o historial anterior, incluindo a rodagem. É o funcionamento normal de
  produção, não afinação. Nada se afina com dados do piloto (os modelos estão congelados).

## 3. Quando se olha

- **Às cegas até ao olhar.** Até ao olhar que decide, ninguém calcula nem lê, nos dados do piloto, nenhuma métrica de
  erro do `v3@3.0`: MAPE, ΔMAPE, CRPS, cobertura, alertas ou critérios de §4. O relatório interno mostra do v3 só
  contagens. A vigilância semanal do `atual@1` (monitorização §3), que é o modelo que o treinador vê, continua.
- **Olhar 1:** quarta-feira **E0 + 44** (dois dias depois do fim da semana 8 do piloto). Período: semanas 3 a 8.
- **Olhar 2**, só se o olhar 1 foi insuficiente: quarta-feira **E0 + 72** (dois dias depois do fim da semana 12).
  Período: semanas 3 a 12.
- Em cada olhar, por esta ordem:
  1. Verificam-se as **suficiências** (§4.1), só com contagens.
  2. Se todas se cumprem, calculam-se os critérios (§4.2) **uma vez**, e o veredicto é final.
  3. Se alguma falha, **não se calcula nenhum critério**. No olhar 1, o piloto continua até ao olhar 2; no olhar 2, o
     veredicto é INCONCLUSIVO.
- Não há mais olhares. Os critérios calculam-se no máximo **uma vez** em todo o piloto.
- Se o olhar não correr no dia marcado, corre no primeiro dia seguinte possível; o período não muda.
- Dados: os que existem na base no momento da execução do olhar (ledger e tempos da equipa). Correções posteriores não
  mudam o resultado.

## 4. Regra de promoção (adaptada a um clube)

### 4.1 O que entra e suficiência

- Entram os pares com `targetDate` no período do olhar, só de **semanas válidas**.
- **Semana válida: ≥ 30 pares.** As outras ficam fora (contadas e relatadas). Porquê: o bootstrap de `promotionReport`
  dá o mesmo peso a cada semana. Uma semana de férias com 5 pares pesaria tanto como uma semana normal com centenas.
  30 pares são menos do que uma só série de 8 reps nadada por 4 atletas (32): uma semana com o protocolo cumprido
  passa sempre.

| # | Suficiência | Mínimo | Origem |
|---|---|---|---|
| S1 | pares | **≥ 200** | monitorização §4; `PROMOTION_MIN_REPS` |
| S2 | semanas válidas | **≥ 6** | monitorização §4; `PROMOTION_MIN_WEEKS` |
| S3 | atletas com ≥ 20 pares cada | **≥ 6** | novo: num só clube, impede que 2–3 atletas decidam (spec §3, anti-objetivo "só acerta em atletas parecidos com o dono") |

### 4.2 Critérios (todos têm de se cumprir)

Δ = v3 − atual, em pontos percentuais (pp) do tempo real; erro de uma rep = (previsto − real) / real × 100.

| # | Critério | Exige | Origem |
|---|---|---|---|
| C1 | ΔMAPE: limite superior do IC 95 % | **< 0** | `promotionReport`: média, por semana válida, de \|erro v3\| − \|erro atual\|; bootstrap das semanas (`bootstrapMean`, 4000 reamostragens, semente 99, percentis 2,5/97,5) |
| C2 | ΔMAPE: estimativa (média das semanas válidas) | **≤ −0,05 pp** | critério (b) do pré-registo v3; abaixo disto a troca do modelo mostrado não se justifica |
| C3 | Semanas válidas com ΔMAPE semanal < 0 | **≥ ⌈0,75 × W⌉**, W = semanas válidas (W = 6 → 5; 8 → 6; 10 → 8) | novo, ver abaixo |
| C4 | CRPS médio dos pares | v3 **≤** atual; se algum não existir, não cumpre | monitorização §4 ("não pior"); `promotionReport` |
| C5 | Erro de cobertura dos pares | \|cob. v3 − 0,80\| **≤** \|cob. atual − 0,6827\| + 0,01; se alguma não existir, não cumpre | monitorização §4; `promotionReport` |
| C6 | Alertas persistentes do `v3@3.0` | **nenhum**: `persistentAlerts` com nominal 0,80 sobre todas as reps reconciliadas do `v3@3.0` com data no período | monitorização §3–§4 |
| C7 | Paridade por subgrupo | em cada subgrupo com **≥ 200 pares**, ΔMAPE (média dos pares) **≤ +0,10 pp** | monitorização §4. Subgrupos: sexo (M, F); escalão FPN na época da rep (`fpnCategory(ano de nascimento, sexo, seasonEnd(data))`, como `ml-export.ts`); estilo principal do atleta. Valores em falta ficam fora dessa dimensão. Subgrupos com < 200 pares só se relatam |
| C8 | Atletas em que o v3 é pior | entre os atletas com ≥ 20 pares, fração com ΔMAPE do atleta (média dos seus pares) > +0,10 pp **≤ 50 %** | novo: o ganho médio não pode vir de uma minoria à custa da maioria (spec §3) |

Porquê C3: com 6 a 10 semanas, o IC por bootstrap percentil de uma média é mais estreito do que o nominal (poucos
clusters). Exigir o v3 melhor em pelo menos três quartos das semanas evita que uma ou duas semanas excecionais
decidam. Se não houvesse diferença, 5 ou mais semanas em 6 a favor do v3 aconteceriam por acaso com probabilidade
7/64 ≈ 11 %. C3 complementa C1; não o substitui.

### 4.3 Veredicto

| Veredicto | Quando | Consequência |
|---|---|---|
| **PASSA** | S1–S3 e C1–C8 no olhar que decide | O v3@3.0 tem evidência real, de um clube, para substituir o `atual`. A promoção é um passo à parte, com autorização do dono: hoje o código não deixa o v3 ser campeão (`models.ts`), e depois de promovido valem as regras de reversão da monitorização §5, com o `atual` em sombra. |
| **NÃO PASSA** | S1–S3 cumpridas e algum de C1–C8 falha | Fica o `atual`. |
| **INCONCLUSIVO** | alguma suficiência falha no olhar 2 | Fica o `atual`. Nenhum critério foi calculado. |

## 5. Regra de paragem

- O primeiro olhar com suficiências cumpridas decide. Não há segunda análise, outros filtros, outro período nem
  prolongamento depois dele.
- **NÃO PASSA:** os dados deste piloto não voltam a decidir `v3@3.0` contra `atual@1`. Uma nova tentativa precisa de
  uma versão nova (chave nova no ledger) ou de dados posteriores ao fim deste piloto, sempre com novo pré-registo.
- **INCONCLUSIVO:** como nenhuma comparação foi calculada, os dados podem entrar num novo pré-registo, desde que este
  seja commitado antes de qualquer comparação sobre eles.
- Nada prolonga o piloto para além do olhar 2.

## 6. Desvios e erros técnicos

- **Leitura antecipada** (§3): fica registada no resultado como desvio. Não muda datas nem critérios.
- **Erro técnico na gravação** encontrado antes do olhar (por exemplo, previsões gravadas com a data errada): um
  aditamento datado, commitado antes do olhar, fixa o intervalo de datas afetado, do início do erro ao deploy da
  correção; as linhas desse intervalo saem do cálculo e o olhar não muda de data. Encontrado depois de o olhar ter
  calculado os critérios: a análise é inválida e conta como **NÃO PASSA**.
- **Interruptores:** `ML_CHAMPION` diferente de `atual` ou `ML_SHADOW=off` ficam anotados com as datas. Os pares que
  existirem contam; os dias sem pares só dão menos dados.
- **Versão nova** de qualquer dos modelos durante o piloto: as linhas da chave nova não contam.

## 7. Série `estado@1.0.1`

- Na Fase 2 da Task 17, a sombra alinha-se com a spec §8 ("o v3 substitui o v1.0.1 como desafiante em sombra contra o
  `atual`"). Com o campeão `atual`, o único desafiante passa a ser `v3`. Com `ML_CHAMPION=estado`, o desafiante é o
  `atual`, como antes. A partir do deploy dessa mudança, o `estado@1.0.1` deixa de ser gravado com o campeão `atual`.
- As linhas `estado@1.0.1` já gravadas ficam (o ledger é append-only). No piloto não decidem nada: não são desafiante,
  não entram em §4 e não servem de referência. Se o alinhamento só for publicado depois de D0, as linhas `estado@1.0.1`
  do piloto também não contam.
- **Corte do commit `ccbdccd`** (monitorização §6, significado do `pct` do fator `form` em `details.factors`):
  - O primeiro deploy estável do site com esse commit foi a **2026-11-12T00:00:26Z** (versão `d17cd96f`, tag
    `307a1a7d06ac`, merge do PR #67; `npx wrangler deployments list`). Antes, o site servido era o de 2026-10-21
    (`9f446eb7`, sem o commit).
  - Dois deploys de 2026-11-11 já traziam o commit, mas foram revertidos ao fim de cerca de 1,5 min, com o site
    partido: `1a21e0fd` (23:04:03Z–23:05:32Z) e `d90c1e32` (23:31:42Z–23:32:45Z).
  - Regra para quem analise os fatores, por `predictedAt`: antes de 2026-11-11T23:04:03Z = significado antigo
    (diferença à média de 8 semanas); a partir de 2026-11-12T00:00:26Z = significado novo (termo de forma usado na
    previsão); entre os dois = ambíguo, fica de fora.
  - Limite: um separador aberto antes do deploy continua com o código antigo até ser recarregado, por isso pode haver
    linhas posteriores ao corte com o significado antigo. Não se distinguem.
  - Só importa a quem analise os fatores do `estado@1.0.1`. Nada no piloto os usa.

## 8. Aditamento de início (único previsto antes do primeiro tempo)

Antes do primeiro tempo do piloto, acrescenta-se aqui uma subsecção datada só com:

- **D0**: uma segunda-feira, a da semana do primeiro treino cronometrado com o protocolo;
- a indicação de que a equipa do piloto está escolhida, sem a nomear.

Mais nada. Fica commitada antes do primeiro tempo. Nada anterior a D0 entra no piloto.

Modelo: `## Aditamento de início — AAAA-MM-DD` · `D0 = AAAA-MM-DD (segunda-feira). Equipa do piloto escolhida pelo
dono (não nomeada).`

## 9. Registo e resultado

- O código que calcula §4 (relatório de sombra, Fase 2) é commitado antes do olhar 1, com teste. Não muda entre esse
  commit e o olhar. O SHA do commit fica no registo.
- Em cada olhar, uma linha em `docs/ml/runs.jsonl` com `kind: "piloto"`: data e hora, olhar (1 ou 2), período,
  contagens S1–S3 e, se foram calculados, os critérios e o veredicto.
- Resultado em `docs/ml/results/piloto-v3.md`, a começar por "Dados reais de um clube". Só agregados, sem nomes de
  atletas nem do clube. Todos os critérios, passem ou não, e os desvios de §6.

## 10. Fora do âmbito

- **Explorador:** pode correr sobre os dados do piloto só para o relatório interno. Nada dele decide aqui, e nada vai
  para a interface (spec §7.4). Na avaliação selada não cumpriu os mínimos (`docs/ml/explorador-relatorio-interno.md`).
- Provas, horizonte mês e explicações por atleta não se avaliam neste piloto.
- O ginásio antes/depois não entra em nenhum dos dois modelos.

## 11. Limitações declaradas

- Um só clube: o resultado não diz nada sobre outros clubes (sem priors entre clubes, spec §3).
- Com 6 a 10 semanas, o IC por semanas é otimista. C2 e C3 compensam em parte.
- Só se gravam previsões das sessões abertas no próprio dia antes de haver tempo. Sessões cronometradas de outra forma
  não dão pares. Isto reduz os dados e pode não ser ao acaso.
- Os intervalos têm nominais diferentes (68 % e 80 %): a cobertura compara-se pelo erro face ao nominal de cada um (C5).
- O CRPS do `atual` assume normalidade com desvio igual à meia largura da banda, como em `legacyPredictions`.

## 12. Decisões minhas (implementador da Task 17), a verificar pelo controlador antes de D0

| # | Decisão | Custo se estiver errada |
|---|---|---|
| P1 | Rodagem de 2 semanas (= célula arranque R17) | Curta: entram reps de arranque e erros de protocolo. Longa: o piloto atrasa uma semana por cada semana a mais |
| P2 | Semana válida com ≥ 30 pares | Alto: semanas reais ficam de fora e S2 falha. Baixo: semanas quase vazias pesam como as cheias |
| P3 | S3: ≥ 6 atletas com ≥ 20 pares | Com um grupo pequeno, o piloto acaba INCONCLUSIVO |
| P4 | C2: ΔMAPE ≤ −0,05 pp | Rejeita um ganho real mas pequeno |
| P5 | C3: ≥ 75 % das semanas a favor | Com 6 semanas (5 em 6), uma semana má mais rejeita um ganho real |
| P6 | C8: ≤ 50 % dos atletas pior > 0,10 pp | Laxo: aceita um ganho concentrado. Apertado: o ruído por atleta, com 20 pares, rejeita |
| P7 | Olhares às quartas E0 + 44 e E0 + 72; no máximo um cálculo de critérios | Um piloto que cruze férias pode acabar INCONCLUSIVO |

## 13. Aditamento datado — 2026-11-19 (Fase 2 da Task 17, antes de D0)

Decisões do controlador da Task 17. Nenhuma assenta em comparação do v3 com o `atual` em dados reais. O texto acima
fica como estava; onde este aditamento o contraria, vale este aditamento.

**13.1 Desafiantes em sombra (substitui a 1.ª alínea de §7).**

- Desafiantes = `champion === "atual" ? ["v3"] : ["atual", "v3"]` (`challengersOf` em `ml-config.ts`, commit
  `7052c81`). Com `ML_CHAMPION=estado`, o desafiante não é só o `atual`: são o `atual` e o `v3`.
- O `v3` grava sempre, com qualquer campeão. Os pares `v3@3.0`–`atual@1` existem também com o `estado` campeão e contam
  como diz §6.
- A série `estado@1.0.1` **deixa de crescer enquanto o `atual` for campeão**, a partir do deploy do site com `7052c81`.
  Só volta a crescer com `ML_CHAMPION=estado`, e essas linhas também não contam no piloto (§7, 2.ª alínea).

**13.2 Acesso do dono (acrescenta a §8).** O aditamento de início passa a dizer também: "Acesso do dono: membro da
equipa do piloto, com acordo do clube." É condição de início. O relatório (13.3) só lê o que a API e a RLS dão a quem o
abre. Sem esse acesso não há relatório, e sem relatório não há olhar: o piloto não começa.

Modelo de §8, com esta linha: `## Aditamento de início — AAAA-MM-DD` · `D0 = AAAA-MM-DD (segunda-feira). Equipa do
piloto escolhida pelo dono (não nomeada). Acesso do dono: membro da equipa do piloto, com acordo do clube.`

**13.3 Código que calcula §4 (cumpre §9).**

- `pilotReport` em `apps/web/src/lib/ml/pilot-report.ts`, testes em `pilot-report.test.ts` (um por suficiência e por
  critério, e a regra às cegas), commit `a832e34`. Reutiliza `reconcile`, `promotionReport` (C1, C2, C4, C5) e
  `persistentAlerts` (C6). Não muda até ao olhar; se mudar, o SHA novo e o porquê vão num aditamento datado antes do
  olhar.
- Página interna `/coach/interno/piloto`, sem ligação no menu, só para os IDs de utilizador em
  `NEXT_PUBLIC_ML_REPORT_USERS`. É só um portão de interface. O D0 vem do build (`NEXT_PUBLIC_ML_PILOT_D0`), igual ao
  do aditamento de início, e não se escolhe na página.
- Às cegas: antes da data do olhar, e entre o olhar 1 insuficiente e o olhar 2, a função devolve só contagens (pares e
  reps com tempo por semana, semanas válidas, S1–S3). Nenhuma métrica do `v3@3.0` se calcula.
- Leituras fixadas no código, para não haver escolhas no olhar:
  - Semana do piloto = segunda a domingo a partir de D0 (= `weekStartMonday`, porque D0 é segunda-feira).
  - Ledger: `GET /api/v1/predictions?since=D0` (equipa da sessão, até 20 000 linhas). Tempos e treinos: os do site,
    depois de carregado o histórico todo.
  - Reps com tempo de uma semana: pela data do treino; rep não saltada e com tempo de relógio, como em `reconcile`.
  - C5: nominal do `atual` = `MODELS.atual.nominal` (0,682689…, o 0,6827 de §4.2 sem arredondar), como em
    `promotionReport`.
  - C6: todas as reps reconciliadas do `v3@3.0` da equipa com data entre E0 e o fim da última semana do período,
    emparelhadas ou não, em semanas válidas ou não.
  - C7: escalão com `fpnCategory` e `seasonEnd` de `ml-export.ts` (a mesma função, agora exportada). Sexo fora de M/F,
    sem data de nascimento ou sem estilo principal ficam fora dessa dimensão.
- Limite: a página calcula de novo cada vez que abre. O olhar que conta é a primeira execução na data do olhar (ou no
  primeiro dia possível a seguir, §3), registada em `docs/ml/runs.jsonl` (§9). Se o olhar 1 ficar insuficiente e,
  antes do olhar 2, tempos tardios das semanas 3–8 o tornarem suficiente, a página mostraria critérios do período do
  olhar 1. Ler esse ecrã é leitura antecipada (§6). O olhar 1 registado não muda.

**13.4 Ginásio antes/depois (complementa §10).** Campo `gymWhen: "before" | "after"`, facultativo, no registo do dia
do bem-estar, só com um tipo de ginásio (commit `e1bcf59`). Num dia com dois treinos de água, quem o ler trata-o como
desconhecido. Nenhum dos dois modelos o lê, e nada em §4 o usa.

### Aditamento datado — 2026-11-20 (correção 1 da Task 17, antes de D0)

Correções pedidas pelo controlador na revisão da Fase 2. Nenhuma assenta em dados do piloto. O texto acima fica como
estava; onde isto o contraria, vale isto.

**13.5 Cada olhar lê os dados do fim do seu dia (substitui o "Limite" de 13.3).**

- Um olhar usa só os tempos com `recordedAt` até ao fim do dia do olhar e as previsões com `predictedAt` até ao fim do
  mesmo dia (dia em UTC). Tempos escritos depois não mudam esse olhar. Um olhar 1 insuficiente fica insuficiente: entre
  ele e o olhar 2 a página só dá contagens, e o olhar 2 avalia as semanas 3 a 12, como diz §3.
- Porquê isto e não um valor registado junto do D0: é a opção mais simples que é correta. Não pede um passo humano nem
  um build novo no dia do olhar. Também não deixa uma janela, entre o olhar e esse registo, em que a página decide sozinha
  com dados novos. A mesma regra serve os dois olhares e está nos testes (`pilot-report.test.ts`, tempos tardios).
- Limite: corrigir ou apagar depois do olhar um tempo do período tira essa rep da reconstituição, porque a correção
  muda o `recordedAt` para a hora da correção. O olhar que conta continua a ser o registado em `docs/ml/runs.jsonl`
  (§9), e uma correção posterior não o reabre.
- Limite: o dia é UTC. Na hora de verão (olhar 2), um tempo escrito entre as 00:00 e a 01:00 de Lisboa do dia
  seguinte ao olhar ainda entra nesse olhar.

**13.6 Leitura do ledger (substitui a alínea "Ledger" de 13.3).** `GET /api/v1/predictions?since=D0&athleteId=…`, um
pedido por atleta da equipa. A API devolve no máximo 20 000 linhas por pedido, as mais recentes primeiro. Se uma
resposta chegar às 20 000, a página não calcula e mostra um erro, em vez de perder as primeiras semanas sem aviso.

**13.7 Data do portão às cegas.** O "hoje" da página é o dia do servidor em UTC, lido do cabeçalho `Date` de
`/api/ml-config`, e não o relógio do browser. Sem esse cabeçalho, a página não calcula. Limite: continua a ser só um
portão de interface. Quem tem os dados pode correr o código com outra data, e isso é leitura antecipada (§6).

**13.8 Atletas que saem do clube.** A equipa do piloto é a lista de atletas que o site carrega quando a página abre.
Um atleta que sai da equipa, ou é apagado, desaparece das contagens e dos pares das semanas passadas. Isto vale também
para a reconstituição de um olhar já feito. O olhar registado (§9) manda.

**13.9 Página e código.**

- A página mostra a equipa e o D0 que usa.
- `seasonEnd` passa de `ml-export.ts` para `apps/web/src/lib/dates.ts`, sem mudar. O relatório deixa de puxar o
  harness para o cliente.
- A diferença por par (|erro do v3| − |erro do `atual`|) só se calcula dentro do olhar que decide. Antes disso, nenhum
  agregado do `v3@3.0` (MAPE, ΔMAPE, CRPS, cobertura, alertas) se calcula. `reconcile`, código partilhado do ledger,
  continua a guardar o erro de cada rep reconciliada.
- `pilotReport` passa ao commit `0bfb7b8`, que substitui `a832e34` em 13.3. A regra de 13.3 mantém-se: se mudar até
  ao olhar, o SHA novo e o porquê vão num aditamento datado antes do olhar.

**13.10 Redação.**

- §3, olhar 1: E0 + 44 é a quarta-feira três dias depois do domingo que fecha a semana 8, e não "dois dias depois do
  fim da semana 8". O mesmo vale para o olhar 2: E0 + 72 é três dias depois do domingo que fecha a semana 12. As datas
  não mudam.
- §7, 1.ª alínea: a referência é a spec §11, e não a spec §8.

### Aditamento datado — 2026-11-20, segundo (correção 2 da Task 17, antes de D0)

O texto acima fica como estava; onde isto o contraria, vale isto.

**13.11 Corte na véspera do olhar (corrige 13.5).**

- A 13.5 dizia que não havia janela. Isso era falso para o próprio dia do olhar. Um tempo escrito nesse dia, depois de
  o dono correr o olhar, entrava nas corridas seguintes e podia mudar o resultado do olhar 1.
- Cada olhar passa a ler só os tempos com `recordedAt` e as previsões com `predictedAt` até ao fim da **véspera** do
  olhar (dia UTC). O corte fica fechado antes de o portão abrir, e todas as corridas no dia do olhar ou depois dão o
  mesmo olhar.
- Consequência: para entrarem num olhar, os tempos do período têm de estar escritos até ao fim da terça-feira antes do
  olhar (dia UTC). Isto deixa segunda e terça depois do domingo que fecha a última semana do período.
- O limite de 13.5 sobre o UTC passa para a véspera. Na hora de verão (olhar 2), um tempo escrito entre as 00:00 e a
  01:00 de Lisboa do próprio dia do olhar ainda entra. O limite das correções e apagamentos depois do corte mantém-se.

**13.12 Olhar 1 insuficiente na página.** No dia do olhar 1 e até ao olhar 2, um olhar 1 insuficiente continua a ser o
relatório: olhar 1, sem critérios nem veredicto, com as suas contagens S1–S3 sobre o corte da véspera. São essas
contagens que se registam em `docs/ml/runs.jsonl` (§9). Do v3 continuam a sair só contagens até ao olhar 2.

**13.13 Leitura dos carimbos.** `recordedAt` e `predictedAt` leem-se como instantes e passam a dia UTC
(`new Date(x).toISOString().slice(0, 10)`), qualquer que seja o fuso com que vêm escritos. Um carimbo ilegível não
entra num corte.

**13.14 Código.** O `pilotReport` passa ao commit `fe90695`, que substitui o `0bfb7b8` de 13.9. A regra de 13.3
mantém-se.

**13.15 Ferramenta semanal (2026-11-20).** `ml:ledger-report` passa a excluir as métricas do `v3@3.0` (só imprime a
contagem de previsões), pelo que a vigilância semanal do `atual@1` do §3 não calcula nenhuma métrica do v3. A regra de 13.3
mantém-se.
