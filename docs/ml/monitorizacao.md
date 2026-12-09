# Plano de monitorização com dados reais

Para o período em que o site começa a ter tempos reais. Tudo o que está aqui foi fixado **antes**
de haver dados reais; os limiares não se mudam depois de ver os números.

## 1. O que corre

> **Nota de 2026-12-07.** Desde esta data o único modelo é a `rede@1.0`, o único visível, sem campeão nem sombras. A tabela
> e as secções 4 e 5 descrevem o regime anterior e ficam como história.

| Papel | Modelo | O que o treinador vê |
|---|---|---|
| Campeão | `atual` (mediana + ridge, o modelo de sempre) | As estimativas e intervalos |
| Desafiante em sombra | `estado` v1.0 (`apps/web/src/lib/ml/v1.ts`) | Nada; só o painel "Histórico de acerto" o refere |

Antes de cada treino com reps por cronometrar, o site grava no ledger (`prediction_ledger`,
migração 010) a previsão dos dois modelos para cada rep. A API recusa qualquer previsão que chegue
depois de o tempo existir: a previsão que conta é sempre a de antes. Os tempos introduzidos depois
são emparelhados com essas previsões (reconciliação).

> **Nota de 2026-11-20.** Desde 2026-11-20 o único desafiante em sombra é o `v3@3.0`, enquanto o campeão for o `atual`.
> A série `estado@1.0.1` deixou de crescer, por decisão da Task 17. A regra de cegueira do piloto
> (`piloto-v3-pre-registo.md` §3/§6) aplica-se: nenhuma métrica de erro do v3 se calcula nem mostra antes de cada olhar.
> O v3 só é avaliado nos olhares do piloto, pelo relatório do piloto.

**Pré-requisitos** (dependem de autorização): migração 010 aplicada em produção, API e site
publicados com esta versão.

## 2. Interruptores (sem nova versão do site)

Lidos em tempo de execução por `/api/ml-config`; valem no pedido seguinte (cache de 5 min no browser).

| Variável | Valores | Efeito |
|---|---|---|
| `ML_REDE` | `off` · (vazio) | `off` desliga a camada da rede: os ecrãs mostram a base (reversão imediata) |

```bash
cd apps/web
npx wrangler secret put ML_REDE      # escrever: off (desligar a rede)
npx wrangler secret delete ML_REDE   # voltar a ligá-la
```

Desde 2026-12-07 não há campeão nem sombras: `ML_CHAMPION`, `ML_SHADOW` e `ML_YEAR_ANCHORS` foram retirados e
`/api/ml-config` só devolve `{ "rede": true|false }`.

## 3. O que olhar todas as semanas (segunda-feira)

Não há ecrã com estes indicadores (o painel foi removido no commit 78906f3). O procedimento semanal é manual e local
(nunca no CI, sem rede, sem segredos):

1. No browser, com sessão iniciada (staging ou produção), abrir o separador Rede e guardar como JSON a resposta de
   `GET /api/v1/predictions` (ex.: `p.json`) e a de `GET /api/v1/snapshot?before=…` (ex.: `s.json`). Não versionar
   estes ficheiros.
2. Em `apps/web`: `npm run ml:ledger-report -- --predictions p.json --snapshot s.json`.
3. O relatório imprime uma linha por chave `model@version` (ex.: `estado@1.0.1`): versões diferentes do mesmo modelo
   nunca se misturam, nem nas métricas nem no emparelhamento campeão/desafiante. Para cada chave: n, MAPE, viés,
   cobertura vs nominal, tabela semanal e alertas persistentes.
4. Um alerta só conta se aparecer em **2 janelas seguidas** (com e sem a última semana); um alerta numa só janela não
   justifica reverter.

> **Nota de 2026-11-20.** O script `ml:ledger-report` exclui as métricas do `v3@3.0` (regra de cegueira do piloto,
> `piloto-v3-pre-registo.md` §3/§6): para essa chave só imprime a contagem de previsões. O v3 avalia-se apenas nos olhares
> do piloto, pelo relatório do piloto. A vigilância semanal do `atual@1` continua como acima.

Indicadores, por chave `model@version`:

1. **Reps comparadas e cobertura** — o intervalo do modelo mostrado deve conter ~80 % dos tempos
   (`estado`) ou ~68 % (`atual`). Com poucos tempos as barras semanais oscilam; olhar para 4 semanas.
2. **Alertas** (só com ≥ 50 reps registadas nas últimas 4 semanas):
   - cobertura a mais de 12 pp do objetivo;
   - viés: erro médio com sinal acima de 1 % e |z| > 3, com o z contado por treino (média por sessão), não por rep, e só com ≥ 8 treinos
     (estimativas sistematicamente lentas ou rápidas);
   - deriva: erro das últimas 4 semanas mais de 0,5 pp acima das 8 anteriores.
3. **Falhas recentes e porquê** — se a causa mais frequente for "Tempo com ar de erro de digitação",
   rever esses tempos com o treinador (o modelo não aprende com eles até serem corrigidos).
4. **O que aprendeu** — mudanças de forma, défice de regresso, fatores. Uma mudança grande sem razão
   aparente (por exemplo, todos os atletas "mais lentos 3 %" na mesma semana) aponta para um
   problema de dados (piscina errada, distância mal escrita), não para o modelo.
5. **Em sombra** — reps comuns, semanas e diferença de erro do desafiante face ao campeão.

## 4. Quando promover o desafiante

Todas, sobre as previsões **gravadas** (não reconstruídas), da equipa:

- ≥ 200 reps emparelhadas em ≥ 6 semanas;
- ΔMAPE (desafiante − campeão) com IC 95 % < 0 (bootstrap das semanas);
- CRPS do desafiante não pior; erro de cobertura não pior em mais de 1 pp;
- sem alertas ativos do desafiante nas últimas 4 semanas;
- paridade: nenhum subgrupo (sexo, escalão, estilo principal) com ≥ 200 reps pior mais de 0,10 pp
  (verificação manual a partir do ledger enquanto a equipa for pequena).

O painel diz "Já ganha nos dados reais: pode substituir o modelo atual" quando as três primeiras se
cumprem. (Histórico: a promoção era manual, com o interruptor `ML_CHAMPION`, já retirado.)

## 5. Quando reverter

Histórico, antes de 2026-12-07: revertia-se com `ML_CHAMPION=atual` **no mesmo dia** se:

- um alerta do modelo mostrado se mantiver duas semanas seguidas; ou
- nas últimas 6 semanas o ΔMAPE face ao modelo atual (que continua em sombra) tiver IC 95 % > 0; ou
- houver um erro técnico visível (estimativas em falta em massa, valores absurdos). A cadeia de
  degradação já evita NaN e páginas partidas (estado → mediana → último valor → sem estimativa),
  mas uma subida grande de estimativas "mediana"/"último valor" é sinal de avaria.

Depois de reverter: o modelo continua em sombra, os dados ficam, e a causa é investigada no
harness antes de qualquer nova versão.

## 6. Mudar de versão

O v1.0 está congelado (teste `v1.test.ts`: falha se alguma previsão mudar). Qualquer melhoria é uma
versão nova (`V1_VERSION` → `1.1`, …): começa uma série nova no ledger e tem de voltar a ganhar nos
dados reais. Nunca se reescreve o histórico de previsões (o ledger é append-only).

Exceção conhecida, sem versão nova: em `estado@1.0.1`, o `pct` do fator `form` em `details.factors` mudou de
significado no commit `ccbdccd` (2026-11-09). Antes era a diferença face à média de 8 semanas; depois é o termo de
forma que entra na previsão (`terms.form`). As previsões não mudam. Nas linhas de produção do ledger, o corte é a
data do deploy do site com esse commit [confirmar: anotar aqui a data do deploy]. Quem analisar os fatores separa as
linhas por essa data.

## 7. O que não se pode saber com estes dados

- Com uma equipa pequena, 200 reps emparelhadas podem demorar meses: a promoção vai ser lenta.
- A probabilidade de quebra de série e a capacidade ("devia fazer") só foram validadas em dados
  sintéticos; não aparecem na interface.
- Previsões de provas: há poucas provas por época; a calibração do intervalo só fica estável com
  dezenas de provas da equipa.
