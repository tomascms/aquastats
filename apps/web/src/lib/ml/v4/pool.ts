/** Normal-normal shrinkage: posterior of a group mean given its sum of n observations (noise sigma2) and a N(priorMean, tau2) prior. */
export function shrink(sum: number, n: number, sigma2: number, priorMean: number, tau2: number): { mean: number; var: number } {
  const precision = n / sigma2 + 1 / tau2;
  // Algebraically (sum/s2 + m/t2)/precision, written as m + correction so n = 0 returns m exactly.
  return { mean: priorMean + (sum - n * priorMean) / sigma2 / precision, var: 1 / precision };
}

/**
 * Between-group variance by method of moments: unweighted sample variance of the
 * group means minus the average sampling variance sigma2/n, floored at 1e-8.
 */
export function ebTau2(groups: { mean: number; n: number }[], sigma2: number): number {
  const k = groups.length;
  if (k < 2) return 1e-8;
  const m = groups.reduce((s, g) => s + g.mean, 0) / k;
  const s2 = groups.reduce((s, g) => s + (g.mean - m) ** 2, 0) / (k - 1);
  const sampling = groups.reduce((s, g) => s + sigma2 / Math.max(g.n, 1), 0) / k;
  return Math.max(1e-8, s2 - sampling);
}
