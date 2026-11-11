# Bateria de realismo — gerador 4.0

Cenário `multiano`, 30 atletas × 4 épocas, sementes 1, 2, 3, 4, 5 (agregadas). Alvos e fontes: `docs/ml/datasheet-gerador.md` §8.
**Desatualizado em R8 e R9:** medido com `realism.ts` anterior à correção da distância por treino + bloco (`realismSha256 cc1754e0…`). O CV de R8 e a % à décima de R9 não são fiáveis. O veredicto não muda (o 4.0 reprova os 11). Não foi recorrido.
Comando: `npx tsx scripts/ml-realism.ts --generator 4.0 --seeds 1-5`. Reprovados: R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11.

| R | Passa | Medido | Aceitação | Pressuposto |
|---|---|---|---|---|
| R1 | ❌ | 11: 5.00 [3.00–5.00] n=2055; 12: 5.00 [4.00–6.00] n=1582; 13: 5.00 [4.00–7.00] n=1267 ✗; 14: 5.00 [4.00–7.00] n=1408 ✗; 15: 5.00 [4.00–7.00] n=1746 ✗; elite: 8.00 [5.00–9.00] n=7631 | 11 ∈ [5,6] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [5,6]; 13 ∈ [6,7]; 14 ∈ [7,8]; 15 ∈ [7,8]; elite ∈ [8,15] | parcial |
| R2 | ❌ | 11: 16.10 [6.56–25.58] n=2055 ✗; 12: 17.15 [6.47–37.72] n=1582 ✗; 13: 19.40 [7.13–42.54] n=1267 ✗; 14: 23.40 [7.50–48.01] n=1408 ✗; 15: 28.70 [7.65–53.92] n=1746 ✗; elite: 52.95 [9.15–80.15] n=7631 | 11 ∈ [20,25] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [20,25]; 13 ∈ [25,30]; 14 ∈ [30,35]; 15 ∈ [35,40]; elite ∈ [40,60] (limite 60: PRESSUPOSTO) | parcial |
| R3 | ❌ | general: 36/49/15 ✗; specific: 48/19/33 ✗; competitive: 55/10/35 ✗; taper: 58/4/39 ✗ | ±10 pp de geral 80/0/20, específica 60/0/40, pré-competição 40/30/30, taper 50/20/30 | sim |
| R4 | ❌ | A março em PL 0/20; A julho em PL 20/20; out–fev em PC 100.00 %; Natal — d; Páscoa 9,9,9,9,9 d; verão 51,51,51,51,51,51,51,51,51,51,51,51,51,51,51 d; pausas em falta 35 | provas A de março e julho em PL; ≥ 90 % das provas out–fev em PC; Natal contém 24 dez–1 jan (7–14 d); Páscoa contém o domingo (5–9 d); verão 21–35 d | sim |
| R5 | ❌ | jovens 0.97 % (n=1894); elite -0.14 % (n=1034) | jovens (< 17 anos) ∈ [−0,8; 2,6] % (média ± 1 DP, não significativo); elite (internacional/elite, ≥ 17) ∈ [1,5; 3,0] % | não |
| R6 | ❌ | F 11–14 5.12/3.89/1.89/1.11 %; F ≥ 16 0.16 %; M patamar 17 anos; adultos elite 0.43 % (n=106) | F 11–14 decrescente e ∈ [2; 13] %; F ≥ 16 ≤ 1,5 %; M patamar (1.ª idade com mediana ≤ 1 %/ano, +1; limiar PRESSUPOSTO) ∈ [18,5; 20]; adultos internacional/elite dos 19 ao pico (F < 22, M < 24) ∈ [0,3; 1,2] % (limite 0,3 PRESSUPOSTO) | parcial |
| R7 | ❌ | elite mesma competição 0.60 %; elite entre competições 1.29 %; jovens entre competições 1.23 % | elite: mesma competição ∈ [0,5; 0,7] %, entre competições ∈ [0,7; 1,0] %; jovens > elite (PRESSUPOSTO) | sim |
| R8 | ❌ | CV 0.88 % (n=564903 séries) | ∈ [1; 3] % | sim |
| R9 | ❌ | viés 0.00 s (n=6468449); ≥ 200 m múltiplos de 0,1 s 10.00 % (n=2877229) | viés ∈ [−0,3; 0] s; ≥ 30 % dos tempos ≥ 200 m múltiplos de 0,1 s (ambos PRESSUPOSTO) | sim |
| R10 | ❌ | provas com fato antes de juvenis 4074/12058; efeito 0.96 % | 0 provas com fato antes de juvenis; efeito ∈ [1; 3] % | sim |
| R11 | ❌ | 40.00 reps/atleta-sessão (n=147443) | ∈ [5; 15] (PRESSUPOSTO até haver piloto) | sim |
