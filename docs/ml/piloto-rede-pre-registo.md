# Pré-registo do piloto do modelo da rede (`rede@1.0`)

**Aprovado pelo dono em 2026-12-12, antes de D0 (2027-01-04).** Este é o texto definitivo. Os dois limiares que o
rascunho deixava ao dono ficaram como propostos: D1 = 3,0 % e o limite de D4 = 2,0 %.

Spec: `docs/superpowers/specs/2026-12-07-modelo-rede-producao-design.md` §6.10. Substitui o pré-registo do piloto v3 vs
`atual` (`docs/ml/piloto-v3-pre-registo.md`), que já não se aplica: o `atual` e o v3 saíram. Protocolo de recolha:
`docs/ml/piloto-v3-protocolo.md` (inalterado, exceto onde se diz o contrário). Este documento não tem resultados: só
regras e limiares.

**Alterações.** Até D0, só em subsecção datada. Depois de D0, nenhum limiar, período, olhar ou critério muda. Os únicos
aditamentos previstos são o de início (§8) e o de erro técnico (§6).

## 1. O que se mede

- Um só modelo, `rede@1.0` (chave `rede@1.0` no ledger), **sozinho**: nada se compara com outro modelo. Todos os
  critérios são **absolutos**.
- **Só a previsão do ledger**, a gravada antes de o tempo existir. Nunca a previsão "atualizada" (a que se recalcula
  com os tempos já nadados do próprio dia).
- **Par** = rep real com previsão gravada e tempo reconciliado (`reconcile`: rep não saltada e com tempo de relógio; um
  tempo corrigido conta com o valor presente no momento do olhar).
- **Tempo real de uma rep = ponto médio do intervalo escrito.** Os treinadores cortam (spec §6.6): "30" é [30, 31) e
  conta 30,5; "30,4" conta 30,45; um tempo com centésimas conta como foi escrito. É o mesmo ponto médio com que a base,
  a camada rede e o fator conformal são ajustados. O erro, o viés e a cobertura (D1–D5) usam este valor, nunca o
  limite de baixo do intervalo.
- **Horizonte dia**: o único que o ledger grava (`horizon = "day"`). Intervalo nominal: **80 %**.
- Medem-se duas séries: **todas** as previsões do `rede@1.0` (decidem) e **só as da camada rede** (`details.camada =
  "rede"`, sem as da base). A segunda é só relatada.
- Só linhas da equipa do piloto. Outra versão do modelo não conta.
- **Só dados reais.** Nenhum resultado sintético entra em cálculo algum.

## 2. Separação temporal

Como no v3 (§2), sem mudanças:

- **D0** = **2027-01-04** (segunda-feira). Semana k = datas `targetDate` de D0 + 7·(k − 1) a D0 + 7·k − 1.
- **Rodagem: semanas 1 e 2** (2027-01-04 a 2027-01-17). Só contagens. Nenhuma métrica de erro se calcula com elas.
- **Avaliação: da semana 3 em diante.** **E0 = 2027-01-18.**
- O modelo usa, em cada previsão, todo o historial anterior (incluindo a rodagem): é produção, não afinação. O treino
  do modelo da rede continua o seu ciclo normal durante o piloto; uma versão nova com outra chave não conta (§6).

## 3. Quando se olha

- **Às cegas até ao olhar.** Até ao olhar que decide, ninguém calcula nem lê, nos dados do piloto, nenhuma métrica de
  erro do `rede@1.0` (erro médio, cobertura, viés, CRPS, alertas, critérios de §4.2). O relatório interno só mostra
  contagens.
- **Olhar 1:** quarta-feira **E0 + 44 = 2027-03-03**. Período: semanas 3 a 8.
- **Olhar 2**, só se o olhar 1 foi insuficiente: quarta-feira **E0 + 72 = 2027-03-31**. Período: semanas 3 a 12.
- Em cada olhar, por esta ordem:
  1. Verificam-se as **suficiências** (§4.1), só com contagens.
  2. Se todas se cumprem, calculam-se os critérios (§4.2) **uma vez**, e o veredicto é final.
  3. Se alguma falha, **não se calcula nenhum critério**. No olhar 1, o piloto continua até ao olhar 2; no olhar 2, o
     veredicto é INCONCLUSIVO.
- Não há mais olhares. Se o olhar não correr no dia marcado, corre no primeiro dia seguinte possível; o período não muda.
- Cada olhar lê só o que existia no fim da véspera (dia UTC): tempos por `recordedAt`, previsões por `predictedAt`.
  Todas as corridas no dia do olhar ou depois dão o mesmo resultado.

## 4. Regra de decisão

### 4.1 O que entra e suficiência (copiado do v3 §4.1)

- Entram as reps emparelhadas com `targetDate` no período do olhar, só de **semanas válidas**. **Semana válida:
  ≥ 30 reps** (v3 §4.1, valor copiado).

| # | Suficiência | Mínimo | Origem |
|---|---|---|---|
| S1 | reps | **≥ 200** | v3 §4.1 (copiado); `PROMOTION_MIN_REPS` |
| S2 | semanas válidas | **≥ 6** | v3 §4.1 (copiado); `PROMOTION_MIN_WEEKS` |
| S3 | atletas com ≥ 20 reps cada | **≥ 6** | v3 §4.1 (copiado) |

### 4.2 Critérios (todos têm de se cumprir)

Erro de uma rep = (previsto − real) / real × 100, em %. **Erro médio** = média dos valores absolutos. **Viés** = média
dos erros com sinal (positivo = o modelo prevê mais lento do que o real). Os critérios D1, D2, D4 e D5 calculam-se sobre
as reps de semanas válidas do período; D3 sobre todas as reps reconciliadas do `rede@1.0` da equipa com data no período.

| # | O que se mede | Exige | Origem |
|---|---|---|---|
| D1 | Erro médio do horizonte dia, todas as previsões | **≤ 3,0 %** | fixado pelo dono em 2026-12-12 (o v3 só tinha critérios relativos ao `atual`; não há limite absoluto equivalente) |
| D2 | Cobertura do intervalo de 80 % | **\|cobertura − 0,80\| ≤ 0,12**; sem intervalo, não cumpre | v3 monitorização §3, `HEALTH.coverageGap` = 0,12 (valor copiado; aqui aplicado a todo o período) |
| D3 | Alertas persistentes (`persistentAlerts`, nominal 0,80) | **nenhum** (cobertura, viés ou deriva) | v3 §4.2 C6 (copiado) |
| D4 | Viés por atleta: entre os atletas com ≥ 20 reps, fração com \|viés\| > **2,0 %** | **≤ 50 %** dos atletas | fração: v3 §4.2 C8 (copiado, mas em viés absoluto e não "pior que o atual"); limite de 2,0 %: fixado pelo dono em 2026-12-12 |
| D5 | Viés por tipo de série = **zona de intensidade da série** (A1, A2, A3, Prog, PA, MAX, Ritmo 50/100/200/400, a `intensity` da rep): em cada zona com ≥ 200 reps. Não se usa o tipo de bloco porque aquecimento e soltar nunca levam tempo de relógio (só mediria o bloco principal), e `setTypeKey` (piscina, estilo, distância, zona, material, descanso, reps) é fino demais para chegar às 200 reps | **\|viés\| ≤ 1,0 %** | v3 monitorização §3, `HEALTH.biasPct` = 1 (copiado); mínimo de 200 reps: v3 §4.2 C7 (copiado). Zonas com < 200 reps só se relatam |

Não têm equivalente absoluto e **não entram** (eram relativos ao `atual`): C1–C3 (ΔMAPE e semanas melhores), C4 (CRPS
não pior), C5 (erro de cobertura relativo), C7 (paridade por subgrupo, relativa), C8 (atletas em que o v3 é pior). O CRPS,
o erro por subgrupo (sexo, escalão FPN, estilo principal) e a medida só da camada rede ficam **só relatados**.

**D5 sem zonas julgadas conta como cumprido.** Se nenhuma zona de intensidade chega às 200 reps no período, ou se faltam
os blocos das sessões (sem bloco não se sabe a zona da rep, e essa rep não entra em nenhuma zona), D5 não julga nada e
conta como cumprido; o veredicto fica a depender de D1–D4.

### 4.3 Veredicto

| Veredicto | Quando | Consequência |
|---|---|---|
| **PASSA** | S1–S3 e D1–D5 no olhar que decide | O `rede@1.0` fica como modelo mostrado, com evidência real de um clube. |
| **NÃO PASSA** | S1–S3 cumpridas e algum de D1–D5 falha | Ver §5 (ajustar e voltar a registar). |
| **INCONCLUSIVO** | alguma suficiência falha no olhar 2 | Nenhum critério foi calculado. Ver §5. |

## 5. Regra de paragem e o que acontece se falhar

- O primeiro olhar com suficiências cumpridas decide. Não há segunda análise, outros filtros, outro período nem
  prolongamento depois dele. Nada prolonga o piloto para além do olhar 2.
- **Se falhar (NÃO PASSA): ajustar e voltar a registar.** Concretamente:
  1. os dados deste piloto não voltam a decidir o `rede@1.0`;
  2. o ajuste (modelo ou features) vai para uma **versão nova** (chave nova no ledger, por exemplo `rede@1.1`); os
     limiares de D1–D5 não se afrouxam para o mesmo modelo;
  3. a versão nova só se avalia com **dados posteriores ao fim deste piloto** e com um **novo pré-registo**, commitado
     antes de qualquer cálculo sobre esses dados;
  4. enquanto isso, o `rede@1.0` continua ou não visível por decisão do dono, com os alertas de monitorização normais;
     o ecrã que o treinador vê não muda por causa do veredicto.
- **INCONCLUSIVO:** como nenhuma métrica foi calculada, os dados podem entrar num novo pré-registo, desde que seja
  commitado antes de qualquer cálculo sobre eles.

## 6. Desvios e erros técnicos

- **Leitura antecipada** (§3): fica registada no resultado como desvio. Não muda datas nem critérios.
- **Erro técnico na gravação** encontrado antes do olhar: um aditamento datado, commitado antes do olhar, fixa o
  intervalo de datas afetado; as linhas desse intervalo saem do cálculo e o olhar não muda de data. Encontrado depois de
  o olhar ter calculado os critérios: a análise é inválida e conta como **NÃO PASSA**.
- **Versão nova** do modelo durante o piloto: as linhas da chave nova não contam.

## 7. Registo e resultado

- O código que calcula §4 (`apps/web/src/lib/ml/pilot-report.ts`, teste `pilot-report.test.ts`) cita este documento
  (`PILOT_DOC`, ids D1–D5) e é commitado antes do olhar 1. Não muda entre esse commit e o olhar. O SHA fica no registo.
- Em cada olhar, uma linha em `docs/ml/runs.jsonl` com `kind: "piloto"`: data e hora, olhar (1 ou 2), período,
  contagens S1–S3 e, se foram calculados, os critérios e o veredicto.
- Resultado em `docs/ml/results/piloto-rede.md`, a começar por "Dados reais de um clube". Só agregados, sem nomes de
  atletas nem do clube. Todos os critérios, passem ou não, e os desvios de §6.

## 8. Aditamento de início (único previsto antes do primeiro tempo)

Antes do primeiro tempo do piloto, acrescenta-se aqui uma subsecção datada só com **D0 = 2027-01-04 (segunda-feira)**,
a indicação de que a equipa do piloto está escolhida (sem a nomear) e "Acesso do dono: membro da equipa do piloto, com
acordo do clube" (sem esse acesso não há relatório, e sem relatório não há olhar).

## 9. Fora do âmbito e limitações

- Provas, horizonte mês e o "porquê" por atleta não se avaliam neste piloto.
- Um só clube: o resultado não diz nada sobre outros clubes. Com 6 a 10 semanas, as médias são pouco estáveis.
- Só se gravam previsões das sessões abertas no próprio dia antes de haver tempo; sessões cronometradas de outra forma
  não dão pares.
- Os limiares de D1 e D4 não assentam em dados do `rede@1.0`: são escolhas de relevância, fixadas pelo dono.

## 10. Alterações antes de D0 (subsecções datadas)

### 10.1 2026-12-29: avaliador das árvores no aparelho igual ao LightGBM em valores quase zero

- **O que muda:** o avaliador das árvores no aparelho (`apps/web/src/lib/ml/rede/trees.ts`) passa a ler um valor com
  |x| ≤ 1e-35 como 0, como o LightGBM faz antes de prever. O limite é o `kZeroThreshold` do LightGBM, o literal
  `1e-35f`, que é float32.
- **Porquê:** a auditoria de pré-lançamento (achado I-01) comparou o avaliador com o LightGBM em 6402 linhas de
  casos-limite. Uma linha foi para o outro ramo: tinha um valor de exatamente −1e-35, num limiar de −1e-35. Com a
  correção ficam iguais as 6402, a 1e-9.
- **O que não muda:**
  - o modelo e a sua chave (`modelo`, `featureVersion`, `baseVersion`);
  - os critérios, os limiares, as datas e os olhares.

  As features reais não têm valores nesse intervalo; o 0 exato já era tratado igual. Por isso nenhuma previsão real
  muda.
- **Quando:** commitado antes de D0 e antes do primeiro tempo do piloto.

### 10.2 2026-12-31: o treino do modelo comum fica pronto para várias equipas

- **O que muda no treino** (`apps/api/src/app/domain/rede_train.py`):
  1. o alvo de cada rep fica limitado a ±0,10 em log (cerca de 10 %), para que tempos absurdos não puxem pelo modelo;
  2. nenhuma folha do modelo que vai para os aparelhos fala de menos de 3 atletas, nem tem mais de 90 % das reps de um só:
     a divisão passa a folha, com o valor que já tinha;
  3. a idade entra em anos inteiros;
  4. o sono, a recuperação e o ginásio entram só dos atletas que o autorizaram à parte (abaixo dos 13 anos, o responsável
     parental) e só enquanto a equipa do piloto for a única no treino; quem se opõe fica fora do treino com tudo o que é
     seu.
- **Porquê:** o dono confirmou em 2026-12-31 que o modelo é um só para todas as equipas e que podem entrar outras durante
  o piloto. A auditoria tinha encontrado dois problemas para esse caso (A-07 e A-14): uma equipa podia estragar as
  previsões das outras, e o modelo podia revelar dados de um atleta. As medições, em clubes simulados, estão em
  `docs/ml/experiments.md` §6.
- **O que não muda:** a chave (`rede@1.0`, `featureVersion`, `baseVersion`), as features, a base, os hiperparâmetros, os
  critérios, os limiares, as datas e os olhares. Contam só as linhas da equipa do piloto.
- **Se entrar outra equipa durante o piloto:** o treino passa a incluir as reps dela, com as mesmas regras. As previsões já
  gravadas não mudam. Nos clubes simulados, a entrada de uma segunda equipa piorou a primeira em 0,10 pontos percentuais
  no pior de 48 casos, e em média melhorou-a (`experiments.md` §6.3 e §6.5; corrigido a 2026-12-31, depois da segunda
  confirmação: este ponto dizia 0,05).
- **Quando:** commitado antes de D0 e antes do primeiro tempo do piloto. Em produção ainda não havia nenhum modelo treinado.
