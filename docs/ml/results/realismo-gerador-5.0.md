# Bateria de realismo — gerador 5.0

Cenário `multiano`, 30 atletas × 4 épocas, sementes 1, 2, 3, 4, 5 (agregadas). Alvos e fontes: `docs/ml/datasheet-gerador.md` §8.
Comando: `npx tsx scripts/ml-realism.ts --generator 5.0 --seeds 1-5`. Reprovados: nenhum.

| R | Passa | Medido | Aceitação | Pressuposto |
|---|---|---|---|---|
| R1 | ✅ | 11: 6.00 [5.00–6.00] n=126; 12: 6.00 [4.00–6.00] n=2275; 13: 7.00 [5.00–7.00] n=2881; 14: 8.00 [5.00–8.00] n=2529; 15: 8.00 [5.00–8.00] n=2139; elite: 9.00 [6.00–10.00] n=8494 | 11 ∈ [5,6] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [5,6]; 13 ∈ [6,7]; 14 ∈ [7,8]; 15 ∈ [7,8]; elite ∈ [8,15] | parcial |
| R2 | ✅ | 11: 23.55 [13.60–24.05] n=126; 12: 23.63 [13.05–24.40] n=2275; 13: 28.50 [15.80–29.55] n=2881; 14: 33.20 [17.30–34.55] n=2529; 15: 37.60 [19.70–39.10] n=2139; elite: 49.65 [25.90–57.13] n=8494 | 11 ∈ [20,25] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [20,25]; 13 ∈ [25,30]; 14 ∈ [30,35]; 15 ∈ [35,40]; elite ∈ [40,60] (limite 60: PRESSUPOSTO) | parcial |
| R3 | ✅ | general: 80/0/20; specific: 61/0/39; competitive: 41/30/30; taper: 51/20/29 | ±10 pp de geral 80/0/20, específica 60/0/40, pré-competição 40/30/30, taper 50/20/30 | sim |
| R4 | ✅ | A março em PL 20/20; A julho em PL 20/20; out–fev em PC 100.00 %; Natal 10,10,12,10,10,10,12,10,10,10,12,10,10,10,12,10,10,10,12,10 d; Páscoa 7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7 d; verão 30,30,30,30,30,30,30,30,30,30,30,30,30,30,30 d; pausas em falta 0 | provas A de março e julho em PL; ≥ 90 % das provas out–fev em PC; Natal contém 24 dez–1 jan (7–14 d); Páscoa contém o domingo (5–9 d); verão 21–35 d | sim |
| R5 | ✅ | jovens 1.93 % (n=1764); elite 1.71 % (n=1050) | jovens (< 17 anos) ∈ [−0,8; 2,6] % (média ± 1 DP, não significativo); elite (internacional/elite, ≥ 17) ∈ [1,5; 3,0] % | não |
| R6 | ✅ | F 11–14 9.91/7.42/7.17/3.39 %; F ≥ 16 0.45 %; M patamar 20 anos; adultos elite 0.65 % (n=112) | F 11–14 decrescente e ∈ [2; 13] %; F ≥ 16 ≤ 1,5 %; M patamar (1.ª idade com mediana ≤ 1 %/ano, +1; limiar PRESSUPOSTO) ∈ [18,5; 20]; adultos internacional/elite dos 19 ao pico (F < 22, M < 24) ∈ [0,3; 1,2] % (limite 0,3 PRESSUPOSTO) | parcial |
| R7 | ✅ | elite mesma competição 0.55 %; elite entre competições 0.92 %; jovens entre competições 1.24 % | elite: mesma competição ∈ [0,5; 0,7] %, entre competições ∈ [0,7; 1,0] %; jovens > elite (PRESSUPOSTO) | sim |
| R8 | ✅ | CV 1.08 % (n=176227 séries) | ∈ [1; 3] % | sim |
| R9 | ✅ | viés -0.10 s (n=1615394); ≥ 200 m múltiplos de 0,1 s 58.73 % (n=92535) | viés ∈ [−0,3; 0] s; ≥ 30 % dos tempos ≥ 200 m múltiplos de 0,1 s (ambos PRESSUPOSTO) | sim |
| R10 | ✅ | provas com fato antes de juvenis 0/18452; efeito 1.87 % | 0 provas com fato antes de juvenis; efeito ∈ [1; 3] % | sim |
| R11 | ✅ | 8.00 reps/atleta-sessão (n=186358) | ∈ [5; 15] (PRESSUPOSTO até haver piloto) | sim |
