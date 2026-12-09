import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { REDE_BASE_VERSION } from "./base";
import { REDE_COLUMNS, REDE_FEATURE_VERSION } from "./features";
import { loadRedeModel } from "./model-cache";
import type { RedeModel } from "./trees";

// Cache Storage em memória (o node não a tem): o mínimo que loadRedeModel usa.
let store: Map<string, Response>;
const realFetch = globalThis.fetch;
const g = globalThis as { caches?: unknown };
beforeEach(() => {
  store = new Map();
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => void store.set(key, response),
    delete: async (key: string) => store.delete(key),
  };
  g.caches = { open: async () => cache };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete g.caches;
});

const model = (over: Partial<RedeModel> = {}): RedeModel => ({
  modelo: "2026-12-08T03:30:00+00:00",
  featureVersion: REDE_FEATURE_VERSION,
  baseVersion: REDE_BASE_VERSION,
  columns: [...REDE_COLUMNS],
  categorical: [],
  dump: { tree_info: [{ tree_structure: { split_feature: 0, threshold: 1, decision_type: "<=", default_left: true, missing_type: "NaN", internal_value: 0, left_child: { leaf_value: 0.01 }, right_child: { leaf_value: -0.01 } } }] },
  conformal: 1.2,
  ...over,
});
const served = (body: RedeModel, etag = 'W/"rede-1-t"') => Response.json(body, { headers: { etag } });
const stored = (body: RedeModel, etag = 'W/"rede-1-t"') => store.set("/api/v1/ml/rede/model", served(body, etag));

describe("modelo da rede no aparelho", () => {
  it("guarda o modelo servido e revalida-o com If-None-Match (304 → o guardado)", async () => {
    globalThis.fetch = (async () => served(model())) as typeof fetch;
    assert.equal((await loadRedeModel())?.conformal, 1.2);
    let sent: string | null = null;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent = new Headers(init.headers).get("if-none-match");
      return new Response(null, { status: 304 });
    }) as typeof fetch;
    assert.equal((await loadRedeModel())?.conformal, 1.2);
    assert.equal(sent, 'W/"rede-1-t"');
  });

  it("sem rede (fetch rejeita) devolve o guardado", async () => {
    stored(model({ conformal: 1.5 }));
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    assert.equal((await loadRedeModel())?.conformal, 1.5);
  });

  it("modelo guardado de outra versão das features (app atualizada) → null, nunca árvores com colunas trocadas", async () => {
    stored(model({ featureVersion: "0" }));
    globalThis.fetch = (async () => new Response(null, { status: 304 })) as typeof fetch;
    assert.equal(await loadRedeModel(), null);
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    assert.equal(await loadRedeModel(), null);
  });

  it("outra versão da base → null", async () => {
    globalThis.fetch = (async () => served(model({ baseVersion: "1.0.0" }))) as typeof fetch;
    assert.equal(await loadRedeModel(), null);
  });

  it("204 (sem modelo na rede) → null e apaga o guardado", async () => {
    stored(model());
    globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch;
    assert.equal(await loadRedeModel(), null);
    assert.equal(store.size, 0);
  });

  it("cópia guardada corrompida ou null → null e apagada, em vez de falhar em todas as visitas", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    for (const body of ["{corrompido", "null"]) {
      store.set("/api/v1/ml/rede/model", new Response(body, { headers: { etag: 'W/"rede-1-t"' } }));
      assert.equal(await loadRedeModel(), null);
      assert.equal(store.size, 0);
    }
  });

  it("modelo malformado (sem árvores, nó partido, colunas trocadas, fator inválido) → null, como sem modelo", async () => {
    const leaf = { leaf_value: 0.01 };
    const split = (over: object) => ({ tree_structure: { split_feature: 0, threshold: 1, decision_type: "<=", default_left: true, missing_type: "NaN", internal_value: 0, left_child: leaf, right_child: leaf, ...over } });
    const bad: Partial<RedeModel>[] = [
      { dump: {} as RedeModel["dump"] },
      { dump: { tree_info: "x" } as unknown as RedeModel["dump"] },
      { dump: { tree_info: [{}] } as unknown as RedeModel["dump"] },
      { dump: { tree_info: [split({ right_child: undefined })] } as RedeModel["dump"] },
      { dump: { tree_info: [split({ left_child: {} })] } as RedeModel["dump"] },
      { dump: { tree_info: [split({ split_feature: REDE_COLUMNS.length })] } as RedeModel["dump"] },
      { columns: [...REDE_COLUMNS].reverse() },
      { columns: REDE_COLUMNS.slice(1) },
      { conformal: Number.NaN },
      { conformal: "1.2" as unknown as number },
    ];
    for (const over of bad) {
      globalThis.fetch = (async () => served(model(over))) as typeof fetch;
      assert.equal(await loadRedeModel(), null, JSON.stringify(over));
    }
  });

  it("modelo novo substitui o guardado", async () => {
    stored(model({ conformal: 1.1 }), 'W/"rede-1-t"');
    globalThis.fetch = (async () => served(model({ conformal: 1.3 }), 'W/"rede-2-t"')) as typeof fetch;
    assert.equal((await loadRedeModel())?.conformal, 1.3);
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    assert.equal((await loadRedeModel())?.conformal, 1.3);
  });
});
