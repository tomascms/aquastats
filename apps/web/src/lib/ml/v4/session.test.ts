import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSessionPrior, normalizeFocus, sessionPosterior, sessionPriorMean, type SessionPrior } from "./session";

const prior: SessionPrior = {
  gamma: new Map([["desconhecido", 0.01], ["limiar", 0.02]]),
  delta: 0.001,
  tau2: 0.04,
};

test("sessão sem colegas usa só o próprio", () => {
  const one = sessionPosterior(prior, 0, [{ r: 0.1, var: 0.04 }]);
  assert.ok(Number.isFinite(one.mean) && one.mean > 0 && one.mean < 0.1);
  assert.ok(one.var < prior.tau2);
  assert.deepEqual(sessionPosterior(prior, 0.3, []), { mean: 0.3, var: prior.tau2 });
});

test("focus vazio vai para desconhecido", () => {
  assert.equal(sessionPriorMean(prior, "", 0), prior.gamma.get("desconhecido"));
  assert.equal(sessionPriorMean(prior, "Nunca visto", 0), prior.gamma.get("desconhecido"));
  assert.ok(Math.abs(sessionPriorMean(prior, " LÍMIAR ", 10) - 0.03) < 1e-12);
});

test("normalizeFocus junta acentos, caixa e espaços", () => {
  const f = normalizeFocus("Limiar");
  assert.equal(f, "limiar");
  assert.equal(normalizeFocus(" limiar "), f);
  assert.equal(normalizeFocus("LÍMIAR"), f);
  assert.equal(normalizeFocus("Aeróbio  base"), "aerobio base");
  assert.equal(normalizeFocus("  "), "desconhecido");
});

test("fitSessionPrior recupera γ e δ", () => {
  const g: Record<string, number> = { Aeróbio: 0, Limiar: 0.02 };
  const sessions = [];
  for (let i = 0; i < 40; i++) {
    const focus = i % 2 ? "Limiar" : "Aeróbio";
    const groupLoad7 = (i % 7) * 3 + (i % 3);
    sessions.push({ focus, groupLoad7, residualMean: g[focus] + 0.001 * groupLoad7, n: 3 + (i % 5) });
  }
  const fit = fitSessionPrior(sessions, 0.05);
  assert.ok(Math.abs(fit.gamma.get("limiar")! - 0.02) < 1e-6);
  assert.ok(Math.abs(fit.gamma.get("aerobio")! - 0) < 1e-6);
  assert.ok(Math.abs(fit.delta - 0.001) < 1e-6);
  assert.ok(fit.tau2 >= 1e-8);
});

test("fitSessionPrior sem variação de carga não dá NaN", () => {
  const fit = fitSessionPrior(
    [
      { focus: "a", groupLoad7: 5, residualMean: 0.1, n: 2 },
      { focus: "a", groupLoad7: 5, residualMean: 0.2, n: 2 },
    ],
    1,
  );
  assert.ok(Number.isFinite(fit.delta) && Number.isFinite(fit.gamma.get("a")!));
});
