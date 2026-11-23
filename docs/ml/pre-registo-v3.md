# Pré-registo ML v3 (2026-11-18, antes de qualquer corrida do modelo)

Spec: `docs/superpowers/specs/2026-11-17-ml-v3-explorador-design.md` §7.2, §7.3, §8, §9, §11. Regras de decisão de base: `docs/ml/experiments.md` §4.5 (inclui §4.5.1 ronda 4 e §4.5.4). Este documento não tem resultados nem números de corridas do modelo: só limiares. Onde o spec deixa aberto, a decisão está na secção 8 como **ruling**, com o custo se estiver errada. Alterações depois do commit: só em subsecção datada, nunca no lugar.

## 1. Gerador 6.0 (congelado para o modelo)

| Item | Valor |
|---|---|
| Ficheiro | `ml/src/aquastats_ml/gerador6.py` |
| SHA-256 | `424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06` (do ficheiro em disco; o SHA válido é o do blob commitado: `git show HEAD:ml/src/aquastats_ml/gerador6.py | sha256sum`, por causa de CRLF) |
| Gamas e bateria R1–R11, D1–D5 | `docs/ml/gerador-6.md`; medição em `docs/ml/gerador-6-realismo.txt` (12/12 linhas passam em 5001–5005) |
| Lista selada de efeitos | só o hash: `docs/ml/sealed-efeitos.sha256` (`3aeba663…39fb`, `efeitos-escondidos.json`); não aberta; só para avaliar o explorador (secção 6) |
| Alterar o gerador | proibido a partir daqui; mudar o SHA invalida este pré-registo e as corridas feitas |

**Limitações de realismo declaradas** (ficam no relatório final, não se corrigem):
- R2, R6, R7 passam **medidos** como em `gerador-6-realismo.txt` (R2 23,4/27,6/31,2/50,7 km; R6 2,77/2,55/2,29/0,33 %; R7 elite 0,77 %, jovens 1,20 %).
- R4: o verão "passa" por artefacto do horizonte de 334 d; verão não verificado.
- R7 "mesma competição" não medido (máx. 3 provas iguais no mesmo dia); R6 patamar masculino 18,5–20 não modelado nem medido.
- Volume nominal acima da banda R2 porque só as reps cronometradas contam na medição; consequência do mecanismo de faltas (níveis 0,6/0,95), a rever no piloto.
- Pressupostos sem fonte (parâmetros 3–5, 8–15, 18; pesos da população) em `gerador-6.md` §4. Conclusões sintéticas valem para o gerador, não para o mundo real.

## 2. Sementes

| Conjunto | Sementes | Uso | Estado |
|---|---|---|---|
| Afinação | 5001–5005 | hiperparâmetros do modelo e desenvolvimento do explorador; pode repetir-se; tudo registado | já usada pelo gerador (R1–R11); livre para o modelo (R15) |
| Desenvolvimento | 5101–5115 | **uma** corrida de decisão por pacote; **uma** avaliação do explorador | 5101 já vista pelo gerador (ronda 2, só estatísticas de gerador, nenhum modelo) |
| Confirmação | 5201–5215 | **uma única vez**, no fim (só previsão e recuperação; o explorador não corre aqui) | intacta |
| Gastas | 2001–2015, 4001–4015, 6201–6215, 7001–7005, 7101–7115, 8001–8015 | experiências anteriores | não reutilizar; a guarda de código das sementes v3 é a Task 5 (aqui só se refere) |

**Células (R17, G1)** — definição para o gerador 6.0, fixada com contagens **só do gerador** em 5001–5005 (`gerador-6-realismo.txt`, secção "Contagens para células"; os limites 20/80 da versão anterior davam células quase vazias, porque o gerador dá centenas de reps com tempo por 28 dias). Cada rep com tempo é classificada pelo historial do atleta **antes** da sua data: **arranque** = < 14 d desde a primeira rep cronometrada; senão, pelas reps cronometradas nos 28 d anteriores: **esparso** < 400; **típico** 400–999; **denso** ≥ 1000. Método: 5 sementes × 100 atletas, contagem por atleta-data, multiplicada por 3 para as 15 sementes de desenvolvimento. **n esperado (15 sementes, reps com tempo)**: horizonte dia (≈ rep) arranque 759 mil, esparso 609 mil, típico 8,11 M, denso 5,60 M; horizonte mês (origem à segunda-feira, reps 28–34 d depois, célula pelo historial na origem) 739 mil, 762 mil, 7,50 M, 4,60 M; **mínimo por célula nos horizontes 609 mil ≥ 200**. Subconjuntos (n esperado por célula arranque/esparso/típico/denso): S2 140 mil/1,8 mil/3,8 mil/**372**; S3 (máximo do índice `rep` entre as reps com tempo da série, H3) 273 mil/41 mil/329 mil/133 mil no horizonte dia e 99 mil/29 mil/167 mil/49 mil no mês, **mínimo 29 mil**; S5 (provas) **0**/2,3 mil/29 mil/11 mil. Mínimo de qualquer subconjunto (exceto S5 em arranque) = 372 ≥ 200. **S5 em arranque = 0 por construção** (o gerador não tem provas nos primeiros 14 d): o pacote 5 só pode cumprir nas outras 3 células, todas têm de cumprir. O gerador não tem sexo, só faixa (11-12, 13, 14-15, elite): o grupo de (f) é a **faixa**, com n mínimo 3,2 M (dia) e 2,9 M (mês), desvio declarado ao "sexo × escalão" de §4.5.

**Avaliação comum:** horizonte **dia**; 4 células; BCa por cluster de atleta, B = 2000, `default_rng(0)`; DM-HLN e fallback como `experiments.md` §4.5. Os critérios de decisão (a)–(d), (g) e a calibração estão **só** definidos na linha seguinte e na secção do pacote 7 (uma única regra); nada de §4.5 se sobrepõe a eles, salvo bootstrap, DM-HLN e fallback. Pela §4.5.1 ronda 4, **só o horizonte dia nas 4 células decide**; rep e outros horizontes são só relatados (salvo pacote 7, onde a cobertura é decidida por horizonte). Referência de cada pacote = **modelo acumulado aceite até ali** (pacote 1: v1.0.1). Unidade de n: **reps com tempo** na célula (e no subconjunto, quando existe).

**"Ganho"** (superioridade): (a) limite superior do IC 95 % BCa de ΔMAPE < 0 e (b) estimativa de ΔMAPE ≤ −0,05 pp, **com (a) e (b) nas mesmas células, em ≥ 3 de 4**; (c) DM-HLN agregado, p < 0,05/8 (Bonferroni da família, secção 7), sinal a favor; (d) CRPS: limite superior do IC 95 % de ΔCRPS < +0,05 pp em ≥ 3/4 células; (g) 0 violações de fuga; **e o guarda de cobertura** abaixo.

**Guarda de cobertura (R16), válido nos pacotes 1–6 e 8 em vez de (e)/(f):** cobertura do intervalo a 80 % no horizonte dia, por célula, sobre as reps do par: cobertura(candidato) ≥ cobertura(acumulado) − 2,0 pp em ≥ 3/4 células **e** cobertura(candidato) ≥ cobertura(v1.0.1) − 3,0 pp em ≥ 3/4 células (teto à deriva acumulada). O erro de amostragem é desprezável com estes n (EP binomial ≈ 0,2 pp com 39 mil reps; menos com os n da secção 2): as margens são de **relevância**, não de ruído: 2 pp = um intervalo anunciado a 80 % que cobre 78 %, abaixo do que o treinador percebe; 3 pp = o limite que (f) já aceita ([77, 83]). **No pacote 7 decidem só a parte relativa de (e) (tolerância de D +0,3 pp em todas as células e redução de D ≥ Y = 0,5 pp em ≥ 3/4 células) e a guarda de cobertura do pacote 7. O (e) com o teto absoluto X = 3,0 pp e o (f) por horizonte × faixa decidem só na confirmação, e só se o pacote 7 foi aceite; senão só se reportam** (G2, R18): o v1.0.1 não passa um KS com n grande e os pacotes 1–5 correm antes da recalibração.

**(e), calibração PIT (R24, H1).** Duas partes. **Teto absoluto**, usado na confirmação se o pacote 7 foi aceite: D = max sobre τ ∈ {0,1; 0,2; …; 0,9} de \|F_PIT(τ) − τ\| **≤ X = 3,0 pp em cada uma das 4 células** (horizonte dia); X = 3,0 pp é, no pior caso, 6 pp na cobertura central de 80 % e igual à largura de (f) (±3 pp). **Ganho do pacote 7, relativo ao acumulado** (o v1 já cumpre o teto: ressalva, os números do v1 em `experiments.md` §505-508, 526-527 — D ≈ 1,4/2,1/1,9/1,4 pp e desvio de fiabilidade 0,4–1,6 pp — vêm do gerador 5 e das células antigas, não do gerador 6): (i) D(candidato) ≤ D(acumulado) + **0,3 pp** em **todas** as células avaliáveis (tolerância); (ii) redução de D de **pelo menos Y = 0,5 pp** em ≥ 3 das 4 células. Tolerância 0,3 pp ≈ 1 erro-padrão binomial com os 39 mil reps da célula mais pequena do v2 (≈ 0,25 pp), para ruído não matar o pacote; Y = 0,5 pp ≈ um terço do desvio típico do v1 e o dobro daquela tolerância, para uma melhoria que o treinador veja (um intervalo a 80 % que passa de 78 % a 78,5 %). O p do KS só se reporta. **Teto de ganho:** se D(acumulado) ≤ Y em ≥ 2 das 4 células, a redução de Y é impossível nelas: o pacote conta **sem ganho** (não há calibração a melhorar).

**Cobertura no pacote 7 e na confirmação: dois critérios distintos.** **Guarda de cobertura do pacote 7** (só no pacote 7, relativa ao acumulado): o erro de cobertura \|cob − 80\| do intervalo a 80 % do candidato não piora mais de **0,3 pp** face ao do acumulado **em nenhuma célula** (arranque/esparso/típico/denso), em cada horizonte do pacote 7 (rep, dia, mês). **(f) na confirmação** (absoluto, como `experiments.md` §4.5): cobertura 80 % ∈ [77, 83] % **por horizonte (rep, dia, mês) × faixa** com n ≥ 200 (n mínimo na secção 2); um horizonte sem nenhum grupo n ≥ 200 falha (§4.5.4); decide só na confirmação e só se o pacote 7 foi aceite.

**Corrida inválida / segunda tentativa (como o v2, `experiments.md` §4.3, §4.5.6):** sem segunda tentativa de uma corrida de decisão. Um bug descoberto depois de ver métricas = corrida inválida registada em `runs.jsonl`, e o pacote conta como **sem ganho**. Só um bug de harness encontrado **antes** de ver qualquer métrica permite repetir, registado.

## 3. Pacotes de previsão (spec §7.2)

Orçamento comum: 1 corrida de decisão em 5101–5115; até 5 corridas de afinação em 5001–5005 **por pacote** (pacote 6: **5 no total** para as 3 variantes, não 5 por sub-componente); nenhuma segunda tentativa (secção 2). Todas as corridas, incluindo as falhadas, ficam registadas.

| # | Hipótese | Métrica de decisão | Critério | Corridas | Regra própria |
|---|---|---|---|---|---|
| 1 | Saída exata por rep no balanço de reserva reduz o erro face a médias da série | ΔMAPE, dia, 4 células (rep só relatado; **desvio de ruling R3 retirado**: segue a §4.5.1) | ganho + guarda; vs v1.0.1 | 5 + 1 | — |
| 2 | Perfil velocidade-resistência individual + interpolação monotónica reduz o erro em tipos de rep nunca nadados | subconjunto S2 = reps cujo **tipo de rep** (estilo × distância da rep) o atleta não tem em nenhuma rep com tempo **estritamente anterior à data da previsão**; ΔMAPE dia | ganho + guarda **no S2**, com n ≥ 200 reps S2 por célula; ≥ 3 de 4 células têm de ser avaliáveis (n ≥ 200) e o critério ≥ 3/4 conta sobre as 4 (célula não avaliável = não cumprida); **mais** NI no total: limite sup. IC < +0,05 pp em ≥ 3/4 células | 5 + 1 | — |
| 3 | Prior por semelhança de perfil e colegas ajudam quando só o atleta não fez a série | subconjunto S3 = reps de uma **série nova para o atleta** (tipo de série = estilo × distância × **máximo do índice `rep` entre as reps com tempo da série** (chave só de avaliação; nunca é input do modelo), sem nenhuma série igual com tempo antes do **início da sessão**) com ≥ 3 colegas (mesmo grupo de treino, param 27) que fizeram esse tipo de série com tempo antes do início da sessão; informação cortada no início da sessão | como pacote 2, no S3 | 5 + 1 | — |
| 4 | Forma multicomponente por tipo de estímulo reduz o erro | ΔMAPE, dia | ganho + guarda | 5 + 1 | — |
| 5 | Provas num só sentido (treino → prova), salto individual e previsão por variação reduzem o erro das provas | subconjunto S5 = reps de prova; ΔMAPE dia | como pacote 2, no S5, com n ≥ 300 reps de prova por célula (R5) | 5 + 1 | — |
| 6 | Três hipóteses: desgaste entre sessões (6a), ginásio antes (6b), turno habitual (6c) | cada hipótese acrescentada ao acumulado e comparada com ele, ΔMAPE dia | cada uma decide **com os critérios de ganho e o guarda, como os pacotes 1–5** (F6); fica só a que tem ganho; Holm das 3 (secção 7) | 1 decisão com as 3 variantes; 5 afinação no total | tem ganho se ≥ 1 das 3 for aceite |
| 7 | Recalibração dos intervalos por horizonte (PIT isotónico + conformal), incl. horizonte de 30 d | ver abaixo | ver abaixo | 5 + 1 | — |
| 8 | Ablações H4 pendentes do v2 (E2, E3, E6, E12) | ablação por componente: ΔMAPE = MAPE(sem) − MAPE(com), dia | componente fica só se estimativa ≥ +0,05 pp em ≥ 3/4 células (IC, DM, Holm só relatados); **depois**, o modelo sem **todos** os que saíram é testado em conjunto: NI (limite sup. IC < +0,05 pp, ≥ 3/4 células) + (d) + guarda; passa = ganho (simplificação). Componente que já não exista no acumulado (ex.: E3 depois do pacote 5) é marcado "não aplicável" **antes** da corrida, por inspeção do que foi aceite, sem métricas | 1 | só corre se o ramo não tiver parado |

**Pacote 7 (calibração).** Horizontes: rep, dia, **mês** = reps de 28 a 34 dias depois da origem, com origem semanal à segunda-feira e informação só até à origem (R21). Ganho = **todos** estes: (e) **ganho relativo ao acumulado** (R24: tolerância 0,3 pp em todas as células, redução de D ≥ Y = 0,5 pp em ≥ 3/4 células, horizonte dia; o p do KS só se reporta); a **guarda de cobertura do pacote 7** (secção 2: erro de cobertura 80 % não piora mais de 0,3 pp em nenhuma célula, horizontes rep, dia, mês); o **teto absoluto** X = 3,0 pp de (e) e o **(f) na confirmação** (banda [77, 83] % por horizonte × faixa) ficam só para a confirmação; (d) sem degradação; MAPE em NI (limite sup. < +0,05 pp, ≥ 3/4 células); (g). Não há teste DM no pacote 7 e não entra na família Holm. Referência: o acumulado. **Se o pacote 7 não correr ou não for aceite** (ramo parado ou critério falhado), o candidato final **não reivindica calibração**: na confirmação (e)/(f) só se reportam e vale o guarda de cobertura contra o v1.0.1 (−3,0 pp); se o pacote 7 foi aceite, (e)/(f) decidem na confirmação. Isto resolve a contradição anterior (G2): a confirmação corre sempre que algum pacote 1–6 foi aceite e não depende do 7.

**Paragem:** cada pacote conta **"com ganho"** se foi aceite uma alteração (pacotes 1–5: o ganho; pacote 6: ≥ 1 das 3; pacote 7: calibração aceite; pacote 8: remoção conjunta aceite) e **"sem ganho"** caso contrário. **2 pacotes seguidos sem ganho, na ordem 1 → 8 (6a/6b/6c contam como um pacote), param o ramo de previsão**; os seguintes não correm. Exemplo: 5 sem ganho e 6 sem ganho → o 7 não corre. Orçamento máximo: 8 corridas de decisão, mais a confirmação. Nenhum pacote pode ser acrescentado nem reordenado.

## 4. Recuperação de parâmetros (mínimos, fixados agora)

**Decide** a corrida em 5101–5115 sobre o modelo final aceite; em 5201–5215 só se **reporta** (F14). Tipo conhecido pelo gerador (owner-like, oposto, nulo, misto). Parâmetros: expoente do perfil (6), constantes de tempo de ganho (3), salto em prova (15), desgaste (9), ginásio (11), só os que o modelo final contém. Atletas nulos esperados: 20 % × 1500 = ≈ 300.

| Teste | Mínimo |
|---|---|
| Spearman (verdade vs recuperado), por parâmetro, todos os atletas | ≥ 0,60 |
| Idem, em **cada estrato** (owner-like, opostos, mistos) | ≥ 0,50 em todos |
| Sinal certo (parâmetros 11 e 15 com \|verdade\| ≥ 0,5 %), atletas **opostos** | ≥ 75 % |
| Tau inversa (param 3): ordem velocidade < resistência com o sentido certo nos atletas com inversão | ≥ 70 % |
| Atletas **nulos**: fração (n ≈ 300) com intervalo a 90 % que exclui 0, por parâmetro | **≤ 14 %** (nominal 10 % + margem binomial: 30 esperados, desvio 5,2, limite ≈ 42 = +2,3 desvios; R10) |
| Atletas nulos: \|estimativa\| mediana ≤ 0,25 × desvio-padrão da verdade nos não-nulos | cumprido |

Falha = qualquer linha incumprida em qualquer estrato (inclui falhar só nos opostos ou nulos). Consequência: o modelo pode seguir como previsão, mas as explicações por atleta (spec §7.4) ficam fora da interface e a falha é reportada.

## 5. Candidato final e confirmação

Ver secção 8 (F18). Resumo: o teste depende do que foi aceite; nada aceite → a confirmação não corre e 5201–5215 não se gastam.

## 6. Explorador (spec §7.3): mínimos, medidos uma vez, com a lista selada aberta só depois

Avaliado à parte; um explorador fraco não bloqueia a versão de previsão (spec §11).

**Protocolo (F15):**
- Desenvolvimento em 5001–5005, com **efeitos de teste escritos pelo construtor, não os selados**; até 10 corridas, registadas.
- Resíduos: do **último modelo aceite antes da confirmação** (acumulado final; se nada foi aceite, do v1.0.1).
- Avaliação **uma vez** em 5101–5115, com os efeitos selados plantados pelo gerador (`efeitos` ≠ None); **só esta avaliação gera dados com efeitos selados** (G4, R25): pacotes, recuperação de parâmetros e confirmação geram-se **sem** efeitos selados (`efeitos=None`). A avaliação corre num **passo isolado**: um script lê o ficheiro selado no caminho externo (pasta externa `aquastats-selado` em Documentos do utilizador, fora do repositório) e devolve só métricas (sensibilidade, FDR, falsas em nulos); o construtor não lê o conteúdo nem o escreve no repositório. Sem segunda tentativa; a lista só se abre depois de os resultados estarem escritos.
- **Corte temporal por semente (R18):** dias 0–59 % do calendário da semente = período de hipótese; **lacuna de 28 dias de calendário** (nenhum dado usado) = esse intervalo, não uma duração de efeito; confirmação = o resto (≥ 28 dias depois do último dia de hipótese, sem sobreposição).
- Correção: Benjamini–Hochberg a q = 0,10 sobre todas as hipóteses testadas no período de confirmação, famílias por escopo (atleta / equipa / sessão). "Descoberta" = confirmada com BH-q ≤ 0,10 e efeito ≥ 0,3 % do tempo (R12).

**Correspondência com a lista selada (R19):** uma descoberta corresponde a um efeito selado se: (i) mesma variável/tipo; (ii) sinal igual; (iii) tamanho estimado dentro de ±50 % do verdadeiro (\|est − verdade\| ≤ 0,5 × \|verdade\|); (iv) âmbito: Jaccard entre os atletas da descoberta e os do efeito ≥ 0,5 (para efeitos de equipa/sessão, entre os atletas das sessões/atletas afetados). Não cumprir → não é acerto.

**Classes (F17, G3, R26):** *verdadeira* = corresponde a um efeito selado (regra R19); *conhecida* = corresponde à **verdade do gerador** (`gerador-6.md`, parâmetros 9, 11, 13 e outros documentados) pela regra R19 aplicada a essa verdade: parâmetro ≠ 0 **nesses** atletas, sinal certo, magnitude dentro de ±50 %, onde magnitude = **efeito médio em % do tempo de rep por atleta** (para mecanismos sem escalar por atleta, como descanso/posição (param 26) e calendário (param 25), a média do efeito sobre as reps do atleta), Jaccard ≥ 0,5 entre os atletas da descoberta e os atletas com parâmetro ≠ 0. **Descoberta que falhe a regra é falsa**, mesmo que a variável exista no catálogo. *Conhecida* não conta como falsa nem como verdadeira (fora do numerador e do denominador); *falsa* = não corresponde a nenhum efeito selado nem à verdade documentada. O parâmetro estar ou não no modelo é irrelevante para a classe.

| Medida | Definição | Mínimo |
|---|---|---|
| Sensibilidade global | efeitos selados com ≥ 1 descoberta que corresponde (R19) / total de efeitos selados | ≥ 60 % |
| Sensibilidade por tipo | cada tipo da lista com ≥ 2 efeitos selados tem ≥ 1 acerto | todos |
| Taxa de falsas descobertas | falsas / (falsas + verdadeiras); conhecidas fora | ≤ 10 % |
| Falsas em nulos | fração de (atleta nulo × variável do catálogo) com descoberta confirmada falsa (n ≥ 1000 pares, margem binomial desprezável) | ≤ 5 % |

## 7. Família Holm/Bonferroni (F2)

- **Testes da família (m = 8), todos DM-HLN agregados sobre as 4 células e 15 sementes:** pacote 1; pacote 2; pacote 3; pacote 4; pacote 5; 6a; 6b; 6c. Os pacotes 7 e 8 **não têm teste DM** e não entram na família.
- Decisões sequenciais: cada teste decide-se com **Bonferroni 0,05/8** no momento (limiar do primeiro passo do Holm; nunca mais permissivo). Dentro do pacote 6, as 3 hipóteses são decididas com Holm das 3 e também com 0,05/8 como teto.
- No fim relata-se o Holm de todos os testes corridos. Em caso de desacordo vale o Bonferroni (mais exigente) para a promoção.
- (a), (b), (d), guarda, (e), (f), (g): condições conjuntas, sem correção adicional. Explorador: BH, família distinta, fora desta.

## 8. Rulings (decisões minhas, a verificar pelo dono)

| # | Decisão | Custo se estiver errada |
|---|---|---|
| R1 | DM-HLN p < 0,05/8 por teste da família (Bonferroni sequencial, m = 8; era 0,05/7) | Pacote real fica de fora; o ramo pára cedo |
| R2 | IC BCa de (a) a 95 % (não ajustado) | Falsos positivos se (c) for fraco; mitigado por (b), (c), pelo guarda e pela confirmação |
| R3 | Horizonte de decisão: dia nas 4 células em todos os pacotes (segue §4.5.1); rep só relatado; pacote 7 também rep e mês para a cobertura | O ganho esperado do pacote 1 no horizonte rep não decide; o pacote 1 pode falhar |
| R4 | Pacotes 2, 3, 5: ganho decidido no subconjunto, total em NI < +0,05 pp | Subconjunto pequeno → "sem ganho" por falta de n |
| R5 | Pacote 5: ≥ 300 reps de prova por célula; subconjuntos S2/S3: n ≥ 200; célula não avaliável = não cumprida | Células arranque/esparso com poucas provas anulam o pacote |
| R6 | Pacotes 6 e 8: 6 decide com (a)–(d)+guarda por hipótese; 8 por ablação pontual + NI conjunto | 6a/6b/6c com efeito pequeno nunca atingem ganho; ficam fora do modelo (perda de efeitos reais pequenos) |
| R8 | Orçamento 5 + 1 por pacote; sem segunda tentativa (v2); bug depois de ver métricas = corrida inválida e pacote sem ganho; bug de harness antes de ver métricas pode repetir, registado | Um bug tardio mata um pacote bom |
| R9 | Recuperação: Spearman ≥ 0,60 global e ≥ 0,50 por estrato | Baixo aceita estimativa fraca; alto retira as explicações |
| R10 | Nulos: ≤ 14 % de intervalos a 90 % que excluem 0 (n ≈ 300; nominal 10 % + 2,3 desvios binomiais) | Margem larga aceita um modelo ligeiramente sobreconfiante nos nulos; estreita falha por ruído |
| R11 | Explorador: sensibilidade ≥ 60 %, FDR ≤ 10 %, falsas em nulos ≤ 5 %, BH q = 0,10 | Alto demais para efeitos pequenos selados; baixo aceita explorador fraco; não bloqueia previsão |
| R12 | Efeito mínimo de descoberta 0,3 % do tempo | Ignora efeitos abaixo do ruído do dia |
| R13 | Paragem: cada pacote com ganho/sem ganho (secção 3); 2 seguidos sem ganho param; 6 tem ganho se ≥ 1 das 3 for aceite | Dois falhanços seguidos de ganho real param o ramo antes do pacote 7 (sem recalibração) |
| R14 | Referência = acumulado aceite (spec §11); confirmação compara o acumulado final com o v1.0.1 | Ganhos pequenos empilhados podem somar-se sem ganho global; a confirmação capta-o |
| R15 | Afinação 5001–5005 reutilizável para o modelo apesar de usada pelo gerador | Afinar o modelo ao gerador (Goodhart); desenvolvimento e confirmação ficam independentes |
| R16 | Guarda de cobertura: ≥ −2,0 pp vs acumulado e ≥ −3,0 pp vs v1.0.1 em ≥ 3/4 células (horizonte dia, reps do par); margens de **relevância** (EP ≈ 0,2 pp com 39 mil reps, ruído desprezável), não de ruído | Larga deixa piorar a calibração em até 3 pp antes do pacote 7; estreita rejeita pacotes úteis |
| R17 | Células por historial anterior à rep: arranque < 14 d; esparso < 400 reps em 28 d; típico 400–999; denso ≥ 1000 (contagem só do gerador, 5001–5005; n por célula na secção 2) | Limites não alinhados com o v2; mudar só por emenda datada antes de correr |
| R18 | Pacote 7: decidem só o (e) relativo (tolerância 0,3 pp, redução de D ≥ Y = 0,5 pp em ≥ 3/4 células) e a guarda de cobertura do pacote 7; (e) com teto X = 3,0 pp e (f) por horizonte × faixa decidem só na confirmação, se o 7 foi aceite; senão só reportados (G2); corte temporal do explorador 59 %/28 d de lacuna/resto | Candidato sem pacote 7 aceite não reivindica calibração; o guarda de −3 pp limita o dano; corte curto/longo reduz a potência |
| R19 | Correspondência selada: tipo igual, sinal igual, tamanho ±50 %, Jaccard ≥ 0,5 | Apertada subestima a sensibilidade; larga aceita acertos por acaso |
| R20 | Pacote 8: E-componentes inexistentes marcados "não aplicável" antes da corrida; remoção conjunta em NI | Componente pode ficar "mal marcado"; efeito só administrativo |
| R21 | Horizonte mês = reps 28–34 d depois da origem semanal à segunda-feira; informação só até à origem | Pode não haver n ≥ 200 por grupo → pacote 7 falha (§4.5.4) |
| R22 | Confirmação: superioridade (a)–(d), (g) + guarda **na união dos subconjuntos dos pacotes aceites** (S2, S3, S5, com os mesmos critérios e n do desenvolvimento) **mais NI no total**; pacotes de total (1, 4, 6) aceites → superioridade no total; (e)/(f) absolutos só se o 7 foi aceite; só 7/8 → NI + (d), (g), guarda; nada aceite → não corre, 5201–5215 intactas, registado | A união pode ter n pequeno por célula; exigir o total para pacotes de subconjunto seria injusto (v2 usou NI) |
| R23 | Recuperação decide em 5101–5115; 5201–5215 só reporta | Uma falha só vista na confirmação não retira nada, só aviso |
| R24 | (e): teto absoluto D ≤ X = 3,0 pp (só na confirmação) + ganho do pacote 7 relativo ao acumulado: tolerância 0,3 pp em todas as células e redução de D ≥ Y = 0,5 pp em ≥ 3/4; sem margem para ganhar (D(acum) ≤ Y em ≥ 2 células) = sem ganho; KS só reportado | Y alto: pacote 7 raramente aceite (o ramo conta um "sem ganho"); Y baixo: aceita ruído; tolerância estreita mata o pacote por ruído |
| R25 | Pacotes, recuperação e confirmação sem efeitos selados (`efeitos=None`); explorador avaliado uma vez em 5101–5115 num passo isolado que só devolve métricas | Efeitos selados só existem no teste do explorador; o modelo de previsão nunca os vê |
| R26 | Classe "conhecida" só se cumprir a regra R19 contra a verdade do gerador; senão falsa | Estreita aumenta as falsas aparentes e pressiona o FDR; larga esconde falsas |

**Confirmação (F18, G2, H2):** uma única vez em 5201–5215, só se algum pacote foi aceite, depois dos pacotes e do explorador fechados (o explorador não corre aqui; dados sem efeitos selados, R25): o acumulado final contra o v1.0.1. Pacotes aceites de total (1, 4, 6): superioridade (a)–(d), (g) + guarda no total. Pacotes aceites de subconjunto (2, 3, 5): superioridade nos subconjuntos (união dos S dos pacotes aceites, mesmos critérios e n) **mais** NI no total. Se foi aceite o pacote 7: (e) teto D ≤ 3,0 pp por célula e (f) banda [77, 83] % decidem; senão só se reportam (candidato sem calibração reivindicada). Se só 7 e/ou 8 foram aceites: NI de MAPE + (d), (g), guarda, e (e)/(f) se o 7 foi aceite. Relatado passe ou não; sem segunda corrida. Nada aceite → não corre, 5201–5215 não se gastam, regista-se. Sem passe → o produto fica com o `atual`.

## Adenda A1 (ponte v1.0.1, antes de qualquer corrida do v1 sobre o gerador 6) — 2026-11-18

Escrita e commitada **antes** de qualquer corrida do v1.0.1 sobre dados do gerador 6.0. Origem: rulings P1–P5 da Task 6a (`.superpowers/sdd/2026-11-18-ml-v3-explorador/task-6a-rulings.md`). Princípio: a referência é o v1.0.1 mais forte que for razoável e honesto; recebe tudo o que o site regista e o gerador produz como observável, desde que causal. Ponte: `ml/src/aquastats_ml/export6.py` (gerador → `Dataset`) e `apps/web/scripts/ml-v1-gerador6.ts` (v1.0.1 → CSV do harness). Não muda nenhum limiar das secções 2–8.

**Mapeamento comum às 4 configurações:**
- **Provas (P1):** só em `Dataset.races` (E3 como no v1.0.1). Não são TimeLogs de treino e não têm previsão no `mlTables`. Os pacotes 1–4 e 6–8 avaliam só as reps de treino com tempo (−0,28 % do n da secção 2; o mínimo por célula continua muito acima de 200). O caminho do S5 (pacote 5) decide-se na Task 9. As células R17 contam o historial com todas as reps com tempo do gerador (treino e provas), como nas contagens da secção 2.
- **Turno (P3):** `shift` = turno (manhã → `morning`, tarde → `afternoon`).
- **Grupo e sexo (P4):** `AthleteInfo.group` = grupo de treino do gerador (param 27). O sexo não se passa (o gerador não o tem); o campo é opcional no v1 (prior do motor = média M/F; o crescimento por idade usa a curva F por omissão).
- **Descanso (P5):** a `saida` e o `descanso` realizados nunca se passam. O gerador tem um descanso **planeado** por série (param 26): alvo ∈ {5, 10, 15, 20} s em Z1/Z2 e {30, 40, 50, 60} s em Z3, sorteado ao planear a série, antes do ruído U[0; 3] s de cada rep. Recupera-se exatamente do CSV (alvo = 5·⌊descanso/5⌋ em Z1/Z2 e 10·⌊descanso/10⌋ em Z3). No v1, o descanso de uma rep é ciclo − tempo nadado (`fatigue.ts`). Por isso, o alvo passa como ciclo planeado do segmento: `sendOffSeconds` = ritmo + alvo, arredondado à grelha do site (múltiplo de 5 s em [30; 600], `send-off.ts`). Ritmo = média do tempo do atleta na mesma distância × estilo × piscina nos dias **anteriores** (causal: o próprio dia fica de fora). Sem historial dessa combinação, a série fica `noSendOff` (descanso nulo, o valor por omissão do v1).
- **Não passados:**
  - ginásio: o termo do dia do v1 só entra com sono registado, que o gerador não tem, e o `ginasio_depois` não tem efeito no gerador;
  - `fato`, estilo principal, `truth` e `athleteTypes`.
- **Limitação:** o gerador não devolve as reps sem tempo. Assim, as reps sem tempo no fim de uma série e as séries sem nenhuma rep com tempo perdem-se. `segment.reps` = maior índice `rep` com tempo, e as falhas no meio da série contam como metros nadados.

**4 configurações (P2 × P4):**

| Nome | Intensidade das reps de treino | `dateOfBirth` |
|---|---|---|
| `zona-dn` | (i) Z1 → A1, Z2 → A2, Z3 → A3 | derivado da faixa |
| `zona` | (i) | sem |
| `max-dn` | (ii) todas → MAX | derivado da faixa |
| `max` | (ii) | sem |

`dateOfBirth` derivado: o atleta tem a idade do meio da faixa na data da 1.ª sessão (11-12 → 12,0; 13 → 13,5; 14-15 → 15,0; elite → 19,0 anos). A data é a 1.ª sessão − round(idade × 365,25) dias. É determinístico.

**Regra de seleção:**
- Corre-se o v1.0.1 nas 4 configurações, só em tune5 (5001–5005): só o preditor v1.0.1, nos horizontes rep e dia. Cada corrida fica registada em `runs.jsonl`.
- A referência v1.0.1 de todos os pacotes e da confirmação é a configuração com o **menor MAPE do v1 no horizonte dia, agregado sobre todas as reps de treino com tempo das 5 sementes**. O fallback é o da secção 2: uma rep sem previsão do v1 conta com o erro do fallback.
- Empate: se `zona-dn` ficar a menos de 0,01 pp da melhor, fica `zona-dn`.
- dev5 e confirm5 não entram na seleção. As 4 configurações são relatadas.

**Limitação a declarar no relatório final, seja qual for a seleção:** no gerador 6.0 o ritmo não depende da zona, e os ganhos de perfil velocidade-resistência (pacotes 2 e 4) leem-se com isso em mente.

## Adenda A2 (v3.0 final, antes de qualquer corrida com a entrada do site) — 2026-11-18

Escrita e commitada **antes** de qualquer cálculo com a entrada do site: nem paridade, nem golden, nem relato. Decisão do dono (Task 13, opção B): o v3.0 final usa como descanso planeado o que o site tem. O ramo de previsão parou pela R13 (runs.jsonl l.83). v3.0 = v1.0.1 `max-dn` (Adenda A1) + pacote 1 (aceite em dev5, l.67). Os pacotes 2 e 3 não entram. Não muda nenhum limiar das secções 2–8.

- **(i) Definição.** Descanso planeado da rep = max(0, `sendOffSeconds` − ritmo causal do atleta). Ritmo causal = tempo médio do próprio atleta nas reps com tempo de dias estritamente anteriores, com a mesma distância × estilo × curso (piscina). Não há arredondamento à grelha.
  - Sem ciclo (`noSendOff` / `sendOffSeconds` nulo), ou sem nenhuma rep anterior desse tipo → descanso desconhecido. Essa rep não leva correção do pacote 1 e não ensina β, nem ao atleta nem à equipa. O resultado nela é igual ao do v1.0.1.
  - R = 60 s e λ = 100 ficam fixos, como aceites. Não se reafina nada e não há corrida dev5 (o dev5 do pacote 1 já foi gasto, l.67).
  - Escolhas declaradas. O pacote 1 usa o descanso por série, igual em todas as reps (D_k = k·max(0, 1 − descanso/R)). Por isso usa o ciclo do segmento da série, tal como o v1 o recebe: `TrainingRep.restSeconds` (`sendOffFor`), nulo com `noSendOff`. Na ponte é sempre o `segment.sendOffSeconds` (`g6-bridge.test.ts`). Usa também o ritmo do tipo da série: as reps de uma série têm o mesmo atleta, dia e tipo. Se o site tiver ciclos diferentes dentro de uma série (`details`, `bands`), cada rep usa o seu ciclo na mesma fórmula. É uma aproximação, porque o pacote 1 foi desenhado com o descanso por série.
  - "Reps com tempo" = todos os TimeLogs com tempo do atleta, plausíveis ou não (os que o v1 vê em `TeamData.rows`). β aprende-se, como no `v3_model.py`, só das reps plausíveis com previsão dia do v1 (as reps do `mlTables`). A posição é k = `repNumber` − 1 (= `rep` − 1 do gerador).
  - Só no horizonte dia. Nos outros horizontes o v3.0 devolve a previsão do v1.0.1 sem alteração (o horizonte rep é desvio registado, l.75).
- **(ii) Razão.** O site só regista o ciclo de saída (`RepDetail.sendOffSeconds` e `SetSegment.sendOffSeconds`, `apps/web/src/lib/types.ts:78` e `:100`; `TrainingRep.restSeconds`, `training-context.ts:155`). Não regista o descanso planeado. O dev5 aceitou o pacote 1 com o alvo exato do gerador (param 26, l.67). Por isso a confirmação testa uma variante mais ruidosa do modelo aceite, decidida pelo dono antes de correr.
  - Contagem só da entrada, sem modelo, feita no Passo 0 da Task 13 antes desta adenda (semente 5001, a partir do `_g6.csv` e do `export6.ciclo`). Na ponte, o descanso do site = alvo + o erro do arredondamento do ciclo à grelha de 5 s, em [−2,5; 2,5] s. É desconhecido nas séries `noSendOff` (1,9 % das reps).
- **(iii) Paridade Python/TS.** Os dois lados são `ml/src/aquastats_ml/v3_model.py` e `apps/web/src/lib/ml/v3.ts`. No Python, a entrada do site calcula-se dos dados exportados da ponte, nunca do `descanso` do `_g6.csv`.
  - Tolerância: max |Δ| ≤ 1e-6 s em mean, lo e hi por rep. Os dois lados calculam em float64; só a ordem das somas pode diferir.
  - Verifica-se num golden de 3 atletas da semente tune5 5001 (teste da CI web) e na semente 5001 inteira (registo `kind: "paridade"` em runs.jsonl).
  - Acima da tolerância, pára e não se alarga a tolerância.
- **(iv) Confirmação (R22).** Avalia este v3.0: superioridade no total contra o v1.0.1 `max-dn` (o pacote 1 é de total, l.83). Os critérios (a)–(d), (g) e a guarda ficam inalterados.
- **Relato (só informativo, não decide nada).** Na mesma corrida de tune5 (5001–5005): ΔMAPE dia e cobertura a 80 % por célula do v3.0, contra o v1.0.1 `max-dn` e contra o pacote 1 com o alvo exato (l.65). Fica registado com `kind: "relato"`.

## Adenda A3 (explorador: plantação selada, vocabulário, correspondência e bins, antes de qualquer código do explorador) — 2026-11-18

Escrita e commitada **antes** de qualquer código, dado ou corrida do explorador. São as decisões do controlador sobre as perguntas Q1–Q6 da Task 14 (`.superpowers/sdd/2026-11-18-ml-v3-explorador/task-14-rulings.md`). Não muda nenhum mínimo da secção 6: R11, R12, R18, R19 e R26 mantêm-se. Esta adenda concretiza-os e regista um desvio.

- **(i) Desvio à l.90 (plantação).** A l.90 diz "plantados pelo gerador (`efeitos` ≠ None)", mas a lista selada é livre: sinal, tamanho, atletas afetados e forma funcional, escrita antes do gerador. A API `efeitos={coluna: amp}` do `gerador6.generate` não exprime essa lista: o sinal sai U[-1, 1] por atleta, não há subconjuntos de atletas, e não há colunas para o dia da semana nem para interações. Por isso a plantação é feita por um módulo do **plantador**, um agente isolado que nunca vê o código do explorador. O módulo atua sobre a saída de `gerador6.generate(semente, 100, efeitos=None, dias=334)`. O script `ml/scripts/avaliar_explorador_selado.py` substitui `gerador6.generate` em processo: chama o original e aplica `plantar`. `gerador6.py`, `export6.py` e `ml-v1-gerador6.ts` ficam intactos. Tudo o resto da l.90 mantém-se: passo isolado, só métricas agregadas, uma vez, sem segunda tentativa.
- **(ii) Interface do módulo.** O caminho é fixo: `C:\Users\tcmso\Documents\aquastats-selado\plantar_selado.py`, fora do repositório e nunca commitado. O construtor nunca o abre. O script carrega-o por caminho (`importlib.util.spec_from_file_location`).
  - `carregar(caminho_json: str) -> verdade`: objeto opaco.
  - `plantar(df, verdade, semente: int) -> df`: `df` é a saída de `gerador6.generate` (colunas `gerador6.COLUNAS`; `data` como `datetime.date`; `atleta` inteiro 0–99; `turno` manha/tarde; `curso` PC/PL; `attrs["verdade"]` = a verdade do gerador, um dict de listas por atleta com `tipo` e `grupo`, entre outros). Devolve o mesmo df: mesmas linhas, mesma ordem, mesmas colunas e `attrs` intactos. Só muda `tempo`, multiplicativamente, `tempo *= 1 + Σ efeito%/100`. É determinístico dada a semente. Pode tocar qualquer linha, incluindo as provas.
  - `verdade_selada(df, verdade, semente: int) -> list[dict]`: aqui `df` são **só as reps que o explorador analisa no período de confirmação** da semente, ou seja, as linhas de treino do df plantado com data ≥ início da confirmação (iv) que estão nas reps plausíveis da ponte. Tem as mesmas colunas e `attrs["verdade"]`. Devolve um dict por efeito selado:
    - `id`: estável entre sementes;
    - `tipo`: texto, só para a sensibilidade por tipo;
    - `variavel`: do vocabulário (iii);
    - `ambito`: atleta, equipa ou sessao;
    - `sinal`: +1/−1, só informativo;
    - `atletas`: set de `atleta` inteiros dessa semente;
    - `tamanho`: {atleta: efeito médio em % do tempo de rep sobre as reps afetadas do atleta nesse `df`}.
  - `nao_plantaveis(verdade) -> int`: número de efeitos com `variavel == "fora_do_catalogo"`.
- **(iii) Vocabulário fixo, partilhado entre o plantador e o explorador.** A coluna do gerador indicada é a que o plantador pode usar. Cada entrada traz o campo do site de onde o explorador tira a variável.
  - `descanso`: descanso entre reps. No gerador, coluna `descanso`. No explorador, o descanso planeado do site, max(0, `sendOffSeconds` − ritmo causal) (Adenda A2, `v3_model.site_rest`).
  - `posicao`: `rep` (`TimeLog.repNumber`).
  - `dia_semana`: dia da semana de `data` (`Workout.date`).
  - `turno`: `turno` (`Workout.shift`).
  - `treino_anterior`: o atleta teve outra sessão de treino no mesmo dia num turno anterior (manhã antes de tarde) (`Workout` do atleta na mesma data).
  - `ginasio_antes` / `ginasio_depois`: as colunas do mesmo nome. No site, `WellnessEntry.gym` do dia, com antes/depois como registado pelo atleta.
  - `dias_desde_prova`: dias desde a última data com provas da equipa, estritamente anterior (`RaceResult.date`). No gerador, as linhas `serie_prova`.
  - `fase`: fase do plano da equipa (`SeasonPlan.macros`). No gerador6 deriva-se das provas A (`gerador6.A_DATAS`): taper = 0–14 d antes de uma prova A; pre = 15–35 d antes; senão geral de setembro a novembro e especifica nos outros meses.
  - `curso`: `curso` (`Workout.course`).
  - `material`: `SetSegment.gear`. No gerador6 é sempre [].
  - `grupo`: `attrs["verdade"]["grupo"]` (`AthleteInfo.group`).
  - `erros_colegas`: resíduo médio dos outros atletas na mesma sessão da equipa (data × turno), com ≥ 3 colegas.
  - Uma interação escreve-se `"a×b"`, com os nomes por ordem alfabética. Uma variável fora do vocabulário escreve-se `"fora_do_catalogo"`.
  - O catálogo analisa resíduos depois do facto (não é um preditor). Por isso usa valores realizados do próprio dia, incluindo os erros dos colegas. Não há campo de motivo de pausa.
- **(iv) Corte temporal (R18), concretizado por semente.** O primeiro dia é a data mínima das reps da semente e D é o número de dias de calendário até à data máxima. Seja n_h = ⌊0,59 · D⌋.
  - Hipótese: dias 0 … n_h − 1. Lacuna: n_h … n_h + 27 (28 dias, sem dados usados). Confirmação: dias ≥ n_h + 28.
  - No gerador6 (D = 334, 2025-09-01 a 2026-07-31) fica: hipótese 2025-09-01 a 2026-03-16; lacuna 2026-03-17 a 2026-04-13; confirmação 2026-04-14 a 2026-07-31.
- **(v) Explorador (elementos fixos).**
  - Resíduo por rep = 100 · (tempo / μ − 1) em % do tempo. μ é a média do v3.0 no horizonte dia (Adenda A2, entrada do site), sobre as reps plausíveis da ponte (só treino; as provas não são TimeLogs).
  - Cada semente é uma equipa e explora-se à parte.
  - Uma hipótese é (âmbito, unidade, variável, nível) com o contraste do resíduo nível − resto. As variáveis binárias testam um só nível: tarde, sim, sim, PC.
  - As famílias do BH são três:
    - **atleta**: por atleta, as variáveis que variam dentro do atleta (todas as testadas menos `grupo`), mais o viés do atleta sem variável;
    - **equipa**: por semente, as variáveis que variam entre atletas dentro de uma sessão (`descanso`, `posicao`, `treino_anterior`, `ginasio_antes`, `erros_colegas`, `grupo`) e as interações `a×b` entre variáveis que variam dentro do atleta, com uma unidade por atleta;
    - **sessao**: por semente, as variáveis da sessão da equipa (`dia_semana`, `turno`, `dias_desde_prova`, `fase`, `curso`), com uma unidade por sessão da equipa.
  - As hipóteses saem do período de hipótese com estado **hipotese**. Na confirmação, cada uma tem um teste unilateral no sinal da hipótese. O BH a q = 0,10 aplica-se por família, sobre todas as hipóteses levadas à confirmação.
  - **Descoberta** = q ≤ 0,10 e |tamanho_est| ≥ 0,3 % com o mesmo sinal (R12). Senão fica **hipotese**. O viés de atleta confirmado com os mesmos critérios fica **sem_explicacao**.
  - Numa semente, as descobertas de âmbito atleta com a mesma (variável, nível, sinal) formam **uma** descoberta: os atletas são a união e o tamanho_est é a média dos contrastes por atleta. No FDR, uma descoberta conta uma vez.
  - Fica livre para o desenvolvimento em 5001–5005 (≤ 10 corridas registadas): estatísticas de teste, contagens mínimas e a regra que leva hipóteses à confirmação. Fica congelado pelo commit antes da avaliação selada, e o registo leva os SHA-256.
- **(vi) Bins (Q3)**, fixos agora, sem olhar para dados selados. Intervalos [a; b):
  - `descanso`, em s: [0; 7,5), [7,5; 12,5), [12,5; 17,5), [17,5; 25), [25; 45), ≥ 45. Sem ciclo ou ritmo → fora do teste.
  - `posicao`: 1, 2, 3, 4–5, ≥ 6.
  - `dias_desde_prova`: 1–3, 4–7, 8–14, 15–28, ≥ 29. Sem prova anterior → fora.
  - `erros_colegas`, em %: < −0,5; [−0,5; 0,5]; > 0,5.
  - `dia_semana`: 7 níveis. `fase`: 4 níveis. `grupo`: 4 níveis.
- **(vii) Tamanho (Q3) e correspondência (R19, Q2), por semente.**
  - tamanho_est = média, sobre os atletas da descoberta, do contraste do resíduo do atleta no período de confirmação (nível − resto). Nas interações é a diferença de diferenças. Em `grupo`, a média dos atletas do grupo − a dos outros.
  - Uma descoberta D corresponde ao efeito selado e da mesma semente se:
    - `variavel` for igual;
    - E_s = {a ∈ `atletas` : `tamanho[a]` ≠ 0, com o sinal de D} for não vazio, com Jaccard(atletas de D, E_s) ≥ 0,5;
    - v = média de `tamanho` sobre D ∩ E_s for não vazia;
    - sinal(tamanho_est) = sinal de D e |tamanho_est − v| ≤ 0,5 · |v|.
- **(viii) Conhecida (Q4, R26).** A verdade do gerador são termos por rep em % do tempo da rep. Calculam-se por regeneração contrafactual com as funções do `gerador6` sem as editar: 100 · ((tempo − viés)/(tempo_cf − viés) − 1), com o mesmo RNG.
  - e9: `desgaste_amp` = 0. e11: `ginasio_ef` = 0. e13: `fora_turno_ef` = 0. e26: `wprime` = ∞. e27: tabela da série nova = 0.
  - e25 = −3 nas reps em PC (base × 0,97, `gerador6.py:191`), senão 0.
  - Mapa: treino_anterior ← e9; ginasio_antes ← e11; turno ← e13; descanso e posicao ← e26; grupo ← e27; curso e fase ← e25. `material`, `dia_semana`, `dias_desde_prova` e `erros_colegas` não têm verdade do gerador. Numa interação usa-se a soma dos termos das duas variáveis.
  - A verdade por atleta é o contraste de tamanho_est sobre esses termos, nas mesmas reps e bins. "Parâmetro ≠ 0" quer dizer |contraste| > 1e-9. Aplica-se depois a regra (vii) com esses atletas.
  - Classes por prioridade: verdadeira (corresponde a um efeito selado) > conhecida > falsa.
- **(ix) Medidas (Q5, Q6).**
  - Sensibilidade global: um efeito (`id`) conta como acerto se houver ≥ 1 descoberta correspondente em pelo menos uma semente. O denominador são todos os efeitos selados, incluindo os não plantáveis (texto literal). À parte, e só informativas: `nao_plantaveis`, a sensibilidade sem eles e a fração de pares (efeito × semente) com acerto.
  - Por tipo: todos os `tipo` com ≥ 2 efeitos têm ≥ 1 acerto. Responde-se sim/não e dá-se o número desses tipos.
  - FDR = falsas / (falsas + verdadeiras), somadas nas 15 sementes.
  - Falsas em nulos: os pares são atleta com `tipo == "nulo"` × variável testada. Variável testada = do conjunto (x) com ≥ 2 níveis no período de confirmação da semente. Um par é falso se uma descoberta falsa com essa variável (ou uma interação que a contenha) incluir o atleta. A taxa é pares falsos / pares, com n ≥ 1000 e o mínimo ≤ 5 %.
  - O script só escreve estes agregados e as contagens verdadeiras/falsas/conhecidas (em runs.jsonl, `kind: "explorador-selado"`). Não escreve nomes, tamanhos, atletas nem resultados por efeito.
- **(x) Conjunto testado e limites conhecidos.**
  - Testam-se: descanso, posicao, dia_semana, turno, treino_anterior, ginasio_antes, dias_desde_prova, fase, curso, grupo, erros_colegas e as interações (só âmbito equipa, sem `grupo`).
  - Ficam fora: `material` (sempre [] no gerador6) e `ginasio_depois` (sem efeito no gerador6), por decisão do controlador (Q4). Um efeito selado nestas variáveis, em `fora_do_catalogo` ou numa interação com `grupo` conta como não encontrado.
  - No gerador6 a confirmação é toda em PL (PC só de outubro a fevereiro). Efeitos em `curso` não se podem confirmar e contam como não encontrados. O mesmo vale para o nível geral de `fase`.
- **(xi) Regra do SHA.** Antes de qualquer registo ou geração, o script confere o SHA-256 do JSON selado contra `docs/ml/sealed-efeitos.sha256` e o SHA-256 do módulo contra o valor dado pelo controlador (`--sha-modulo`). Se algum não bater, sai com código 1 sem correr nem registar.
  - Depois aplica a guarda "uma vez" (`check_dev_once("explorador-selado", 5101–5115)`). Escreve a linha `inicio` com os SHA-256 do código commitado e no fim `feito` ou `aborted`. Se abortar, regista só o tipo do erro.
  - Os dados vão para `.local/ml/g6-selado/` (git-ignorado), nunca para `.local/ml/g6/`.

## Adenda A3.1 (explorador: `ginasio_depois` entra no conjunto testado, antes de qualquer corrida nova) — 2026-11-19

Escrita e commitada antes da corrida dev 4 e da avaliação selada, por decisão do controlador na ronda de correções 1 da Task 14 (`.superpowers/sdd/2026-11-18-ml-v3-explorador/task-14-fix1.md`). Não muda nenhum mínimo da secção 6.

- **Motivo.** A decisão Q4 excluiu `ginasio_depois` com uma premissa errada (que a coluna não varia). No gerador6 a coluna varia: em tune5, cerca de 25 % das reps têm `ginasio_depois` verdadeiro. A decisão foi tomada sem conhecer a lista selada.
- **(x) passa a ser:**
  - Testam-se: descanso, posicao, dia_semana, turno, treino_anterior, ginasio_antes, **ginasio_depois**, dias_desde_prova, fase, curso, grupo, erros_colegas e as interações (só âmbito equipa, sem `grupo`).
  - `ginasio_depois` entra se tiver ≥ 2 níveis nos dados. É tratado como `ginasio_antes`: binária com o nível sim, nas famílias atleta e equipa e nas interações.
  - Não tem verdade do gerador (não entra no mapa de (viii)), tal como `material`, `dia_semana`, `dias_desde_prova` e `erros_colegas`. Uma descoberta nela só pode ser verdadeira ou falsa.
  - `material` continua fora porque é constante no gerador6 (sempre []). Um efeito selado em `material`, em `fora_do_catalogo` ou numa interação com `grupo` conta como não encontrado.
- **Clarificação de (viii).** Numa interação, "a soma dos termos das duas variáveis" é a soma dos termos **distintos**. Em `descanso×posicao`, as duas variáveis dão e26, e conta-se e26 uma vez, não 2·e26. O mesmo vale para `curso×fase` (e25).

## Adenda A4 (a recuperação de parâmetros da secção 4 não foi corrida) — 2026-11-20

Registo, na revisão final do ramo de 2026-11-20. Não muda nenhum limiar das secções 2–8.

- **Omissão.** A secção 4 pré-registou uma corrida de recuperação de parâmetros em dev5 sobre o modelo final aceite. Não foi corrida. Nenhuma linha de `runs.jsonl`, nenhum relatório nem nenhuma adenda anterior a menciona; a omissão só foi encontrada nesta revisão.
- **Consequência (a da secção 4, por defeito).** Sem a corrida, as explicações por atleta (spec §7.4) ficam fora da interface. É o que já acontece: o site não mostra parâmetros por atleta.
- **Condição futura.** Qualquer interface que mostre parâmetros por atleta (por exemplo o β do pacote 1) tem primeiro de correr a secção 4 em dev5, exatamente como pré-registada, e registá-la em `docs/ml/runs.jsonl`.
