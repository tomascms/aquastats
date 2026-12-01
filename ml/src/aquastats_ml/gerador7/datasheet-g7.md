# Datasheet selado — gerador 7.0 (formas funcionais e efeitos)

Selado até à confirmação. Gamas públicas e bateria: `docs/ml/gerador-7.md`. Código: `gerador7.py` (SHA em `docs/ml/gerador-7.sha256`).
Sementes: `rng([s,0])` célula (tune7), `rng([s,1])` estrutura/plano, `rng([s,2])` efeitos do clube, `rng([s,1000+i])` atleta i,
`rng([s,3])` paragens, `rng([s,4])` água, `rng([s,10+g])` simulação do grupo g, `rng([s,5])` cronómetro e erros.

## 1. Estrutura
- Grupos: n por tamanho (pequeno {1,2,3} p .45/.4/.15; medio {1..5} p .1/.3/.35/.2/.05; grande {2..6} p .1/.25/.3/.2/.15),
  tamanhos clip(rint(LN(ln 12, .5)), 4, 30), rejeição até `size_label(total)` = célula.
- Faixa do grupo ~ P(.3,.25,.3,.15) ordenada; atleta na faixa do grupo (85 %) ou adjacente (15 %). Idades U por faixa
  (11-12 [11,13), 13 [13,14), 14-15 [14,16), elite [16,26)); dob = 1 set 2025 − idade.
- Horário semanal: sessões s por faixa (11-12 {4..7}, 13 {5..8}, 14-15 {6..9} p .15/.35/.35/.15; elite {8..12} p .15/.3/.3/.15/.1);
  bidiários = lo + Bin(hi − lo, .3), lo = max(0, s − 7), hi = min(BID_MAX, s//2), BID_MAX {1,2,3,5}; folga ao domingo primeiro,
  extras de [qua, sáb, seg, qui, ter, sex] pesos 4,3,2,1,1,1; bidiários em dias úteis; sessão simples à tarde p .85 (elite .6),
  fim de semana de manhã, bidiário manhã + tarde. Turno habitual = o das sessões simples. 3 % de sessões canceladas.
- Sem treino em dias de prova nem pausas globais (24 dez–1 jan, 2–8 abr). Época 1 set 2025 – 31 jul 2026.

## 2. Filosofia e tipos de sessão
- Fração forte do clube f ~ U por filosofia (polarizada .15–.30, limiar .30–.55, piramidal .25–.45, alta .60–1.0);
  grupo f_g = clip(f + N(0,.05), .15, 1).
- Mistura forte [limiar, vo2, ritmo] e leve [aeróbio, recuperação, misto] por filosofia, com jitter Dirichlet(30·w) por grupo;
  modulação por fase do forte: geral [1.3,1,.5], pré [.8,1,2], taper [.7,1,2].
- Fortes seguidos com p (.2,.5,.4,1) por filosofia, forçado se f > .5; recuperação presente com p (.9,.6,.7,.3), ausente se f = 1.
- Atribuição por difusão de erro: c += f_g; forte se c ≥ 1 e (seguidos ou anterior não forte); senão leve (recuperação p .5 após forte).
- Repertório: 3–8 modelos por tipo, pesos Dirichlet(2); variação por uso (reps ±1–2 p .3, descanso ±5 s p .3, estilo p .1).
- Sessão: aquecimento 400/600/800 (SUAVE/A1), pernas (p .6), modelo, enchimento aeróbio se faltar > 300 m, braços (p .35),
  volta 200 SUAVE; modelo encolhido (fator ≥ .4) se exceder o alvo. Saída = max(10, 5·round((média do grupo + descanso)/5)).
- Alvo da sessão = km_sem·1000/s × min(1, .75 + .25·sem/6) × (.85 se sem%4 = 3) × (taper_vol U(.45,.65) em taper) × U(.85,1.15);
  km_sem = {23,28,33,54} × clip(LN(0,.15), .6, 1.5). Taper 1–2 sem (jovens), 2–3 (elite). Piscina de treino: 40 % dos clubes
  treinam em PL em mar–jul e set.

## 3. Tempo de uma rep (por atleta i, sessão k, rep r)
Base b = T100·cs·(d_ref/100)^expoente·EST_F(estilo)·(.97 em PC)·ritmo(intensidade)·gear (pernas 1.38, braços 1.02);
P{D}: d_ref = D e ritmo = d/D·1.02. Componentes em % do tempo:
- forma = −G_i·PESO(d) (G multicomponente 3 baldes, como 6.0: alvo gmax·min(1, 4·max(0, c + M c)), sobe com tau_g, desce com tau_l;
  elite gmax ×.2; tau_g invertida nos opostos e em 50 % dos mistos).
- **comum da sessão** e_s = λ_i·(água_k + ruído_grupo_k + manhã + fad(Φ)·(1 + γ·défice_sono_i)) × (1 + η·1{intensa}):
  água AR(1) por turno do clube (sd LN(.5,.7) em [.05,2.5], ρ U(0,.85)); ruído do grupo N(0, sd_água·U(.3,.8)); manhã N(0,.4)·1{manhã};
  Φ do grupo += metros intensos/1000 por sessão, semivida LN(20,.5) h em [6,72]; fad: linear βΦ | saturante βκ(1−e^{−Φ/κ}) |
  limiar β·max(0,Φ−θ)²/θ | nenhuma (p .3/.3/.25/.15), β LN(.4,.6) em [.05,2]. λ_i U(.5,1.5) em 40 % dos clubes (nulos λ = 1).
  γ U(.1,.4) só com interação fadiga×sono (p .35); η U(.3,1) só com interação sessão×intensidade (p .35).
- **individual** e_i = F_i + dia_i + ginásio + sono + fora de turno + série nova:
  F desgaste (semivida própria; carga = volume ou 2×metros intensos, ÷ metros da sessão de referência; escala U(0,1.5)·amp_i);
  dia N(0, σ_i) ou t(4) escalado (30 % dos clubes); ginásio antes (dia simples p U(.2,.8), entre sessões num bidiário) com
  escala 0 (p .3) ou U(.3,1.5) × efeito do atleta × (1 + κ_g se ginásio×forte, p .35); ginásio depois → 1.ª sessão do dia seguinte
  × fração 0 (p .5) ou U(.3,1); sono: escala 0 (p .3) ou U(.3,1.5) × sens_i × [(8 − sono)+ | 2·1{sono < 6.5}];
  fora de turno escala U(0,1.5) × efeito_i (40 % zero); série nova N(0, U(0,.8)) por grupo×modelo×série nas 2 primeiras utilizações
  × (1 + .25 z_expoente).
- **rep** e_r = .3·g(r)·max(0, 1 − descanso/60)/W' + ruído (cv_rep U(.8,2.4); normal ou t(3–8) escalado); g linear | 1.7√r | 3(1 − e^{−r/3}).
- Combinação: aditiva b·(1 + Σ/100) ou multiplicativa b·Π(1 + c/100) (p .5 cada).

## 4. Provas
pct = −G·PESO + F residual − salto − taper_ganho·aderência (só A em taper) − fato + N(0, cv_prova); 3 provas por atleta, 2 por
competição, presença .85. salto: dono U(.3,1.5), oposto U(−2,0), misto U(−2,2), nulo 0. taper: oposto TN(−.5,.5,[−1.5,.5]),
misto U(−1.5,3), dono jovem TN(1.7,.6,[1,2.5]), elite TN(2.2,.5,[1.5,3]); aderência dono U(.7,1), outros U(0,1), nulo 0.
cv_prova elite U(.65,.95), jovens U(.9,1.5). Fato U(1,3) se idade no ano civil 2026 ≥ 15 (p .85).

## 5. Registo
Cronómetro por grupo: viés U(−.3,0) s, sd U(.05,.2); décimas em ≥ 200 m p U(.3,.8); relógio de ritmo (15 % dos grupos) arredonda
ao segundo A1/A2 ≥ 200 m (p .5). Erros por clube U(.2,1.2) %: minuto ±60, dezena ±10, troca de dígitos, segundo ±1.
Densidade: modo por grupo (alta 60/30/10, baixa 10/45/45 todas/algumas/alguns); sessões sem tempos alta U(.02,.10), baixa U(.15,.40).
Assiduidade U(.75,.98); paragens 0 (p .2) ou 1–3 de 3–21 dias. focus em falta U(.05,.6), troca de rótulo 5 %, sinónimo 20 %.
wellness: atletas que reportam U(.1,.9), dias U(.3,.95), sono ao .5 h (nulo p U(0,.3)), gymWhen nulo em dias de dois workouts e p .2.
