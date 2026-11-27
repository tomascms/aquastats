import { ebTau2 } from "./pool";

export type SessionPrior = { gamma: Map<string, number>; delta: number; tau2: number };

const UNKNOWN = "desconhecido";

/** NFD, no accents, lowercase, trimmed, single spaces; empty becomes "desconhecido". */
export function normalizeFocus(focus: string): string {
  const f = focus.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
  return f === "" ? UNKNOWN : f;
}

export function sessionPriorMean(prior: SessionPrior, focus: string, groupLoad7: number): number {
  return (prior.gamma.get(normalizeFocus(focus)) ?? prior.gamma.get(UNKNOWN) ?? 0) + prior.delta * groupLoad7;
}

/** Normal-normal posterior of the session effect; each residual carries its own variance. */
export function sessionPosterior(
  prior: SessionPrior,
  priorMean: number,
  residuals: { r: number; var: number }[],
): { mean: number; var: number } {
  if (residuals.length === 0) return { mean: priorMean, var: prior.tau2 };
  let precision = 1 / prior.tau2;
  let weighted = priorMean / prior.tau2;
  for (const { r, var: v } of residuals) {
    precision += 1 / v;
    weighted += r / v;
  }
  return { mean: weighted / precision, var: 1 / precision };
}

/**
 * Weighted least squares (weights n): one gamma per normalized focus (one-hot, no
 * intercept) plus delta on groupLoad7. A tiny ridge on delta keeps it 0, not NaN,
 * when the load has no within-type variation. tau2 = ebTau2 of the post-fit residuals.
 */
export function fitSessionPrior(
  sessions: { focus: string; groupLoad7: number; residualMean: number; n: number }[],
  sigma2: number,
): SessionPrior {
  const foci = [...new Set(sessions.map((s) => normalizeFocus(s.focus)))];
  const p = foci.length + 1;
  const A = Array.from({ length: p }, () => new Array<number>(p + 1).fill(0));
  for (const s of sessions) {
    const x = new Array<number>(p).fill(0);
    x[foci.indexOf(normalizeFocus(s.focus))] = 1;
    x[p - 1] = s.groupLoad7;
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) A[i][j] += s.n * x[i] * x[j];
      A[i][p] += s.n * x[i] * s.residualMean;
    }
  }
  A[p - 1][p - 1] += 1e-12 * (A[p - 1][p - 1] + 1);
  // Gauss-Jordan with partial pivoting.
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c] || 1e-300;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (f !== 0) for (let j = c; j <= p; j++) A[r][j] -= f * A[c][j];
    }
  }
  const coef = A.map((row, i) => row[p] / (row[i] || 1e-300));
  const gamma = new Map(foci.map((f, i) => [f, coef[i]] as [string, number]));
  const delta = coef[p - 1];
  const tau2 = ebTau2(
    sessions.map((s) => ({ mean: s.residualMean - gamma.get(normalizeFocus(s.focus))! - delta * s.groupLoad7, n: s.n })),
    sigma2,
  );
  return { gamma, delta, tau2 };
}
