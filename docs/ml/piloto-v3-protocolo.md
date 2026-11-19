# Protocolo do piloto v3 (um clube)

Data: 2026-11-19. Spec: `docs/superpowers/specs/2026-11-17-ml-v3-explorador-design.md` §7.5, §7.4 e §11 (linhas
"Produção" e "perguntas ao treinador adiadas"). Este documento diz **como se recolhem os dados**. O que decide, quando
e com que limiares está só em `docs/ml/piloto-v3-pre-registo.md`; em caso de diferença, vale o pré-registo.

## 1. Para que serve

Juntar tempos reais de um clube para comparar, **nas mesmas reps**, o `v3@3.0` (desafiante em sombra) com o
`atual@1` (o modelo que o treinador vê). O v3.0 passou a confirmação única em dados **sintéticos**
(`docs/ml/results/v3-confirmacao.md`): foi isso que o pôs em sombra, mas não é evidência real e não conta no piloto.

## 2. Clube

- Um só clube, escolhido pelo dono. Nem este documento, nem o pré-registo, nem os resultados o nomeiam.
- Orçamento 0 €. Nada do piloto usa serviços pagos nem minutos do GitHub Actions.

## 3. O que se pede, e a quem

| Quem | O quê | Já existe no site? |
|---|---|---|
| Treinador | Cronometrar **≥ 1 série por sessão**, todas as reps dessa série, para os atletas que a nadam (idealmente todos). | Sim |
| Treinador | Abrir a sessão no ecrã de cronometragem **no próprio dia, antes da primeira rep cronometrada**. É aí que o site grava as previsões dos dois modelos; uma sessão aberta só depois do dia, ou com os tempos já escritos, não grava previsões e não dá dados ao piloto. Os tempos podem ser escritos depois. | Sim |
| Treinador | Registar a série com o ciclo de saída, como já faz (saída por rep: `RepDetail.sendOffSeconds` / `SetSegment.sendOffSeconds`). Uma série sem ciclo conta na mesma; nela o v3.0 dá o mesmo que o v1.0.1. | Sim |
| Treinador | Marcar o turno da sessão: manhã ou tarde. | Sim |
| Atleta | Ao registar o ginásio no calendário "Sono, ginásio e recuperação", dizer se foi **antes ou depois do treino**. Facultativo. | Depois do deploy da Fase 2 da Task 17 (commit `e1bcf59`) |
| Ninguém | Hora exata, motivo de pausa, questionário de sensações, perguntas ao treinador. | — |

## 4. Duração

- **≥ 8 semanas**: 2 de rodagem + 6 de avaliação (pré-registo §2). É o "≥ 6–8 semanas" da spec §7.5, com as 6
  semanas mínimas da regra de promoção contadas só depois da rodagem.
- Prolonga-se até **12 semanas** só se o pré-registo o mandar (dados insuficientes no 1.º olhar, pré-registo §3).
- Semana = segunda a domingo, pela data da sessão.
- As semanas sem treino (férias, paragens) não se justificam nem se recuperam: só contam menos dados (pré-registo §4.1).

## 5. O que não muda

- O treinador vê o `atual@1`, como hoje. O v3 corre **só em sombra**: grava a previsão antes de o tempo existir e não
  aparece em nenhum ecrã do treinador nem do atleta.
- O relatório de sombra é interno (spec §7.4: "na interface só depois de validação com dados reais"). O treinador não o
  vê: a página `/coach/interno/piloto` não tem ligação no menu e só abre para os IDs em `NEXT_PUBLIC_ML_REPORT_USERS`.
- Nenhum passo do piloto pede ao treinador que explique, reveja ou confirme tempos, falhas ou ausências (decisão do
  dono, 2026-11-18). Um tempo com ar de erro de digitação fica como está, a menos que o treinador o corrija por
  iniciativa própria.
- Os modelos ficam congelados durante o piloto: `atual@1` e `v3@3.0` (goldens em `v1.test.ts` e `v3.test.ts`). Uma
  versão nova é uma série nova no ledger e não conta neste piloto.
- Interruptores: `ML_CHAMPION` fica `atual` (ou vazio) e `ML_SHADOW` vazio. Qualquer mudança fica anotada com a data
  (pré-registo §6).
- Desafiantes em sombra (commit `7052c81`): com o campeão `atual`, só o `v3`; com `ML_CHAMPION=estado`, o `atual` e o
  `v3`. O `v3` grava sempre, por isso os pares `v3`–`atual` existem com qualquer campeão.

## 6. Ginásio antes/depois

- Registado pelo próprio atleta, no dia, junto com o tipo que já existe (força, mobilidade, explosão). Sem hora: o site
  só conhece o turno (manhã/tarde) da sessão.
- Está no bem-estar, que já exige a autorização de saúde (atletas ≥ 13 dão-na nas definições; o site já trata os mais
  novos). Sem autorização não há registo, e não se insiste.
- Forma (Fase 2 da Task 17): `gymWhen: "before" | "after"`, facultativo, no registo do dia do bem-estar (JSONB, sem
  migração). No formulário, dois botões, "Antes do treino" e "Depois do treino", que só aparecem com um tipo de ginásio
  marcado. Sem tipo de ginásio, a API guarda `null`.
- Num dia com dois treinos de água (manhã e tarde), o valor não diz a qual se refere: quem o ler trata-o como
  desconhecido.
- O v1.0.1 e o v3.0 não leem este campo (estão congelados). Serve o explorador, só em relatório interno, e um eventual
  pacote futuro com pré-registo próprio.

## 7. Condições para começar

Bloqueiam o primeiro tempo do piloto:

1. `docs/ml/piloto-v3-pre-registo.md` commitado, **com o aditamento de início** (D0, pré-registo §8 e §13).
2. O `v3@3.0` a gravar em produção (em sombra desde 2026-11-19, deploy `e56f1635`).
3. **Acesso do dono aos dados do clube**: o dono é membro (treinador) da equipa do piloto, com acordo do clube. O
   relatório só lê o que a API e a RLS dão a quem o abre. Sem esse acesso não há relatório, e sem relatório não há
   olhar: o piloto não começa. Fica dito no aditamento de início.

Feito na Fase 2 da Task 17 (commits locais; publicar antes de D0):

- Campo de ginásio antes/depois (`e1bcf59`): sem o deploy, os dados de ginásio só começam quando for publicado. Não
  afeta a comparação.
- Sombra alinhada à spec §8 (`7052c81`): sem o deploy continuam a gravar-se linhas `estado@1.0.1`, que não contam
  (pré-registo §7).
- Relatório interno (`a832e34`): tem de estar publicado antes do 1.º olhar, com `NEXT_PUBLIC_ML_PILOT_D0` (o D0 do
  aditamento) e `NEXT_PUBLIC_ML_REPORT_USERS` no build do site. Antes do olhar mostra só contagens.

## 8. Privacidade

- Os dados ficam na equipa, sob RLS, como os de qualquer equipa. O piloto não cria categorias de dados novas além do
  "antes/depois" do ginásio, dentro do bem-estar já autorizado.
- O que entra no repositório (resultados, registos) tem só agregados: sem nomes de atletas, sem o nome do clube.

## 9. Fim

O piloto acaba no olhar que decide ou no 2.º olhar (pré-registo §3 e §5). Depois disso o v3 pode continuar em sombra;
isso não reabre a decisão do piloto.
