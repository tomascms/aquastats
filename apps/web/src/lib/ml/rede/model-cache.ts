import { apiResponse } from "../../api";
import { REDE_BASE_VERSION } from "./base";
import { REDE_COLUMNS, REDE_FEATURE_VERSION } from "./features";
import type { LgbNode, RedeModel } from "./trees";

/*
 * The network model on this device (spec §6.5): the HTTP response itself in Cache Storage, ETag included, so it is
 * revalidated with If-None-Match (304 = keep) and used as stored when offline. Cache Storage, not IndexedDB: it keeps
 * the response with its ETag without database code (plan decision).
 */

const MODEL = "/api/v1/ml/rede/model";

/** The device's "aq-rede" cache; undefined where the browser has none (http, some private modes). */
export async function openRedeCache(): Promise<Cache | undefined> {
  if (typeof caches === "undefined") return undefined;
  return caches.open("aq-rede").catch(() => undefined);
}

/** A node the tree walk (trees.ts) can follow to a leaf: a leaf value, or a column of REDE_COLUMNS and two such children. */
function wellFormed(node: LgbNode | undefined): boolean {
  if (!node || typeof node !== "object") return false;
  if (node.split_feature === undefined) return typeof node.leaf_value === "number";
  return Number.isInteger(node.split_feature) && node.split_feature >= 0 && node.split_feature < REDE_COLUMNS.length && wellFormed(node.left_child) && wellFormed(node.right_child);
}

/** The model as the device reads it: the columns in REDE_COLUMNS order, every tree walkable, a finite conformal factor. */
function usable(model: RedeModel): boolean {
  return (
    Array.isArray(model.columns) &&
    model.columns.length === REDE_COLUMNS.length &&
    model.columns.every((name, i) => name === REDE_COLUMNS[i]) &&
    Array.isArray(model.dump?.tree_info) &&
    model.dump.tree_info.every((tree) => wellFormed(tree?.tree_structure)) &&
    typeof model.conformal === "number" &&
    Number.isFinite(model.conformal)
  );
}

/** Null when the network has no model yet, when the model was built for other features or another base (e.g. after
 * an app update: the trees would then read the wrong columns), or when it is malformed (a bad model would make the
 * day's ledger job throw, and those predictions are recorded only on the day): the screen and the ledger use the base. */
export async function loadRedeModel(): Promise<RedeModel | null> {
  const cache = await openRedeCache();
  let response = await cache?.match(MODEL);
  try {
    const etag = response?.headers.get("etag");
    const fresh = await apiResponse(MODEL, { cache: "no-store", headers: etag ? { "If-None-Match": etag } : {} });
    if (fresh.status === 204) {
      await cache?.delete(MODEL);
      return null;
    }
    if (fresh.status === 200) {
      await cache?.put(MODEL, fresh.clone());
      response = fresh;
    }
  } catch {
    // Offline: the stored model.
  }
  if (!response) return null;
  const model = (await response.json().catch(() => null)) as RedeModel | null;
  if (!model || typeof model !== "object") {
    await cache?.delete(MODEL); // a corrupt copy would fail on every visit; the next one fetches it again
    return null;
  }
  return model.featureVersion === REDE_FEATURE_VERSION && model.baseVersion === REDE_BASE_VERSION && usable(model) ? model : null;
}
