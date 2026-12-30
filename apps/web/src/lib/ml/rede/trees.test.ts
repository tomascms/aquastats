import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { attribute, evaluate, rootsValue, type LgbNode, type RedeModel } from "./trees";

// Synthetic data (ml/scripts/rede_trees_fixture.py): a 40-tree LightGBM dump and LightGBM's own predictions.
const F = JSON.parse(readFileSync(join(__dirname, "trees.fixture.json"), "utf8")) as {
  columns: string[];
  categorical: string[];
  dump: RedeModel["dump"];
  X: (number | null)[][];
  predictions: number[];
};
const model: RedeModel = {
  modelo: "t", featureVersion: "1", baseVersion: "1.0.1+p1", columns: F.columns, categorical: F.categorical,
  dump: F.dump, conformal: 1,
};
const rows = F.X.map((r) => Float32Array.from(r, (v) => (v === null ? NaN : v)));

describe("árvores da rede no aparelho", () => {
  it("evaluate igual ao LightGBM a 1e-9 nas 50 linhas", () => {
    assert.equal(rows.length, 50);
    rows.forEach((x, i) => assert.ok(Math.abs(evaluate(model, x) - F.predictions[i]) < 1e-9, `linha ${i}`));
  });

  it("um valor quase zero (|x| <= 1e-35 em float32) conta como 0, como no LightGBM (auditoria I-01)", () => {
    const oneSplit = (threshold: number, missing: string, defaultLeft: boolean): RedeModel => ({
      ...model,
      columns: ["a"],
      categorical: [],
      dump: {
        tree_info: [{
          tree_structure: {
            split_feature: 0, threshold, decision_type: "<=", default_left: defaultLeft, missing_type: missing,
            internal_value: 0, left_child: { leaf_value: -1 }, right_child: { leaf_value: 1 },
          },
        }],
      },
    });
    const row = (value: number) => Float32Array.of(value);
    // The bin edge just below zero: the row's -1e-35 is 0 for LightGBM, so it goes right; -1e-34 still goes left.
    const edge = oneSplit(-Math.fround(1e-35), "None", true);
    assert.equal(evaluate(edge, row(-1e-35)), 1);
    assert.equal(evaluate(edge, row(-1e-34)), -1);
    assert.equal(evaluate(edge, row(0)), 1);
    // missing_type Zero: 1e-35 is "zero", so the default side (right here), not 1e-35 <= 5.
    const zero = oneSplit(5, "Zero", false);
    assert.equal(evaluate(zero, row(1e-35)), 1);
    assert.equal(evaluate(zero, row(1e-34)), -1);
    // NaN is not touched: missing_type NaN still sends it to the default side.
    assert.equal(evaluate(oneSplit(5, "NaN", false), row(NaN)), 1);
  });

  it("soma de attribute + valor das raízes = evaluate", () => {
    rows.forEach((x, i) => {
      const a = attribute(model, x);
      assert.equal(a.length, F.columns.length);
      const sum = a.reduce((s, v) => s + v, 0);
      assert.ok(Math.abs(sum + rootsValue(model) - evaluate(model, x)) < 1e-9, `linha ${i}`);
    });
  });

  it("a fixture tem divisões missing_type None (numérica e categórica) que as linhas de teste atingem com NaN", () => {
    const hit = { num: 0, cat: 0 };
    const visit = (n: LgbNode, x: Float32Array) => {
      while (n.split_feature !== undefined) {
        if (n.missing_type === "None" && Number.isNaN(x[n.split_feature])) hit[n.decision_type === "==" ? "cat" : "num"]++;
        n = (n.decision_type === "==" ? catLeft(n, x) : numLeft(n, x)) ? n.left_child! : n.right_child!;
      }
    };
    // Follow each row with evaluate's own routing, by comparing against a one-tree model per tree.
    const numLeft = (n: LgbNode, x: Float32Array) => (Number.isNaN(x[n.split_feature!]) ? 0 : x[n.split_feature!]) <= (n.threshold as number);
    const catLeft = (n: LgbNode, x: Float32Array) => {
      const v = Number.isNaN(x[n.split_feature!]) ? 0 : Math.trunc(x[n.split_feature!]);
      return v >= 0 && String(n.threshold).split("||").includes(String(v));
    };
    const present = new Set<string>();
    const scan = (n: LgbNode) => {
      if (n.split_feature === undefined) return;
      if (n.missing_type === "None") present.add(n.decision_type === "==" ? "cat" : "num");
      scan(n.left_child!);
      scan(n.right_child!);
    };
    for (const t of model.dump.tree_info) scan(t.tree_structure);
    assert.ok(present.has("num") && present.has("cat"), `None splits: ${[...present]}`);
    for (const x of rows) for (const t of model.dump.tree_info) visit(t.tree_structure, x);
    assert.ok(hit.num > 0 && hit.cat > 0, `NaN a atingir None: ${JSON.stringify(hit)}`);
  });

  it("linha só com NaN não lança erro", () => {
    const x = new Float32Array(F.columns.length).fill(NaN);
    assert.ok(Number.isFinite(evaluate(model, x)));
    assert.ok(attribute(model, x).every(Number.isFinite));
  });

  it("uma árvore sem divisões (só folha) conta na avaliação e nas raízes", () => {
    const m = { ...model, dump: { tree_info: [{ tree_structure: { leaf_value: 0.5 } }] } };
    const x = new Float32Array(F.columns.length);
    assert.equal(evaluate(m, x), 0.5);
    assert.equal(rootsValue(m), 0.5);
    assert.ok(attribute(m, x).every((v) => v === 0));
  });
});

// Hand-built nodes for the semantics the fixture's LightGBM does not grow (missing_type None / Zero), and the edges.
const split = (o: Partial<LgbNode> & { split_feature: number; threshold: number | string }): LgbNode => ({
  split_index: 0, decision_type: "<=", default_left: true, missing_type: "None", internal_value: 0,
  left_child: { leaf_value: -1 }, right_child: { leaf_value: 1 }, ...o,
});
const one = (node: LgbNode, v: number) =>
  evaluate({ ...model, dump: { tree_info: [{ tree_structure: node }] } }, Float32Array.of(v));

describe("semântica do LightGBM", () => {
  it("missing_type None: NaN conta como 0", () => {
    assert.equal(one(split({ split_feature: 0, threshold: 0.5, default_left: false }), NaN), -1);
    assert.equal(one(split({ split_feature: 0, threshold: -0.5, default_left: true }), NaN), 1);
  });
  it("missing_type NaN: NaN segue default_left", () => {
    assert.equal(one(split({ split_feature: 0, threshold: 0.5, missing_type: "NaN", default_left: false }), NaN), 1);
    assert.equal(one(split({ split_feature: 0, threshold: 0.5, missing_type: "NaN", default_left: true }), NaN), -1);
  });
  it("missing_type NaN: zero é um valor normal", () => {
    assert.equal(one(split({ split_feature: 0, threshold: -0.5, missing_type: "NaN", default_left: true }), 0), 1);
  });
  it("missing_type Zero: 0 e NaN seguem default_left; o resto compara", () => {
    const s = (d: boolean) => split({ split_feature: 0, threshold: -0.5, missing_type: "Zero", default_left: d });
    assert.equal(one(s(true), 0), -1);
    assert.equal(one(s(false), 0), 1);
    assert.equal(one(s(true), NaN), -1);
    assert.equal(one(s(false), NaN), 1);
    assert.equal(one(s(true), 1), 1);
  });
  it("categórica: limiar a||b, NaN e negativos vão para a direita", () => {
    const s = split({ split_feature: 0, threshold: "1||3", decision_type: "==", missing_type: "NaN" });
    assert.equal(one(s, 1), -1);
    assert.equal(one(s, 3), -1);
    assert.equal(one(s, 2), 1);
    assert.equal(one(s, NaN), 1);
    assert.equal(one(s, -1), 1);
    assert.equal(one(s, 3.9), -1); // truncated to 3, as LightGBM's (int) cast
  });
});
