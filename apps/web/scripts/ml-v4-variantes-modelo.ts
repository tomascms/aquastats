// Variantes da correção do v4 (adenda de 2026-11-28 ao pré-registo, A.1): cópia de apps/web/src/lib/ml/v4/model.ts
// do commit 26f7218 (antes da correção), com cada variante ligável em `FIX`. Só para reproduzir o diagnóstico da
// adenda com scripts/ml-v4-variantes.ts; não é o modelo que corre. A = prior N(slope, slopeVar) no declive do perfil;
// B = colunas centradas dentro do atleta; C = efeito de sessão aleatório (Woodbury por bloco atleta-sessão);
// D = ebTau2 sem o teto da variância amostral; R = desvios de β com o prior do ridge do clube. A + R é a correção.
import { isPlausibleRep, type TrainingRep } from "../src/lib/training-context";
import { groupKey } from "../src/lib/training-prediction";
import { isPlanned, lastUsableDay, dayNumber, sessionKey, studentTQuantile, type Horizon, type Prediction, type TeamData } from "../src/lib/ml/backtest";
import { CONTEXT_COLUMNS, contextMatrix, groupLoad7, P } from "../src/lib/ml/v4/features";
import { formInit, formPredict, formSmooth, formUpdate, robustWeight, type FormParams, type FormState } from "../src/lib/ml/v4/form";
import { ebTau2, shrink } from "../src/lib/ml/v4/pool";
import { fitSessionPrior, normalizeFocus, sessionPosterior, sessionPriorMean, type SessionPrior } from "../src/lib/ml/v4/session";

/*
 * v4 (spec §7): log-tempo y = f_a(t) + o_{a,g} + x′β + s_k + ε, ε ~ t_ν.
 * - f_a: forma do atleta (filtro de Kalman, form.ts), uma pseudo-observação por sessão;
 * - o_{a,g}: desvio do atleta no grupo de rep g = groupKey, puxado para c_g + b_a·(log d − log 100);
 * - β: contexto (features.ts) padronizado, ridge em três níveis: clube → grupo de treino → atleta;
 * - s_k: efeito da sessão, a priori por tipo de sessão e carga do grupo (session.ts).
 * O ajuste é por subida coordenada com pesos t (robustWeight); a previsão reajusta de `refitDays` em `refitDays`
 * dias e, entre reajustes, a forma filtra dia a dia com os parâmetros fixos.
 */

export type V4Hyper = { form: FormParams; nu: number; refitDays: number; iterations: number; kappaScale: number; lambdaClub: number };

export const V4_DEFAULT_HYPER: V4Hyper = {
  form: { qLevel: 1e-6, qTrend: 1e-10, phi: 0.98, p0Level: 2.5e-3, p0Trend: 1e-7 },
  nu: 8,
  refitDays: 14,
  iterations: 1,
  kappaScale: 80,
  lambdaClub: 10,
};

/** O ajuste do v4 até um dia (inclusive). β em unidades das colunas de `CONTEXT_COLUMNS`, contribuição Σ β_j·(x_j − center_j). */
export type V4Fit = {
  upToDay: number;
  nu: number;
  form: Map<string, FormState>;
  /** o_{a,g} por `${atleta}|${groupKey}`. */
  offset: Map<string, { mean: number; var: number }>;
  groupMean: Map<string, number>;
  slope: Map<string, number>;
  beta: { center: number[]; club: number[]; group: Map<string, number[]>; athlete: Map<string, number[]> };
  sessionPrior: SessionPrior;
  sessions: Map<string, { mean: number; var: number }>;
  sigma: Map<string, number>;
  /** Variância do desvio atleta-dia que a forma não explica. */
  dayVar: number;
};

const UNKNOWN_FOCUS = "desconhecido";
const SIGMA0 = 9e-4;
const FLOOR = 1e-8;
/** Colunas do contexto que o plano já dá num horizonte de semana. */
const PLAN_COLUMNS = (["repInSet", "loadBeforeKm", "weeklyKm", "secondSession", "afternoon"] as const).map((name) => CONTEXT_COLUMNS.indexOf(name));

type Prep = ReturnType<typeof prepare>;

function prepare(team: TeamData) {
  const ids = [...team.rows.keys()];
  const nA = ids.length;
  const tgIndex = new Map<string, number>();
  const tg = Int32Array.from(ids, (id) => {
    const g = team.athletes.get(id)?.group ?? "";
    if (!tgIndex.has(g)) tgIndex.set(g, tgIndex.size);
    return tgIndex.get(g)!;
  });
  const rows: TrainingRep[] = [];
  const start = new Int32Array(nA + 1);
  ids.forEach((id, a) => {
    start[a] = rows.length;
    for (const row of team.rows.get(id)!) rows.push(row);
  });
  start[nA] = rows.length;
  const N = rows.length;
  const athlete = new Int32Array(N);
  const day = new Int32Array(N);
  const y = new Float64Array(N);
  const grp = new Int32Array(N);
  const pair = new Int32Array(N);
  const ses = new Int32Array(N);
  const rank = new Int32Array(N);
  const asOf = new Int32Array(N);
  // Grupos de rep, intensidades e estilos por ordem alfabética, não de aparição: apagar reps futuras não pode mudar a
  // ordem das somas do passado (nem o arredondamento).
  const first = new Map<string, TrainingRep>();
  for (const row of rows) if (!first.has(groupKey(row))) first.set(groupKey(row), row);
  const groups = [...first.keys()].sort();
  const groupIdx = new Map(groups.map((g, k) => [g, k]));
  const sortedIndex = (values: string[]) => new Map([...new Set(values)].sort().map((v, k) => [v, k]));
  const intIdx = sortedIndex(groups.map((g) => first.get(g)!.intensity));
  const strokeIdx = sortedIndex(groups.map((g) => first.get(g)!.stroke));
  const groupInt = groups.map((g) => intIdx.get(first.get(g)!.intensity)!);
  const groupStroke = groups.map((g) => strokeIdx.get(first.get(g)!.stroke)!);
  const groupLd = groups.map((g) => (first.get(g)!.distanceM > 0 ? Math.log(first.get(g)!.distanceM / 100) : 0));
  const pairIdx = new Map<string, number>();
  const pairAthlete: number[] = [];
  const pairGrp: number[] = [];
  const sesIdx = new Map<string, number>();
  const sesKey: string[] = [];
  const sesDay: number[] = [];
  const sesFocus: string[] = [];
  const sesSort: string[] = [];
  const sesAs: number[][] = [];
  const asStart: number[] = [];
  const asAthlete: number[] = [];
  const asSession: number[] = [];
  const athAs = new Int32Array(nA + 1);
  const serieOrder = new Map<number, Map<string, number>>();
  const serieKey = (row: TrainingRep) => `${row.blockId}|${row.round}|${row.segmentIndex}`;
  for (let a = 0; a < nA; a += 1) {
    athAs[a] = asStart.length;
    const seen = new Map<number, number>();
    for (let i = start[a]; i < start[a + 1]; i += 1) {
      const row = rows[i];
      athlete[i] = a;
      day[i] = dayNumber(row.date);
      y[i] = !isPlanned(row) && isPlausibleRep(row) ? Math.log(row.timeS) : Number.NaN;
      grp[i] = groupIdx.get(groupKey(row))!;
      const pk = `${a}|${grp[i]}`;
      if (!pairIdx.has(pk)) {
        pairIdx.set(pk, pairAthlete.length);
        pairAthlete.push(a);
        pairGrp.push(grp[i]);
      }
      pair[i] = pairIdx.get(pk)!;
      const sk = sessionKey(row);
      if (!sesIdx.has(sk)) {
        sesIdx.set(sk, sesKey.length);
        sesKey.push(sk);
        sesDay.push(day[i]);
        sesFocus.push(row.focus ?? "");
        sesSort.push(`${row.date}|${row.shift === "morning" ? 0 : 1}|${row.workoutId}`);
        sesAs.push([]);
      }
      ses[i] = sesIdx.get(sk)!;
      if (i === start[a] || ses[i] !== ses[i - 1]) {
        asStart.push(i);
        asAthlete.push(a);
        asSession.push(ses[i]);
        sesAs[ses[i]].push(asStart.length - 1);
      }
      asOf[i] = asStart.length - 1;
      // Ordem das séries na sessão: a mesma regra de checkSessionLeak (primeira posição de qualquer atleta, empate pela chave).
      const pos = seen.get(ses[i]) ?? 0;
      seen.set(ses[i], pos + 1);
      const order = serieOrder.get(ses[i]) ?? new Map<string, number>();
      order.set(serieKey(row), Math.min(order.get(serieKey(row)) ?? Infinity, pos));
      serieOrder.set(ses[i], order);
    }
  }
  athAs[nA] = asStart.length;
  asStart.push(N);
  const ranks = new Map<number, Map<string, number>>();
  for (const [s, order] of serieOrder) {
    const sorted = [...order.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    ranks.set(s, new Map(sorted.map(([key], r) => [key, r])));
  }
  for (let i = 0; i < N; i += 1) rank[i] = ranks.get(ses[i])!.get(serieKey(rows[i]))!;
  const gl7Map = groupLoad7(team);
  // A ordem do tempo, manhã antes da tarde; as linhas de cada atleta vêm com a tarde primeiro, daí asSeq para a forma.
  const sessionOrder = Int32Array.from(sesKey.keys()).sort((a, b) => sesDay[a] - sesDay[b] || sesSort[a].localeCompare(sesSort[b]));
  const sesRank = new Int32Array(sesKey.length);
  sessionOrder.forEach((s, r) => (sesRank[s] = r));
  const asSeq = Int32Array.from(asSession.keys());
  for (let a = 0; a < nA; a += 1) asSeq.subarray(athAs[a], athAs[a + 1]).sort((p, q) => sesRank[asSession[p]] - sesRank[asSession[q]]);
  const asDay = Int32Array.from(asStart.slice(0, -1), (i) => day[i]);
  return {
    team, ids, nA, tg, nTg: tgIndex.size, start, rows, N, athlete, day, y, grp, pair, ses, rank, asOf,
    x: contextMatrix(team), xs: new Float64Array(N * P), groups, groupInt: Int32Array.from(groupInt), groupStroke: Int32Array.from(groupStroke), groupLd: Float64Array.from(groupLd), nInt: intIdx.size, nStroke: strokeIdx.size,
    pairAthlete: Int32Array.from(pairAthlete), pairGrp: Int32Array.from(pairGrp), nPair: pairAthlete.length,
    sesKey, sesDay: Int32Array.from(sesDay), sesFocus, sesGl7: Float64Array.from(sesKey, (k) => gl7Map.get(k) ?? 0), sesAs, sessionOrder,
    asStart: Int32Array.from(asStart), asAthlete: Int32Array.from(asAthlete), asSession: Int32Array.from(asSession), asDay, nAs: asDay.length, athAs, asSeq,
  };
}

/* ---------- Álgebra pequena (p ≤ 12) ---------- */

/** Cholesky em sítio (triângulo inferior) de uma matriz SPD p×p. */
function chol(A: Float64Array, p: number): void {
  for (let j = 0; j < p; j += 1) {
    let s = A[j * p + j];
    for (let k = 0; k < j; k += 1) s -= A[j * p + k] ** 2;
    const d = Math.sqrt(Math.max(s, 1e-300));
    A[j * p + j] = d;
    for (let i = j + 1; i < p; i += 1) {
      let t = A[i * p + j];
      for (let k = 0; k < j; k += 1) t -= A[i * p + k] * A[j * p + k];
      A[i * p + j] = t / d;
    }
  }
}

/** Resolve L·Lᵀ·x = b em sítio. */
function cholSolve(L: Float64Array, b: Float64Array, p: number): Float64Array {
  for (let i = 0; i < p; i += 1) {
    let t = b[i];
    for (let k = 0; k < i; k += 1) t -= L[i * p + k] * b[k];
    b[i] = t / L[i * p + i];
  }
  for (let i = p - 1; i >= 0; i -= 1) {
    let t = b[i];
    for (let k = i + 1; k < p; k += 1) t -= L[k * p + i] * b[k];
    b[i] = t / L[i * p + i];
  }
  return b;
}

/** Estimativa crua (ridge mínimo) e as variâncias da diagonal de (A)⁻¹. */
function rawSolve(A: Float64Array, b: Float64Array, p: number): { est: Float64Array; vars: Float64Array } {
  const L = A.slice();
  for (let j = 0; j < p; j += 1) L[j * p + j] += 1e-8 * (1 + A[j * p + j]);
  chol(L, p);
  const vars = new Float64Array(p);
  for (let j = 0; j < p; j += 1) {
    const e = new Float64Array(p);
    e[j] = 1;
    vars[j] = cholSolve(L, e, p)[j];
  }
  return { est: cholSolve(L, b.slice(), p), vars };
}

/** Posterior de β com prior N(parent, diag(tau2)): (A + D⁻¹)⁻¹(b + D⁻¹·parent). */
function posteriorSolve(A: Float64Array, b: Float64Array, tau2: Float64Array, parent: Float64Array, p: number): Float64Array {
  const M = A.slice();
  const rhs = b.slice();
  for (let j = 0; j < p; j += 1) {
    M[j * p + j] += 1 / tau2[j];
    rhs[j] += parent[j] / tau2[j];
  }
  chol(M, p);
  return cholSolve(M, rhs, p);
}

export const FIX = { A: false, B: false, C: false, D: false, R: false, slope: 1, slopeVar: 0.01 };
/* ---------- Ajuste ---------- */

type Core = NonNullable<ReturnType<typeof fitCore>>;

function fitCore(pr: Prep, D: number, h: V4Hyper) {
  const { nA, nTg, nPair, nAs, athlete, y, pair, grp, ses, asStart, asAthlete, asSession, asDay, athAs, x, tg } = pr;
  const groupsN = pr.groups.length;
  // Prefixo de treino de cada atleta: as sessões até D (as linhas estão por ordem do tempo).
  const asEnd = new Int32Array(nA);
  for (let a = 0; a < nA; a += 1) {
    let k = athAs[a];
    while (k < athAs[a + 1] && asDay[k] <= D) k += 1;
    asEnd[a] = k;
  }
  // As reps de treino, sessão a sessão: as da sessão k são T[t0[k]..t0[k + 1]).
  const train: number[] = [];
  const t0 = new Int32Array(nAs + 1);
  for (let a = 0; a < nA; a += 1) {
    for (let k = athAs[a]; k < athAs[a + 1]; k += 1) {
      t0[k] = train.length;
      if (k < asEnd[a]) for (let i = asStart[k]; i < asStart[k + 1]; i += 1) if (Number.isFinite(y[i])) train.push(i);
    }
  }
  t0[nAs] = train.length;
  if (!train.length) return null;
  const T = Int32Array.from(train);

  // Contexto padronizado com as médias e desvios do treino.
  const center = new Float64Array(P);
  const isd = new Float64Array(P);
  for (const i of T) for (let j = 0; j < P; j += 1) center[j] += x[i * P + j];
  for (let j = 0; j < P; j += 1) center[j] /= T.length;
  for (const i of T) for (let j = 0; j < P; j += 1) isd[j] += (x[i * P + j] - center[j]) ** 2;
  for (let j = 0; j < P; j += 1) {
    const sd = Math.sqrt(isd[j] / T.length);
    isd[j] = sd > 1e-9 ? 1 / sd : 0;
  }
  const xs = pr.xs;
  for (const i of T) for (let j = 0; j < P; j += 1) xs[i * P + j] = (x[i * P + j] - center[j]) * isd[j];

  const seenAth = new Uint8Array(nA);
  const seenTg = new Uint8Array(nTg);
  const seenGroup = new Uint8Array(groupsN);
  const seenPair = new Uint8Array(nPair);
  const c = new Float64Array(groupsN);
  const cvar = new Float64Array(groupsN);
  const cnt = new Float64Array(groupsN);
  for (const i of T) {
    seenAth[athlete[i]] = 1;
    seenTg[tg[athlete[i]]] = 1;
    seenGroup[grp[i]] = 1;
    seenPair[pair[i]] = 1;
    c[grp[i]] += y[i];
    cnt[grp[i]] += 1;
  }
  for (let g = 0; g < groupsN; g += 1) if (cnt[g]) c[g] /= cnt[g];
  const o = new Float64Array(nPair);
  const ovar = new Float64Array(nPair).fill(1e-3);
  for (let q = 0; q < nPair; q += 1) o[q] = c[pr.pairGrp[q]];
  const b = new Float64Array(nA);
  const bG = new Float64Array(nTg);
  let bClub = 0;
  // Perfil dos grupos de rep: intercepto + ld + desvios por intensidade e por estilo (ridge: um nunca visto vale 0).
  const nProf = 2 + pr.nInt + pr.nStroke;
  let prof: Float64Array = new Float64Array(nProf);
  const profCols = (g: number) => [2 + pr.groupInt[g], 2 + pr.nInt + pr.groupStroke[g]];
  let tauO = 1e-3;
  let tauC = 1e-3;
  const beta = new Float64Array(nA * P);
  const betaG = new Float64Array(nTg * P);
  let betaC: Float64Array = new Float64Array(P);
  const xb = new Float64Array(pr.N);
  const shat = new Float64Array(pr.sesKey.length);
  const svar = new Float64Array(pr.sesKey.length);
  const sig2 = new Float64Array(nA).fill(SIGMA0);
  const sig2G = new Float64Array(nTg).fill(SIGMA0);
  let sig2C = SIGMA0;
  let v = 1e-4;
  const w = new Float64Array(pr.N).fill(1);
  let prior: SessionPrior = { gamma: new Map([[UNKNOWN_FOCUS, 0]]), delta: 0, tau2: 1e-4 };
  const flev = new Float64Array(nAs).fill(Number.NaN);
  const fpred = new Float64Array(nAs);
  const fpv = new Float64Array(nAs).fill(Number.NaN);
  const asW = new Float64Array(nAs);
  const state: (FormState | null)[] = new Array(nA).fill(null);

  // 1. Forma: uma pseudo-observação por sessão, a média pesada de y − o − x′β − s_k. Os passos 2–5 usam o nível
  // suavizado (RTS: o filtrado absorveria parte do resíduo de cada sessão); a previsão parte do estado filtrado em D.
  const formPass = () => {
    for (let a = 0; a < nA; a += 1) {
      let s: FormState | null = null;
      const filtered: FormState[] = [];
      const at: number[] = [];
      for (let n = athAs[a]; n < asEnd[a]; n += 1) {
        const k = pr.asSeq[n];
        let sw = 0;
        let swz = 0;
        for (let m = t0[k]; m < t0[k + 1]; m += 1) {
          const i = T[m];
          sw += w[i];
          swz += w[i] * (y[i] - o[pair[i]] - xb[i] - shat[ses[i]]);
        }
        asW[k] = sw;
        if (!sw) continue;
        const value = swz / sw;
        if (!s) {
          s = formInit(value, asDay[k], h.form);
          fpred[k] = value;
          fpv[k] = Number.NaN;
        } else {
          const p = formPredict(s, asDay[k], h.form);
          fpred[k] = p.mean;
          fpv[k] = p.var;
        }
        s = formUpdate(s, { day: asDay[k], value, var: Math.max(sig2[a] / sw + v, FLOOR) }, h.form);
        filtered.push(s);
        at.push(k);
      }
      formSmooth(filtered, h.form).forEach((level, j) => (flev[at[j]] = level));
      state[a] = s;
    }
  };

  // 2. o_{a,g}: média do par puxada para c_g + b_a·ld; c_g puxado para o perfil α_intensidade + γ·ld.
  const pm = new Float64Array(nPair);
  const pvm = new Float64Array(nPair);
  const offsetStep = () => {
    const sw = new Float64Array(nPair);
    const swz = new Float64Array(nPair);
    const nas = new Float64Array(nPair);
    const lastAs = new Int32Array(nPair).fill(-1);
    for (const i of T) {
      const q = pair[i];
      sw[q] += w[i];
      swz[q] += w[i] * (y[i] - flev[pr.asOf[i]] - xb[i] - shat[ses[i]]);
      if (lastAs[q] !== pr.asOf[i]) {
        lastAs[q] = pr.asOf[i];
        nas[q] += 1;
      }
    }
    for (let q = 0; q < nPair; q += 1) {
      if (!seenPair[q]) continue;
      pm[q] = swz[q] / sw[q];
      pvm[q] = Math.max(sig2[pr.pairAthlete[q]] / sw[q] + v / nas[q], FLOOR);
    }
    // Declive por atleta (sem intercepto), puxado para a média do clube.
    const sxy = new Float64Array(nA);
    const sxx = new Float64Array(nA);
    for (let q = 0; q < nPair; q += 1) {
      if (!seenPair[q]) continue;
      const ld = pr.groupLd[pr.pairGrp[q]];
      const hp = 1 / (pvm[q] + tauO);
      sxy[pr.pairAthlete[q]] += hp * (pm[q] - c[pr.pairGrp[q]]) * ld;
      sxx[pr.pairAthlete[q]] += hp * ld * ld;
    }
    const slopes: { mean: number; n: number }[] = [];
    let num = 0;
    let den = 0;
    for (let a = 0; a < nA; a += 1) {
      if (sxx[a] < 1e-12) continue;
      slopes.push({ mean: sxy[a] / sxx[a], n: sxx[a] });
      num += sxy[a];
      den += sxx[a];
    }
    bClub = den ? num / den : 0;
    const tauB = ebTau2(slopes, 1);
    const bSum = new Float64Array(nTg);
    const bN = new Float64Array(nTg);
    for (let a = 0; a < nA; a += 1) {
      b[a] = sxx[a] < 1e-12 ? bClub : shrink(sxy[a], sxx[a], 1, bClub, tauB).mean;
      if (seenAth[a]) {
        bSum[tg[a]] += b[a];
        bN[tg[a]] += 1;
      }
    }
    for (let g = 0; g < nTg; g += 1) bG[g] = bN[g] ? bSum[g] / bN[g] : bClub;
    // c_g pelas médias dos pares; o perfil (WLS em intensidade + ld) dá o prior e os grupos nunca vistos.
    const ch = new Float64Array(groupsN);
    const chs = new Float64Array(groupsN);
    for (let q = 0; q < nPair; q += 1) {
      if (!seenPair[q]) continue;
      const g = pr.pairGrp[q];
      const hp = 1 / (pvm[q] + tauO);
      ch[g] += hp;
      chs[g] += hp * (pm[q] - b[pr.pairAthlete[q]] * pr.groupLd[g]);
    }
    const A = new Float64Array(nProf * nProf);
    const r = new Float64Array(nProf);
    const f = new Float64Array(nProf);
    for (let g = 0; g < groupsN; g += 1) {
      if (!seenGroup[g]) continue;
      f.fill(0);
      f[0] = 1;
      f[1] = pr.groupLd[g];
      for (const j of profCols(g)) f[j] = 1;
      const m = chs[g] / ch[g];
      for (let j = 0; j < nProf; j += 1) {
        if (!f[j]) continue;
        r[j] += ch[g] * f[j] * m;
        for (let l = 0; l < nProf; l += 1) A[j * nProf + l] += ch[g] * f[j] * f[l];
      }
    }
    for (let j = 0; j < nProf; j += 1) A[j * nProf + j] += 1e-9 * (1 + A[j * nProf + j]) + (j >= 2 ? 1 : 0);
    if (FIX.A) {
      A[nProf + 1] += 1 / FIX.slopeVar;
      r[1] += FIX.slope / FIX.slopeVar;
    }
    chol(A, nProf);
    prof = cholSolve(A, r, nProf);
    const devs: { mean: number; n: number }[] = [];
    for (let g = 0; g < groupsN; g += 1) if (seenGroup[g]) devs.push({ mean: chs[g] / ch[g] - profile(g), n: ch[g] });
    tauC = ebTau2(devs, 1);
    for (let g = 0; g < groupsN; g += 1) {
      if (!seenGroup[g]) continue;
      const post = shrink(chs[g], ch[g], 1, profile(g), tauC);
      c[g] = post.mean;
      cvar[g] = post.var;
    }
    const pairDevs: { mean: number; n: number }[] = [];
    for (let q = 0; q < nPair; q += 1) if (seenPair[q]) pairDevs.push({ mean: pm[q] - priorOf(q), n: 1 / pvm[q] });
    tauO = ebTau2(pairDevs, 1);
    for (let q = 0; q < nPair; q += 1) {
      if (!seenPair[q]) continue;
      const post = shrink(pm[q] / pvm[q], 1 / pvm[q], 1, priorOf(q), tauO);
      o[q] = post.mean;
      ovar[q] = post.var;
    }
  };
  const profile = (g: number) => prof[0] + prof[1] * pr.groupLd[g] + profCols(g).reduce((s, j) => s + prof[j], 0);
  const priorOf = (q: number) => c[pr.pairGrp[q]] + b[pr.pairAthlete[q]] * pr.groupLd[pr.pairGrp[q]];

  // 3. β: ridge pesado em três níveis, clube → grupo de treino → atleta; variâncias da diagonal por ebTau2.
  const betaStep = () => {
    const AA = new Float64Array(nA * P * P);
    const bb = new Float64Array(nA * P);
    const t = new Float64Array(P);
    const su = new Float64Array(nA);
    const mx = new Float64Array(nA * P);
    const mz = new Float64Array(nA);
    if (FIX.B) {
      for (const i of T) {
        const a = athlete[i];
        const u = w[i] / sig2[a];
        su[a] += u;
        mz[a] += u * (y[i] - flev[pr.asOf[i]] - o[pair[i]] - shat[ses[i]]);
        for (let j = 0; j < P; j += 1) mx[a * P + j] += u * xs[i * P + j];
      }
      for (let a = 0; a < nA; a += 1) {
        if (!su[a]) continue;
        mz[a] /= su[a];
        for (let j = 0; j < P; j += 1) mx[a * P + j] /= su[a];
      }
    }
    for (const i of T) {
      const a = athlete[i];
      const u = w[i] / sig2[a];
      const z = y[i] - flev[pr.asOf[i]] - o[pair[i]] - shat[ses[i]] - mz[a];
      const base = a * P * P;
      for (let j = 0; j < P; j += 1) t[j] = xs[i * P + j] - mx[a * P + j];
      for (let j = 0; j < P; j += 1) {
        const uj = u * t[j];
        if (uj === 0) continue;
        bb[a * P + j] += uj * z;
        for (let l = 0; l <= j; l += 1) AA[base + j * P + l] += uj * t[l];
      }
    }
    if (FIX.C) {
      // Efeito aleatório da sessão (variância v + τ²_s), Woodbury por bloco atleta-sessão.
      const tau2s = v + prior.tau2;
      const sx = new Float64Array(P);
      for (let k = 0; k < nAs; k += 1) {
        if (t0[k] === t0[k + 1]) continue;
        const a = asAthlete[k];
        let s = 0;
        let sz = 0;
        sx.fill(0);
        for (let m = t0[k]; m < t0[k + 1]; m += 1) {
          const i = T[m];
          const u = w[i] / sig2[a];
          s += u;
          sz += u * (y[i] - flev[pr.asOf[i]] - o[pair[i]] - shat[ses[i]] - mz[a]);
          for (let j = 0; j < P; j += 1) sx[j] += u * (xs[i * P + j] - mx[a * P + j]);
        }
        const d = 1 / tau2s + s;
        for (let j = 0; j < P; j += 1) {
          bb[a * P + j] -= (sx[j] * sz) / d;
          for (let l = 0; l <= j; l += 1) AA[a * P * P + j * P + l] -= (sx[j] * sx[l]) / d;
        }
      }
    }
    for (let a = 0; a < nA; a += 1) for (let j = 0; j < P; j += 1) for (let l = 0; l < j; l += 1) AA[a * P * P + l * P + j] = AA[a * P * P + j * P + l];
    const sum = (members: number[]) => {
      const A = new Float64Array(P * P);
      const r = new Float64Array(P);
      for (const a of members) {
        for (let j = 0; j < P * P; j += 1) A[j] += AA[a * P * P + j];
        for (let j = 0; j < P; j += 1) r[j] += bb[a * P + j];
      }
      return { A, r };
    };
    const trained = [...Array(nA).keys()].filter((a) => seenAth[a]);
    const club = sum(trained);
    const meanSig = trained.reduce((s, a) => s + sig2[a], 0) / trained.length;
    const ridge = new Float64Array(P).fill(meanSig / h.lambdaClub);
    betaC = posteriorSolve(club.A, club.r, ridge, new Float64Array(P), P);
    const tgs = [...Array(nTg).keys()].filter((g) => seenTg[g]);
    const level = (units: { A: Float64Array; r: Float64Array; parent: Float64Array }[]) => {
      const raws = units.map((unit) => rawSolve(unit.A, unit.r, P));
      const K = FIX.D ? 1e12 : 1;
      const tau2 = Float64Array.from({ length: P }, (_, j) => ebTau2(raws.map((raw) => ({ mean: raw.est[j], n: K / raw.vars[j] })), K));
      if (FIX.R) for (let j = 0; j < P; j += 1) tau2[j] = 1 / (1 / tau2[j] + 1 / ridge[j]);
      return units.map((unit) => posteriorSolve(unit.A, unit.r, tau2, unit.parent, P));
    };
    const groupUnits = tgs.map((g) => ({ ...sum(trained.filter((a) => tg[a] === g)), parent: betaC }));
    level(groupUnits).forEach((est, k) => betaG.set(est, tgs[k] * P));
    const athleteUnits = trained.map((a) => ({ A: AA.subarray(a * P * P, (a + 1) * P * P), r: bb.subarray(a * P, (a + 1) * P), parent: betaG.subarray(tg[a] * P, (tg[a] + 1) * P) }));
    level(athleteUnits).forEach((est, k) => beta.set(est, trained[k] * P));
    for (const i of T) {
      let s = 0;
      for (let j = 0; j < P; j += 1) s += xs[i * P + j] * beta[athlete[i] * P + j];
      xb[i] = s;
    }
  };

  // 4. s_k: prior por tipo de sessão e carga do grupo, e o posterior de cada sessão com os desvios dos atletas.
  let meanGamma = 0;
  let meanGl7 = 0;
  const sessionStep = () => {
    const entries = new Map<number, { r: number; var: number }[]>();
    for (let a = 0; a < nA; a += 1) {
      for (let k = athAs[a]; k < asEnd[a]; k += 1) {
        if (!asW[k]) continue;
        let swe = 0;
        for (let m = t0[k]; m < t0[k + 1]; m += 1) {
          const i = T[m];
          swe += w[i] * (y[i] - flev[k] - o[pair[i]] - xb[i]);
        }
        const list = entries.get(asSession[k]) ?? [];
        list.push({ r: swe / asW[k], var: Math.max(sig2[a] / asW[k] + v, FLOOR) });
        entries.set(asSession[k], list);
      }
    }
    const sessions = [...pr.sessionOrder].filter((s) => entries.has(s));
    const rows = sessions.map((s) => {
      const list = entries.get(s)!;
      const n = list.reduce((acc, e) => acc + 1 / e.var, 0);
      return { focus: pr.sesFocus[s], groupLoad7: pr.sesGl7[s], residualMean: list.reduce((acc, e) => acc + e.r / e.var, 0) / n, n };
    });
    prior = fitSessionPrior(rows, 1);
    let gs = 0;
    let gn = 0;
    meanGl7 = 0;
    for (const [k, s] of sessions.entries()) {
      const post = sessionPosterior(prior, sessionPriorMean(prior, pr.sesFocus[s], pr.sesGl7[s]), entries.get(s)!);
      shat[s] = post.mean;
      svar[s] = post.var;
      gs += rows[k].n * (prior.gamma.get(normalizeFocus(pr.sesFocus[s])) ?? 0);
      gn += rows[k].n;
      meanGl7 += pr.sesGl7[s] / sessions.length;
    }
    meanGamma = gn ? gs / gn : 0;
  };

  // 5. σ_a dentro da sessão, puxado para o grupo de treino (κ); v do desvio atleta-dia; pesos t.
  const noiseStep = () => {
    const num = new Float64Array(nA);
    const den = new Float64Array(nA);
    const innov: { mean: number; n: number }[] = [];
    for (let a = 0; a < nA; a += 1) {
      for (let k = athAs[a]; k < asEnd[a]; k += 1) {
        if (!asW[k]) continue;
        let swr = 0;
        const n = t0[k + 1] - t0[k];
        for (let m = t0[k]; m < t0[k + 1]; m += 1) {
          const i = T[m];
          swr += w[i] * (y[i] - flev[k] - o[pair[i]] - xb[i] - shat[ses[i]]);
        }
        const mean = swr / asW[k];
        for (let m = t0[k]; m < t0[k + 1]; m += 1) {
          const i = T[m];
          num[a] += w[i] * (y[i] - flev[k] - o[pair[i]] - xb[i] - shat[ses[i]] - mean) ** 2;
        }
        den[a] += n - 1;
        if (Number.isFinite(fpv[k])) innov.push({ mean: mean + flev[k] - fpred[k], n: 1 / (sig2[a] / asW[k] + fpv[k]) });
      }
    }
    let cn = 0;
    let cd = 0;
    const gn = new Float64Array(nTg);
    const gd = new Float64Array(nTg);
    for (let a = 0; a < nA; a += 1) {
      cn += num[a];
      cd += den[a];
      gn[tg[a]] += num[a];
      gd[tg[a]] += den[a];
    }
    // O mesmo puxamento κ em cada nível: atleta → grupo de treino → clube → SIGMA0 (com poucos dados σ não colapsa).
    const pool = (n: number, d: number, parent: number) => Math.max((n + h.kappaScale * parent) / (d + h.kappaScale), FLOOR);
    sig2C = pool(cn, cd, SIGMA0);
    for (let g = 0; g < nTg; g += 1) sig2G[g] = pool(gn[g], gd[g], sig2C);
    for (let a = 0; a < nA; a += 1) sig2[a] = pool(num[a], den[a], sig2G[tg[a]]);
    v = ebTau2(innov, 1);
    for (const i of T) {
      const a = athlete[i];
      const r = y[i] - flev[pr.asOf[i]] - o[pair[i]] - xb[i] - shat[ses[i]];
      w[i] = robustWeight(r, Math.sqrt(sig2[a] + v), h.nu);
    }
  };

  for (let it = 0; it < h.iterations; it += 1) {
    formPass();
    offsetStep();
    betaStep();
    sessionStep();
    noiseStep();
  }
  formPass();
  // Contexto médio de cada atleta (horizontes sem plano).
  const athX = new Float64Array(nA * P);
  const athN = new Float64Array(nA);
  for (const i of T) {
    athN[athlete[i]] += 1;
    for (let j = 0; j < P; j += 1) athX[athlete[i] * P + j] += xs[i * P + j];
  }
  for (let a = 0; a < nA; a += 1) if (athN[a]) for (let j = 0; j < P; j += 1) athX[a * P + j] /= athN[a];
  return {
    D, center, isd, state, seenAth, seenTg, seenGroup, seenPair, c, cvar, o, ovar, b, bG, bClub, profile, tauO, tauC,
    beta, betaG, betaC, athX, shat, svar, sig2, sig2G, sig2C, v, prior, meanGamma, meanGl7,
  };
}

const sessionMean = (core: Core, focus: string, gl7: number) =>
  core.prior.gamma.has(normalizeFocus(focus)) || core.prior.gamma.has(UNKNOWN_FOCUS) ? sessionPriorMean(core.prior, focus, gl7) : core.meanGamma + core.prior.delta * gl7;

/** Os parâmetros de um atleta, com os do grupo de treino (ou do clube) quando ainda não tem treino. */
function athleteParams(pr: Prep, core: Core, a: number) {
  const g = pr.tg[a];
  const seen = core.seenAth[a] === 1;
  return {
    beta: seen ? core.beta.subarray(a * P, (a + 1) * P) : core.seenTg[g] ? core.betaG.subarray(g * P, (g + 1) * P) : core.betaC,
    sig2: seen ? core.sig2[a] : core.seenTg[g] ? core.sig2G[g] : core.sig2C,
    slope: seen ? core.b[a] : core.bG[g],
  };
}

function offsetOf(pr: Prep, core: Core, i: number, slope: number) {
  const q = pr.pair[i];
  const g = pr.grp[i];
  if (core.seenPair[q]) return { mean: core.o[q], var: core.ovar[q] };
  if (core.seenGroup[g]) return { mean: core.c[g] + slope * pr.groupLd[g], var: core.tauO + core.cvar[g] };
  return { mean: core.profile(g) + slope * pr.groupLd[g], var: core.tauO + core.tauC };
}

function contextOfRow(pr: Prep, core: Core, i: number, beta: Float64Array, mode: "row" | "mean" | "plan") {
  let s = 0;
  const a = pr.athlete[i];
  for (let j = 0; j < P; j += 1) {
    const own = (pr.x[i * P + j] - core.center[j]) * core.isd[j];
    const typical = core.seenAth[a] ? core.athX[a * P + j] : 0;
    s += beta[j] * (mode === "row" || (mode === "plan" && PLAN_COLUMNS.includes(j)) ? own : typical);
  }
  return s;
}

/** A forma de um atleta no dia `day`; sem forma ainda, a média das formas do grupo de treino (ou do clube). */
function formAt(pr: Prep, states: (FormState | null)[], a: number, day: number, h: V4Hyper): { mean: number; var: number } {
  const s = states[a];
  if (s) return formPredict(s, day, h.form);
  let sum = 0;
  let n = 0;
  for (const pass of [true, false]) {
    for (let j = 0; j < pr.nA; j += 1) {
      const sj = states[j];
      if (!sj || (pass && pr.tg[j] !== pr.tg[a])) continue;
      sum += formPredict(sj, day, h.form).mean;
      n += 1;
    }
    if (n) break;
  }
  return { mean: n ? sum / n : 0, var: h.form.p0Level };
}

/** Filtra uma sessão já passada: o efeito da sessão com todos os atletas e uma atualização da forma de cada um. */
function forwardSession(pr: Prep, core: Core, states: (FormState | null)[], s: number, h: V4Hyper) {
  const day = pr.sesDay[s];
  const m = sessionMean(core, pr.sesFocus[s], pr.sesGl7[s]);
  const items: { a: number; f: { mean: number; var: number }; r: number; sw: number; sig2: number }[] = [];
  for (const k of pr.sesAs[s]) {
    const a = pr.asAthlete[k];
    const par = athleteParams(pr, core, a);
    const f = formAt(pr, states, a, day, h);
    const scale = Math.sqrt(par.sig2 + core.v + f.var + core.prior.tau2);
    let sw = 0;
    let swe = 0;
    for (let i = pr.asStart[k]; i < pr.asStart[k + 1]; i += 1) {
      if (!Number.isFinite(pr.y[i])) continue;
      const e = pr.y[i] - f.mean - offsetOf(pr, core, i, par.slope).mean - contextOfRow(pr, core, i, par.beta, "row");
      const wi = robustWeight(e - m, scale, h.nu);
      sw += wi;
      swe += wi * e;
    }
    if (sw) items.push({ a, f, r: swe / sw, sw, sig2: par.sig2 });
  }
  if (!items.length) return;
  const post = sessionPosterior(core.prior, m, items.map((it) => ({ r: it.r, var: Math.max(it.sig2 / it.sw + core.v + it.f.var, FLOOR) })));
  for (const it of items) {
    const st = states[it.a] ?? formInit(it.f.mean, day, h.form);
    states[it.a] = formUpdate(st, { day, value: it.f.mean + it.r - post.mean, var: Math.max(it.sig2 / it.sw + core.v, FLOOR) }, h.form);
  }
}

/** Os resíduos de um atleta numa sessão, com σ² dentro da sessão e a variância partilhada por eles (v + forma [+ desvio]). */
export type RepEvidence = { residuals: number[]; sig2: number; extra: number };

/**
 * O efeito da sessão visto por uma rep: 1) os colegas (só as séries anteriores); 2) as reps anteriores do próprio.
 * Pesos t (robustWeight) à volta da média a priori de cada passo, como em forwardSession; a variância cresce com 1/w.
 */
export function repSessionPosterior(prior: SessionPrior, m: number, mates: RepEvidence[], own: RepEvidence, nu: number): { mean: number; var: number } {
  const items: { r: number; var: number }[] = [];
  for (const mate of mates) {
    const scale = Math.sqrt(mate.sig2 + mate.extra + prior.tau2);
    let sw = 0;
    let swe = 0;
    for (const e of mate.residuals) {
      const wi = robustWeight(e - m, scale, nu);
      sw += wi;
      swe += wi * e;
    }
    if (sw) items.push({ r: swe / sw, var: Math.max(mate.sig2 / sw + mate.extra, FLOOR) });
  }
  const step1 = sessionPosterior(prior, m, items);
  const tau2 = step1.var + own.extra;
  const scale = Math.sqrt(own.sig2 + tau2);
  const ownItems = own.residuals.map((r) => ({ r, var: Math.max(own.sig2, FLOOR) / robustWeight(r - step1.mean, scale, nu) }));
  return sessionPosterior({ ...prior, tau2 }, step1.mean, ownItems);
}

/** O v4 ajustado com as reps dos dias até `upToDay` (inclusive). */
export function fitV4(team: TeamData, upToDay: number, hyper: V4Hyper = V4_DEFAULT_HYPER): V4Fit {
  const pr = prepare(team);
  const core = fitCore(pr, upToDay, hyper);
  const fit: V4Fit = {
    upToDay,
    nu: hyper.nu,
    form: new Map(),
    offset: new Map(),
    groupMean: new Map(),
    slope: new Map(),
    beta: { center: [], club: [], group: new Map(), athlete: new Map() },
    sessionPrior: core?.prior ?? { gamma: new Map(), delta: 0, tau2: FLOOR },
    sessions: new Map(),
    sigma: new Map(),
    dayVar: core?.v ?? 0,
  };
  if (!core) return fit;
  const raw = (beta: ArrayLike<number>) => Array.from({ length: P }, (_, j) => beta[j] * core.isd[j]);
  fit.beta.center = [...core.center];
  fit.beta.club = raw(core.betaC);
  const tgName = new Map([...pr.ids.keys()].map((a) => [pr.tg[a], pr.team.athletes.get(pr.ids[a])?.group ?? ""]));
  for (let g = 0; g < pr.nTg; g += 1) if (core.seenTg[g]) fit.beta.group.set(tgName.get(g)!, raw(core.betaG.subarray(g * P)));
  pr.ids.forEach((id, a) => {
    if (!core.seenAth[a]) return;
    fit.form.set(id, core.state[a]!);
    fit.slope.set(id, core.b[a]);
    fit.sigma.set(id, Math.sqrt(core.sig2[a]));
    fit.beta.athlete.set(id, raw(core.beta.subarray(a * P)));
  });
  for (let q = 0; q < pr.nPair; q += 1) if (core.seenPair[q]) fit.offset.set(`${pr.ids[pr.pairAthlete[q]]}|${pr.groups[pr.pairGrp[q]]}`, { mean: core.o[q], var: core.ovar[q] });
  pr.groups.forEach((g, k) => core.seenGroup[k] && fit.groupMean.set(g, core.c[k]));
  for (let s = 0; s < pr.sesKey.length; s += 1) if (pr.sesDay[s] <= upToDay && core.svar[s]) fit.sessions.set(pr.sesKey[s], { mean: core.shat[s], var: core.svar[s] });
  return fit;
}

/** Previsões t de Student do v4 para todas as reps (planeadas incluídas), sem conformal. */
export function predictV4(team: TeamData, horizon: Horizon, hyper: V4Hyper = V4_DEFAULT_HYPER): Map<string, Prediction> {
  const out = new Map<string, Prediction>();
  const pr = prepare(team);
  if (!pr.N) return out;
  const anchor = team.anchorDay;
  const L = Int32Array.from(pr.rows, (row) => lastUsableDay(row, horizon, anchor));
  const order = Int32Array.from(pr.rows.keys()).sort((a, b) => L[a] - L[b]);
  const fitDayOf = (l: number) => (l - anchor <= hyper.refitDays ? l : anchor + Math.floor((l - anchor) / hyper.refitDays) * hyper.refitDays);
  const quantile = studentTQuantile(0.9, hyper.nu);
  const mode = horizon.kind === "lead" ? (horizon.planKnown ? "plan" : "mean") : "row";
  let core: Core | null = null;
  let coreDay = Number.NaN;
  let states: (FormState | null)[] = [];
  let cursor = 0;
  for (const i of order) {
    const l = L[i];
    const fd = fitDayOf(l);
    if (fd !== coreDay) {
      coreDay = fd;
      core = fitCore(pr, fd, hyper);
      states = core ? core.state.slice() : [];
      cursor = 0;
      while (cursor < pr.sessionOrder.length && pr.sesDay[pr.sessionOrder[cursor]] <= fd) cursor += 1;
    }
    if (!core) continue;
    while (cursor < pr.sessionOrder.length && pr.sesDay[pr.sessionOrder[cursor]] <= l) forwardSession(pr, core, states, pr.sessionOrder[cursor++], hyper);
    const a = pr.athlete[i];
    const t = pr.day[i];
    const par = athleteParams(pr, core, a);
    const f = formAt(pr, states, a, t, hyper);
    const off = offsetOf(pr, core, i, par.slope);
    const xb = contextOfRow(pr, core, i, par.beta, mode);
    const s = pr.ses[i];
    const m = mode === "mean" ? sessionMean(core, "", core.meanGl7) : sessionMean(core, pr.sesFocus[s], pr.sesGl7[s]);
    let mu = f.mean + off.mean + xb + m;
    let s2 = f.var + off.var + core.prior.tau2 + core.v + par.sig2;
    if (horizon.kind === "rep") {
      // Colegas: só as séries anteriores desta sessão; o próprio: as reps anteriores pela ordem nadada.
      const q = pr.rank[i];
      const mates: RepEvidence[] = [];
      for (const k of pr.sesAs[s]) {
        const j = pr.asAthlete[k];
        if (j === a) continue;
        const pj = athleteParams(pr, core, j);
        let fj: { mean: number; var: number } | null = null;
        const residuals: number[] = [];
        for (let r = pr.asStart[k]; r < pr.asStart[k + 1]; r += 1) {
          if (pr.rank[r] >= q || !Number.isFinite(pr.y[r])) continue;
          if (!fj) fj = formAt(pr, states, j, t, hyper);
          residuals.push(pr.y[r] - fj.mean - offsetOf(pr, core, r, pj.slope).mean - contextOfRow(pr, core, r, pj.beta, "row"));
        }
        if (fj) mates.push({ residuals, sig2: pj.sig2, extra: core.v + fj.var });
      }
      const residuals: number[] = [];
      for (let r = pr.asStart[pr.asOf[i]]; r < i; r += 1) {
        if (pr.rank[r] > q || !Number.isFinite(pr.y[r])) continue;
        residuals.push(pr.y[r] - f.mean - offsetOf(pr, core, r, par.slope).mean - contextOfRow(pr, core, r, par.beta, "row"));
      }
      const post = repSessionPosterior(core.prior, m, mates, { residuals, sig2: par.sig2, extra: core.v + f.var + off.var }, hyper.nu);
      mu = f.mean + off.mean + xb + post.mean;
      s2 = post.var + par.sig2;
    }
    const sd = Math.sqrt(s2);
    const mean = Math.exp(mu);
    out.set(pr.rows[i].log.id, { mean, sd: mean * sd, df: hyper.nu, lo: Math.exp(mu - quantile * sd), hi: Math.exp(mu + quantile * sd), nominal: 0.8 });
  }
  return out;
}
