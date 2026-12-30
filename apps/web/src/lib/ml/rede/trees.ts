// The network model's trees on the device: LightGBM's `dump_model()` (as GET /api/v1/ml/rede/model returns it),
// evaluated and explained here, matching LightGBM's own prediction (tree.h: NumericalDecision / CategoricalDecision).

export type LgbNode = {
  split_index?: number;
  split_feature?: number;
  threshold?: number | string; // number for "<=", "a||b" for "=="
  decision_type?: string;
  default_left?: boolean;
  missing_type?: string; // "None" | "Zero" | "NaN"
  internal_value?: number;
  left_child?: LgbNode;
  right_child?: LgbNode;
  leaf_value?: number;
};
export type LgbDump = { tree_info: { tree_structure: LgbNode }[] };
export type RedeModel = {
  modelo: string;
  featureVersion: string;
  baseVersion: string;
  columns: string[];
  categorical: string[];
  dump: LgbDump;
  conformal: number;
};

// LightGBM's kZeroThreshold is the float literal 1e-35f: 1.0000000180025095e-35 as a double. The rows are float32 here
// too, so 1e-35 as a double would leave a row's own -1e-35 on the other side of the bin edge at -1e-35.
const K_ZERO = Math.fround(1e-35);

const isLeaf = (n: LgbNode) => n.split_feature === undefined;
const valueOf = (n: LgbNode) => (isLeaf(n) ? n.leaf_value! : n.internal_value!);

function goesLeft(n: LgbNode, x: Float32Array): boolean {
  let v = x[n.split_feature!];
  // LightGBM drops |x| <= kZeroThreshold from the row before predicting (c_api RowFunctionFromDenseMatric): read as 0.
  if (Math.abs(v) <= K_ZERO) v = 0;
  const missing = n.missing_type ?? "None";
  if (n.decision_type === "==") {
    if (Number.isNaN(v)) {
      if (missing === "NaN") return false;
      v = 0;
    }
    const code = Math.trunc(v); // (int) cast
    if (code < 0) return false;
    return String(n.threshold).split("||").includes(String(code));
  }
  if (Number.isNaN(v) && missing !== "NaN") v = 0;
  if ((missing === "Zero" && v >= -K_ZERO && v <= K_ZERO) || (missing === "NaN" && Number.isNaN(v))) return n.default_left!;
  return v <= (n.threshold as number);
}

/** The sum of the leaves the row reaches. */
export function evaluate(model: RedeModel, x: Float32Array): number {
  let sum = 0;
  for (const { tree_structure } of model.dump.tree_info) {
    let n = tree_structure;
    while (!isLeaf(n)) n = goesLeft(n, x) ? n.left_child! : n.right_child!;
    sum += n.leaf_value!;
  }
  return sum;
}

/** The expected value of the roots: the sum over trees of each root's value. */
export function rootsValue(model: RedeModel): number {
  let sum = 0;
  for (const { tree_structure } of model.dump.tree_info) sum += valueOf(tree_structure);
  return sum;
}

/** Path attribution per column: at each split, the change in node value goes to the split's feature. Sums to
 * evaluate(x) − rootsValue. (Not TreeSHAP, which the server's `porque` uses.) */
export function attribute(model: RedeModel, x: Float32Array): Float64Array {
  const out = new Float64Array(model.columns.length);
  for (const { tree_structure } of model.dump.tree_info) {
    let n = tree_structure;
    while (!isLeaf(n)) {
      const next = goesLeft(n, x) ? n.left_child! : n.right_child!;
      out[n.split_feature!] += valueOf(next) - valueOf(n);
      n = next;
    }
  }
  return out;
}
