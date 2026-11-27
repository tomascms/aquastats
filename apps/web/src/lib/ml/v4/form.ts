// Forma do atleta: local linear trend amortecido (filtro de Kalman) sobre log-tempo.
// Estado (nível, tendência); F = [[1, φ], [0, φ]]; P row-major [p00, p01, p10, p11].

export type FormParams = { qLevel: number; qTrend: number; phi: number; p0Level: number; p0Trend: number };
export type FormState = { day: number; level: number; trend: number; P: [number, number, number, number] };

export function formInit(level: number, day: number, p: FormParams): FormState {
  return { day, level, trend: 0, P: [p.p0Level, 0, 0, p.p0Trend] };
}

// Propaga h >= 0 dias, um de cada vez.
function propagate(s: FormState, h: number, p: FormParams): FormState {
  let { level, trend } = s;
  let [p00, p01, , p11] = s.P;
  const phi = p.phi;
  for (let i = 0; i < h; i++) {
    level += phi * trend;
    trend *= phi;
    const a0 = p00 + phi * p01; // linha 0 de F·P: [a0, a1]
    const a1 = p01 + phi * p11;
    const n00 = a0 + phi * a1 + p.qLevel;
    const n01 = phi * a1;
    const n11 = phi * phi * p11 + p.qTrend;
    p00 = n00;
    p01 = n01;
    p11 = n11;
  }
  return { day: s.day + h, level, trend, P: [p00, p01, p01, p11] };
}

export function formPredict(s: FormState, day: number, p: FormParams): { mean: number; var: number } {
  const h = Math.max(0, day - s.day);
  const n = propagate(s, h, p);
  return { mean: n.level, var: n.P[0] };
}

export function formUpdate(
  s: FormState,
  obs: { day: number; value: number; var: number },
  p: FormParams,
): FormState {
  const n = propagate(s, Math.max(0, obs.day - s.day), p);
  const [p00, p01, , p11] = n.P;
  const S = p00 + obs.var;
  const k0 = p00 / S;
  const k1 = p01 / S;
  const r = obs.value - n.level;
  return {
    day: obs.day,
    level: n.level + k0 * r,
    trend: n.trend + k1 * r,
    P: [(1 - k0) * p00, (1 - k0) * p01, (1 - k0) * p01, p11 - k1 * p01],
  };
}

/**
 * Suavizador RTS: o nível de cada estado filtrado (por ordem do tempo, saídas de formUpdate) dadas todas as observações.
 * O último é o filtrado; entre k e k + 1 a transição é F^h = [[1, e], [0, g]], e = φ + … + φ^h, g = φ^h.
 */
export function formSmooth(filtered: FormState[], p: FormParams): number[] {
  const n = filtered.length;
  const out = new Array<number>(n);
  if (!n) return out;
  let level = filtered[n - 1].level;
  let trend = filtered[n - 1].trend;
  out[n - 1] = level;
  for (let k = n - 2; k >= 0; k--) {
    const f = filtered[k];
    const h = Math.max(0, filtered[k + 1].day - f.day);
    const pred = propagate(f, h, p);
    let g = 1;
    let e = 0;
    for (let i = 0; i < h; i++) {
      g *= p.phi;
      e += g;
    }
    // J = P_f·F^hᵀ·P_pred⁻¹
    const [f00, f01, , f11] = f.P;
    const c00 = f00 + e * f01;
    const c01 = g * f01;
    const c10 = f01 + e * f11;
    const c11 = g * f11;
    const [q00, q01, , q11] = pred.P;
    const det = q00 * q11 - q01 * q01;
    const dl = level - pred.level;
    const dt = trend - pred.trend;
    level = f.level + ((c00 * q11 - c01 * q01) * dl + (c01 * q00 - c00 * q01) * dt) / det;
    trend = f.trend + ((c10 * q11 - c11 * q01) * dl + (c11 * q00 - c10 * q01) * dt) / det;
    out[k] = level;
  }
  return out;
}

export function robustWeight(r: number, scale: number, nu: number): number {
  return (nu + 1) / (nu + (r / scale) ** 2);
}
