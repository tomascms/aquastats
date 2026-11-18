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
