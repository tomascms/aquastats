import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { checkCausality, HORIZONS, teamData, type Dataset } from "./backtest";
import { V1, V3 } from "./registry";

/*
 * Golden do v3.0 (pré-registo v3, Adenda A2 (iii)): saída do Python (ml/src/aquastats_ml/v3_site.py golden) sobre um
 * recorte de tune5 5001 (3 atletas de menor id que cobrem ≥ 2 células R17, 21 dias, 2 séries por sessão).
 * O v1.0.1 corre aqui sobre o mesmo recorte; o pacote 1 tem de bater com o Python a 1e-6 s em mean, lo e hi.
 */
const FIXTURE = JSON.parse(readFileSync(join(__dirname, "v3.fixture.json"), "utf8")) as {
  dataset: Dataset;
  expected: Record<string, [mean: number, lo: number, hi: number, v1Mean: number]>;
};
const team = teamData(FIXTURE.dataset);

describe("v3.0 = v1.0.1 + pacote 1 com o descanso do site", () => {
  it("golden: igual à saída Python a 1e-6 s em mean, lo e hi por rep", () => {
    const out = V3.predict(team, HORIZONS.day);
    const expected = Object.entries(FIXTURE.expected);
    let worst = 0;
    for (const [id, [mean, lo, hi]] of expected) {
      const p = out.get(id);
      assert.ok(p, `sem previsão para ${id}`);
      worst = Math.max(worst, Math.abs(p.mean - mean), Math.abs(p.lo! - lo), Math.abs(p.hi! - hi));
    }
    assert.ok(worst <= 1e-6, `max |Δ| = ${worst} s`);
    // O golden não é vazio: o pacote 1 mexe em parte das reps e deixa as outras (sem descanso) iguais ao v1.0.1.
    const moved = expected.filter(([, [mean, , , v1]]) => Math.abs(mean - v1) > 1e-3).length;
    assert.ok(moved > 100 && moved < expected.length, `${moved} de ${expected.length} reps corrigidas`);
  });

  it("fora do horizonte dia devolve o v1.0.1 sem alteração", () => {
    assert.deepEqual(V3.predict(team, HORIZONS.rep), V1.predict(team, HORIZONS.rep));
  });

  it("sem fuga no horizonte dia (o ritmo e β só de dias anteriores)", () => {
    assert.deepEqual(checkCausality(V3, team, HORIZONS.day), []);
  });
});
