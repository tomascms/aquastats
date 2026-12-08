import { apiResponse } from "../../api";
import { REDE_BASE_VERSION } from "./base";
import { REDE_FEATURE_VERSION } from "./features";
import type { RedeModel } from "./trees";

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

/** Null when the network has no model yet, or when the model was built for other features or another base (e.g. after
 * an app update): the trees would then read the wrong columns, so the screen uses the base. */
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
  return model.featureVersion === REDE_FEATURE_VERSION && model.baseVersion === REDE_BASE_VERSION ? model : null;
}
