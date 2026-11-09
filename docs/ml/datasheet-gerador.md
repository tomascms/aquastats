# Datasheet do gerador sintético (4.0)

Formato de Gebru et al. (2021), *Datasheets for Datasets*. Gerador: `apps/web/src/lib/ml/synthetic.ts`
(`GENERATOR_VERSION = "4.0"`). Especificação: `docs/natacao/gerador.md`. Cada corrida do harness com `--save` acrescenta
uma linha a `docs/ml/runs.jsonl` com o commit, o SHA-256 do gerador, as sementes e a versão de Node.

## 1. Motivação

- **Para quê**: validar métodos de previsão de tempos de natação sem dados reais suficientes (base de produção com
  poucos tempos). Nunca treina nem é misturado com dados reais: todos os ids começam por `syn-` e o conjunto traz
  `kind: "synthetic"`.
- **Quem o criou e com que fim**: o projeto Aquastats, para o harness de ML local (`docs/ml/harness.md`). Não entra no CI.

## 2. Composição

- Cada instância é uma equipa: atletas (data de nascimento, sexo, grupo, estilo principal), treinos com séries e reps,
  tempos de rep, bem-estar (sono, ginásio, recuperação) e tempos de prova. Só campos que os formulários do site pedem.
- Cenários base `arranque`, `esparso`, `tipico`, `denso`; regimes `multiano`, `regresso-*`. Variantes por nível de dados
  (`completos`, `em-falta`), metros (`baixo`, `base`, `alto`) e contexto (`nenhum`, `basico`, `carga`, `bem-estar`).
- Sem dados pessoais: nomes e datas são gerados.

## 3. Processo de recolha (geração)

Determinístico dado (cenário, variante, semente), via `createRng`. Origem de cada parâmetro:

| Parâmetro (`synthetic.ts`) | Fonte |
|---|---|
| `LEVELS`, `LEVEL_POINTS`, `LEVEL_AGE` | `docs/natacao/referencias.md` §1.6 (tabela para o gerador); ver `docs/natacao/gerador.md` |
| `LCM_FREE_BASE` (recordes mundiais 2026) | `docs/natacao/referencias.md` §1.1 |
| `PEAK_GAIN` = 2,5 % (taper + fato) | `docs/natacao/gerador.md` (Atleta); intervalo 0,5–1,5 % do fato: pressuposto, `docs/auditoria/pesquisa.md` |
| `KEY_EVENT` (100/200/400 m por especialidade) | `docs/natacao/gerador.md` (Atleta) |
| Lei de potência por troços (≤ 100 m, > 100 m), velocidade crítica | `docs/natacao/gerador.md`; forma funcional: pressuposto |
| Reserva anaeróbia W′ e recuperação (8–50 m, 30–240 s) | `docs/natacao/gerador.md` (v3); valores: pressuposto |
| Fitness–fadiga–"sensação de água" (impulso-resposta), memória muscular | `docs/natacao/gerador.md` (Época e treino); constantes: pressuposto |
| Choque diário AR(1), choque de sessão | pressuposto |
| Ruído Student-t (4–6 gl), erro de cronometragem, 4 tipos de erro de digitação | pressuposto (`docs/ml/experiments.md` §2.6) |
| Pausas (Natal, Páscoa, agosto), regresso progressivo, lesões e doenças | `docs/natacao/gerador.md` (Época e treino) |
| Dados em falta informativos (séries de ritmo cronometradas mais que as aeróbias) | `docs/natacao/gerador.md`; taxas: pressuposto |
| Efeitos de contexto (ginásio, sono, hora) com sinal e atraso individuais; ~1 em 5 atleta atípico | pressuposto |
| Progressão por idade (curva saturante por sexo) | `docs/natacao/gerador.md`; `docs/auditoria/pesquisa.md` |
| `SESSION_LOAD`, calendário `A_WEEKS`/`B_WEEKS` | calibrado no próprio gerador (pressuposto) |

## 4. Usos

- **Apropriados**: comparar previsores sob as regras do protocolo (`docs/ml/protocolo.md`), testes de propriedades e de
  fuga, estudos de sensibilidade.
- **Não apropriados**: estimar o MAPE que o treinador verá; ajustar o modelo de produção a parâmetros do gerador;
  qualquer decisão com sementes gastas.

## 5. Limitações

- Todos os efeitos são o que o autor do gerador pensou; dados reais podem ter outras estruturas.
- Valores marcados "pressuposto" não têm fonte externa.
- Sementes gastas (recusadas por código em `src/lib/ml/runs.ts`): 2001–2015 (fadiga), 4001–4015 (confirmação v1),
  6201–6215 (confirmação da ronda 4). Reproduzi-las exige `--spent-ok "<motivo>"` e não decide nada.

## 6. Goodhart

O modelo foi desenhado a olhar para este gerador; onde partilham a forma, o ganho medido é um limite superior optimista.
Tabela hipótese a hipótese em `docs/ml/experiments.md` §2.6.

## 7. Manutenção

Mudar `synthetic.ts` muda o SHA-256 em `runs.jsonl` e exige subir `GENERATOR_VERSION`; os resultados antigos ficam
atribuídos à versão com que foram gerados.

## 8. Bateria de realismo R1–R11 (fontes)

Estatísticas-alvo fixadas **a partir das fontes, antes de afinar o gerador 5.0** (auditoria `docs/auditoria/ml-dados-mlops.md`
§2, com as decisões de 2026-11-09 onde a fonte não suportava o intervalo da auditoria). Código: `apps/web/src/lib/ml/realism.ts`
(`REALISM_TARGETS`, `realismReport`); corrida: `npx tsx scripts/ml-realism.ts --generator 4.0 --seeds 1-5` (sementes de
ajuste 1–5, cenário `multiano` com 30 atletas × 4 épocas, como a demo). Fontes abertas a **2026-11-09**.
**PRESSUPOSTO** = sem fonte que o suporte; fica declarado e é para validar com o treinador/piloto.

| R | Estatística | Aceitação | Fonte (página/tabela) | Estado |
|---|---|---|---|---|
| R1 | Sessões/semana, mediana por atleta-semana (≥ 2 sessões), por idade e elite (nível internacional/elite, ≥ 16 anos) | 11 ∈ [5,6] (**PRESSUPOSTO**: extrapolado dos 12); 12 ∈ [5,6]; 13 ∈ [6,7]; 14 ∈ [7,8]; 15 ∈ [7,8]; elite ∈ [8,15] | Barclay G., *Managing Athlete Training Load*, Swimming WA Conference 2023, PDF p. 36: 12 anos 5–6, 13 anos 6–7, 14 e 15 anos 7–8, 15+ 8–10 sessões/semana — https://wa.swimming.org.au/sites/default/files/assets/documents/SWA%20Conference%202023%20-%20Managing%20Athlete%20Training%20Load.pdf ; Swimming Canada, *Long Term Athlete Development Strategy*, 2008 (ISBN 978-0-9809299-0-4), p. 30 (F 14–16/M 15–18: 8–12) e p. 32 (F 16+/M 18+: 10–15) — https://swimbc.ca/wp-content/uploads/SNC-LTAD-strategy-1.pdf. Elite [8,15] = união das duas | fonte; 11 anos pressuposto |
| R2 | km/semana, mediana por idade e elite; p10 < p90 em cada faixa | 11 ∈ [20,25] (**PRESSUPOSTO**: extrapolado dos 12); 12 ∈ [20,25]; 13 ∈ [25,30]; 14 ∈ [30,35]; 15 ∈ [35,40]; elite ∈ [40,60] (limite 60: **PRESSUPOSTO**) | Swimming WA 2023, PDF p. 34: 12 anos 20–25, 13 anos 25–30, 14 anos 30–35, 15 anos 35–40, 16+ "40 plus" km/semana; Swimming Canada LTAD 2008, p. 30 e p. 32: "40-50+ km/wk" | fonte; 11 anos e limite 60 pressuposto |
| R3 | % de metros planeados por zona (Z1 SUAVE/A1, Z2 A2/PROG, Z3 resto) e fase | ±10 pp do perfil geral 80/0/20, específica 60/0/40, pré-competição 40/30/30, taper 50/20/30 | González-Ravé J.M., Hermosilla F., González-Mohíno F., Casado A., Pyne D.B., *Training Intensity Distribution, Training Volume, and Periodization Models in Elite Swimmers: A Systematic Review*, IJSPP 2021;16(7):913–926 — https://www.researchgate.net/publication/351351342 ; perfil por fase citado em `pesquisa.md` §2.1 **não confirmado** no texto (o resumo não o tem) | **PRESSUPOSTO** (só reportado) |
| R4 | Calendário | provas A de março e de julho em PL; ≥ 90 % das provas out–fev em PC; pausa de Natal contém 24 dez–1 jan (7–14 d); pausa da Páscoa contém o domingo de Páscoa (5–9 d); verão 21–35 d | FPN, Calendário de Competições Nacionais 2025/2026 — https://fpnatacao.pt/uploads/Calend%C3%A1rio_de_Competi%C3%A7%C3%B5es_Nacionais_2025-2026.pdf (Nacionais Juvenis 20–22 mar, Open 28–31 mar em PL, segundo `pesquisa.md`). **Não aberto**: fpnatacao.pt devolve 403 a pedidos automáticos. Páscoa: algoritmo de Meeus/Jones/Butcher | **PRESSUPOSTO** (FPN por verificar) |
| R5 | Ganho de taper: prova A vs mediana das provas B das 8 semanas anteriores (mesmo atleta, prova e piscina) | jovens (< 17 anos) ∈ [−0,8; 2,6] %; elite (internacional/elite, ≥ 17) ∈ [1,5; 3,0] % | Jovens: Toubekis A.G. et al., *Competitive Performance, Training Load and Physiological Responses During Tapering in Young Swimmers*, J Hum Kinet 2013;38:125–134, doi:10.2478/hukin-2013-0052, Abstract: 0,9 ± 1,7 % vs prova pré-taper (média ± 1 DP), **não significativo** — https://pmc.ncbi.nlm.nih.gov/articles/PMC3827763/ . Elite: Mujika I., Padilla S., Pyne D., Int J Sports Med 2002;23(8):582–587, doi:10.1055/s-2002-35526: 2,57 % (M) e 1,78 % (F); [1,5; 3,0] dá margem à volta das duas médias — https://www.thieme-connect.de/products/ejournals/pdf/10.1055/s-2002-35526.pdf . A banda jovem é a dispersão individual (± 1 DP) aplicada a uma mediana: é muito larga, e passar **não** confirma realismo do taper em jovens | fonte |
| R6 | Progressão anual do melhor tempo da época em PL (mesmo atleta e prova), mediana por sexo e idade a 1 jan | F 11–14 decrescente e ∈ [2; 13] %; F ≥ 16 ≤ 1,5 %; M patamar (1.ª idade com mediana ≤ 1 %/ano, +1) ∈ [18,5; 20]; adultos internacional/elite dos 19 até ao pico (F < 22, M < 24) ∈ [0,3; 1,2] % | Ferreira F.A., Costa M.J., Santos C.C., Sports 2026;14(4):164, doi:10.3390/sports14040164, Discussão: "~2–13% per year" 10–15 anos, ~1 %/ano após 15–16 — https://pmc.ncbi.nlm.nih.gov/articles/PMC13120615/ ; Dormehl S.J., Robertson S.J., Williams C.A., *Modelling the Progression of Male Swimmers' Performances through Adolescence*, Sports 2016;4(1):2, doi:10.3390/sports4010002, Abstract: patamar 18,5 ± 0,1 a 19,8 ± 0,1 anos (subelite) — https://pmc.ncbi.nlm.nih.gov/articles/PMC5968939/ ; Pyne D., Trewin C., Hopkins W., J Sports Sci 2004;22(7):613–620, doi:10.1080/02640410310001655822: 0,9 %/12 meses (IC 0,6–1,2); Ruiz-Navarro J.J., Born D.P., JFMK 2025;10(3):297, Tab. 2–3: nível 2, 20–21 anos, 0,1–0,9 %/ano — https://pmc.ncbi.nlm.nih.gov/articles/PMC12372078/ . Corrige a citação "Costa 2016" da auditoria | fonte; o limiar de 1 %/ano do patamar, o limite 0,3 % e a tolerância "F ≥ 16 ≤ 1,5 %" (a fonte diz ~1 %/ano) são **PRESSUPOSTO** de operacionalização |
| R7 | CV em prova | elite: mesma competição (tempo ÷ esperado do dia) ∈ [0,5; 0,7] %, entre competições (resíduo à tendência linear por atleta/prova/piscina/época) ∈ [0,7; 1,0] %; jovens > elite | Pyne, Trewin & Hopkins 2004, Abstract: 0,60 % (IC 0,56–0,65) dentro e 0,80 % (IC 0,73–0,86) entre competições — https://www.researchgate.net/publication/8345203 ; "jovens > elite": `pesquisa.md` §2.2 sem número | **PRESSUPOSTO** (parcial: elite com fonte; jovens > elite sem fonte) |
| R8 | CV das reps dentro da série (mesmo atleta, série e distância, ≥ 4 reps, sem a 1.ª, sem precipício nem erro) | ∈ [1; 3] % | Sem fonte com número (`pesquisa.md` §2.2) | **PRESSUPOSTO** (só reportado) |
| R9 | Cronometragem manual em treino | viés médio (registado − verdade) ∈ [−0,3; 0] s; ≥ 30 % dos tempos ≥ 200 m sem centésimos (múltiplos de 0,1 s) | Godolphin J.D., Faux D.A., *Assessment of the Performance of Timekeepers for Swimming Competitions*, J Swimming Research 2020;27(2), p. 4 (perfil N(0,11; 0,07²) s na paragem) e p. 8–9 (cronómetro manual "should exhibit no bias"; literatura mista) — https://cdn.ymaws.com/swimmingcoach.org/resource/resmgr/swimresearch/Godolphin-Faux-manuscript.pdf . A fonte suporta viés 0; o limite −0,3 s e os 30 % **não vêm dela** | **PRESSUPOSTO** |
| R10 | Fato | 0 provas com fato antes de juvenis (FPN: idade no ano civil em que a época acaba < 15, igual para os dois sexos); efeito ∈ [1; 3] % | Escalões FPN 2025/26 por pesquisa web (Política Desportiva NP 2025/26, Comunicado FPN 26/25): Cadetes C ≤ 9, B 10–11, A 12, Infantis B 13, A 14, Juvenis B 15, A 16, Juniores 17–18, Seniores 19+, **mesmas idades para os dois sexos** (em 2024/25 as raparigas eram 1 ano mais novas) — https://fpnatacao.pt/uploads/Regulamento_Competicoes_Nacionais_NP_2025-2026.pdf **não aberto** (403). Efeito 1–3 %: fonte comercial (`pesquisa.md` §2.2); proibição ≤ 12 anos nos EUA — https://www.swimmingworldmagazine.com/news/tech-suits-for-12-under-banned-by-usa-swimming-except-junior-national-qualifiers/ | **PRESSUPOSTO** (FPN por verificar) |
| R11 | Densidade de cronometragem: reps cronometradas por atleta-sessão com tempos, mediana | ∈ [5; 15] | Sem fonte pública; a medir no piloto | **PRESSUPOSTO** (só reportado) |

Tentativas: as 2 primeiras corridas de `ml-realism.ts` (2026-11-09, heap por omissão ~4,5 GB, as 5 sementes em memória)
abortaram por falta de memória antes de escrever; sem resultados; registadas a posteriori em `runs.jsonl` com
`status: "aborted"`. O script passou a amostrar uma semente de cada vez (`realismSamples` + `mergeSamples`).
Na tabela de resultados, "parcial" = alvo com fonte mas com partes marcadas PRESSUPOSTO no texto de aceitação.

PASSO DO DONO: confirmar idades FPN no PDF oficial (e as datas do calendário 2025/26) e retirar o pressuposto de R4/R10 se
coincidirem. O gerador 4.0 é a linha de base: resultado em `docs/ml/results/realismo-gerador-4.0.md`.
