# Guia do treinador — como ler cada ecrã

Exemplos com a equipa **sintética** de demonstração (semente 9001, atletas "Sintético N"). Nenhum dado real.
Porque é assim: [`benchmark-visualizacao.md`](benchmark-visualizacao.md).

## A mesma linguagem em toda a app

- **Primeiro a conclusão, numa frase.** Depois **✓ Correu bem** e **→ A melhorar** (no máximo 3 pontos,
  primeiro o que correu bem). Por fim, os números.
- **Cada atleta é comparado consigo próprio**, com a sua variação normal na mesma série (mesma distância,
  zona, material e descanso), e nunca com uma regra igual para todos.
- **Os mesmos três estados em toda a app** (como nos tempos explicados), sem "provavelmente" nem "quase de certeza":
  - ▲ **mais rápido do que costuma** (azul) / ▼ **mais lento do que costuma** (laranja), só quando a diferença é
    clara para aquele atleta;
  - ● **dentro do habitual**;
  - ○ **ainda não dá para dizer**, sempre com a razão: "poucas vezes feita" ou "os tempos variam muito".
- **Cada rep** fica ▲ mais rápida, ✓ dentro do habitual ou ▼ mais lenta face ao seu tempo habitual. A cor nunca aparece sem
  o ícone e a palavra.
- **Causas como "coincide com"**, só o que estava fora do normal do atleta (por exemplo "dormiu 5 h
  (costuma 8 h)"). Nunca um diagnóstico. "Uma sessão não é tendência."
- **Tempos com vírgula:** treino com décimas (1:13,3) e provas com centésimas (1:04,36).

## Treino › "O que aconteceu neste treino?"

![Treino: frase por série e "Hoje vs a última vez"](../img/mobile-session.webp)

No topo ficam o plano escrito, os botões de PDF e as setas ‹ › para o treino anterior e o seguinte do grupo. Por
baixo há um chip **Equipa** e um chip por atleta presente.

- **Vista Equipa:**
  - **"O que aconteceu neste treino?"**: uma frase por série principal com quem foi mais rápido ou mais lento do
    que costuma, quantos ficaram dentro do habitual e as saídas atrasadas. No fim, quem faltou.
  - **Cada série principal** num painel com uma frase face à última vez ("Mais rápidos do que da última vez: …"),
    o gráfico **"Hoje vs a última vez"** (um ponto por repetição de hoje contra a mesma repetição da última vez) e
    a tabela **"Tempos"** (azul ou laranja: mais rápido ou mais lento do que o atleta costuma, ±1 %; ● saída
    atrasada).
- **Vista de um atleta:** as mesmas séries só para ele, com a nota "É exatamente isto que X vê na sua conta."
- **Só as séries principais têm tempos.** O aquecimento, o A1 e a volta à calma ficam no plano.
- **O custo do treino** ("Quanto custou a cada atleta?") só aparece depois de calibrado.
- *Não concluir* falta de empenho por uma rep laranja solta. Lê-se a série inteira.

## Análise › Treino

Filtros numa linha (período de 2, 4 ou 8 semanas; por dia ou por semana; grupo; Equipa ou um atleta) e, por esta
ordem:

- **Resumo:** "Resumo da equipa" ou "Resumo de X", em números que respondem a uma pergunta (km por atleta, quem
  está a ficar mais rápido, quem está fora do seu normal).
- **"Quantos metros nadou cada atleta em cada treino?"** (ou o custo de 0 a 10, quando estiver calibrado).
- **"Como nadou cada atleta nas séries principais?"**: cada repetição face ao que o atleta costuma, e a lista
  "Últimos treinos" com uma frase por treino.
- **"Quem está a ficar mais rápido?"**: por tipo de série (mesma saída), a melhor repetição das 2 primeiras vezes
  contra a melhor das 2 últimas no período.
- **"Quem está fora do seu normal?"**: sono, recuperação e séries face aos 12 treinos anteriores do atleta.
- **"Quem esteve e quem faltou?"**: só na vista Equipa.

Clicar num dia abre o treino; clicar num atleta muda a vista para ele.

## Atleta › "Como está …?"

![Resumo do atleta](../img/mobile-profile.webp)

Três cartões, cada um com uma ligação para o detalhe:
- **Treino:** a evolução por tipo de série.
- **Carga e cansaço:** volume e sono dos últimos 7 dias face às 4 semanas antes, em palavras
  ("acima do habitual").
- **Provas:** a última prova face ao recorde pessoal.

Por baixo: o nível (melhor prova e pontos World Aquatics) e, no máximo, 3 sinais de treino.

## Atleta / Época › "Carga: como reage este atleta?"

![Carga por semana](../img/natacao-carga-mobile.jpg)

- **A frase do topo** diz o que costuma acontecer aos tempos quando os km sobem mais de 20 % face às 3
  semanas anteriores (todas com treino).
- **A tabela tem uma linha por semana:** km, tempos face ao habitual e sono.
- **Regressos depois de uma paragem** não contam como subida de carga.
- *Não concluir* risco de lesão.

## Análise › Prova › "Porque correu assim?"

![Análise de prova](../img/mobile-race.webp)

- **Cabeçalho:** o tempo, a etiqueta MP se for recorde pessoal, e a diferença ao MP com data e competição.
- **Correu bem / A melhorar.** Exemplos:
  - "Perdeu 0,72 s na 2.ª metade face ao recorde. Para a próxima: trabalhar a 2.ª metade."
  - "Passou aos 50 m 0,5 s mais rápido que no recorde e perdeu 1,1 s na 2.ª metade: a prova decidiu-se no
    ritmo." Neste caso sugere a passagem do recorde como referência.
- **Reação:** a desta prova e a do MP. Entra em "A melhorar" só se for 0,1 s ou mais lenta.
- **Parciais:** cada parcial com o do MP e a diferença (▲ ▼, e "=" abaixo de 0,1 s). Por baixo, o ritmo de
  prova num número: 2.ª metade menos a 1.ª.
- **Preparação (só o treinador vê):**
  - polimento adequado (redução de 30–65 % do volume), curto ou excessivo;
  - proporção de trabalho rápido (só é alerta se cair para menos de metade);
  - treinos e perfil nas 2 semanas antes;
  - sono, recuperação e ginásio.

## Treino, Atleta e Competição › "Tempos explicados"

Detalhe e limites: [`tempos-explicados.md`](tempos-explicados.md).

- **No treino**, cada tempo da tabela "Tempos" fica azul (**mais rápido do que costuma**), sem cor (**dentro do
  habitual**) ou laranja (**mais lento do que costuma**), e o gráfico "Hoje vs a última vez" compara cada
  repetição com a mesma da última vez. Os motivos não aparecem no treino.
- **No perfil do atleta**:
  - o cartão da semana ("Semana mais lenta do que o costume", com os motivos em etiquetas);
  - a época com uma bola por semana;
  - até 4 frases do que costuma coincidir com os tempos dele.
- **Na competição**, cada prova abre-se em cinco partes: resultado, como chegou, "o treino batia com a prova?",
  parciais e "o que foi diferente do recorde". São só factos lado a lado.
- **Como ler:** um tempo cinzento não precisa de explicação. Um motivo é uma coincidência nos registos do atleta, não
  um diagnóstico. Sem sono registado, há menos motivos.

## O que vê o atleta

![Último treino do atleta](../img/mobile-swimmer.webp)

O atleta vê o mesmo, mas escrito para ele:
- no máximo um ponto forte e um foco ("Foco para a próxima: …");
- comparação só consigo próprio;
- sem crítica do polimento nem da carga;
- o histórico mostra a série principal de cada treino, nunca um "melhor tempo" que mistura distâncias.

## Regras gerais de leitura

- Uma diferença dentro da variação normal do atleta não é sinal (Pyne 2004; Hopkins).
- A carga descreve a semana; não é risco de lesão.
- O polimento vale em média 1–3 %, com grande variação entre atletas; não é uma garantia.
