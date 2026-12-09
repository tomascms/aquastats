import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { buildTimeDraft, isTimeComplete, isTimeConfirmed, cancelDelayedTimeSave, flushAllTimeSaves, listScheduledTimeKeys, scheduleTimeSave, withDeleteConfirmed, type TimeSavePayload } from "./time-save";
import type { TimeLog } from "./types";

const draft = (deleting: boolean): TimeSavePayload => ({ payload: {}, logKey: "w:b:a:1", deleting, idempotencyKey: deleting ? "t-del" : "t-save" });
const queued = (key: string) => listScheduledTimeKeys().filter((item) => item === key).length;

describe("apagar tempo com Desfazer", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
  afterEach(() => mock.timers.reset());

  it("só envia o apagar depois de 5 s sem Desfazer", async () => {
    let sent = 0;
    const done = scheduleTimeSave("k1", draft(true), async () => void sent++, { delayMs: 5000 });
    mock.timers.tick(4999);
    assert.equal(sent, 0);
    mock.timers.tick(1);
    await done;
    assert.equal(sent, 1);
    assert.equal(cancelDelayedTimeSave("k1"), false); // already sent: nothing left to cancel
  });

  it("Desfazer cancela o apagar: nada é enviado e a gravação não fica pendurada", async () => {
    let sent = 0;
    const done = scheduleTimeSave("k2", draft(true), async () => void sent++, { delayMs: 5000 });
    assert.equal(cancelDelayedTimeSave("k2"), true);
    mock.timers.tick(10_000);
    await done;
    assert.equal(sent, 0);
    assert.equal(queued("k2"), 0);
  });

  it("apagar e Desfazer depois de a rede falhar: o tempo volta à fila uma só vez", async () => {
    let online = false;
    let saves = 0;
    let deletes = 0;
    const save = async () => {
      saves++;
      if (!online) throw new Error("offline");
    };
    await assert.rejects(scheduleTimeSave("k3", draft(false), save, { immediate: true }));
    assert.equal(queued("k3"), 1); // the failed save waits for a retry

    const removed = scheduleTimeSave("k3", draft(true), async () => void deletes++, { delayMs: 5000 });
    assert.equal(cancelDelayedTimeSave("k3"), true);
    await removed;
    assert.equal(queued("k3"), 1); // back to the failed save, not duplicated

    online = true;
    await flushAllTimeSaves();
    assert.equal(deletes, 0);
    assert.equal(saves, 2); // the first failed attempt + one retry
    assert.equal(queued("k3"), 0);
  });

  it("uma edição nova no mesmo tempo substitui o apagar pendente", async () => {
    let deletes = 0;
    let saves = 0;
    const removed = scheduleTimeSave("k4", draft(true), async () => void deletes++, { delayMs: 5000 });
    await scheduleTimeSave("k4", draft(false), async () => void saves++, { immediate: true });
    await removed;
    mock.timers.tick(10_000);
    assert.equal(deletes, 0);
    assert.equal(saves, 1);
    assert.equal(cancelDelayedTimeSave("k4"), false);
  });

  it("uma gravação à espera do debounce resolve quando é substituída ou enviada já (o Guardar não fica preso)", async () => {
    let sent = 0;
    const typed = scheduleTimeSave("k5", draft(false), async () => void sent++, { complete: true });
    await scheduleTimeSave("k5", draft(false), async () => void sent++, { immediate: true }); // auto-advance to the next cell
    await typed;
    const again = scheduleTimeSave("k6", draft(false), async () => void sent++, { complete: true });
    await flushAllTimeSaves(); // "Guardar" inside the debounce window
    await again;
    assert.equal(sent, 2);
  });
});

describe("resposta do apagar", () => {
  const log = (pending: boolean, repNumber = 1): TimeLog => ({ id: `l${repNumber}`, workoutId: "w", blockId: "b", athleteId: "a", repNumber, mm: 1, ss: 22, cc: 33, splits: [], stroke: "free", pending, recordedAt: "" });

  it("apagar já enviado e Desfazer: a resposta do apagar não leva o tempo reposto (pendente)", () => {
    const restored = log(true);
    assert.deepEqual(withDeleteConfirmed([restored, log(false, 2)], "w:b:a:1"), [restored, log(false, 2)]);
  });

  it("sem Desfazer, a resposta do apagar tira o tempo que o servidor ainda mostrava", () => {
    assert.deepEqual(withDeleteConfirmed([log(false), log(false, 2)], "w:b:a:1"), [log(false, 2)]);
  });
});

describe("precisão enviada com o tempo", () => {
  const cell = { athleteId: "a", blockId: "b", repNumber: 1 };
  const existing: TimeLog = { id: "l1", workoutId: "w", blockId: "b", athleteId: "a", repNumber: 1, mm: 0, ss: 31, cc: 0, precisionCs: 100, splits: [], stroke: "free", pending: false, recordedAt: "" };

  it("\"31\" sem centésimas vai como segundos inteiros; \"31,4\" como décimas", () => {
    assert.equal(buildTimeDraft("w", cell, { mm: "", ss: "31", cc: "" }, null, "free", undefined)!.payload.precisionCs, 100);
    assert.equal(buildTimeDraft("w", cell, { mm: "", ss: "31", cc: "4" }, null, "free", existing)!.payload.precisionCs, 10);
  });

  it("\"0113\" + Enter numa rep de 100 m conta como confirmado e grava em segundos inteiros", () => {
    const typed = { mm: "01", ss: "13", cc: "" };
    assert.equal(isTimeComplete(typed, 100), false); // while typing, the auto-save still waits for the hundredths
    assert.equal(isTimeConfirmed(typed, 100), true);
    assert.equal(isTimeConfirmed({ mm: "01", ss: "1", cc: "" }, 100), false); // half-typed seconds
    const { payload } = buildTimeDraft("w", cell, typed, null, "free", undefined)!;
    assert.deepEqual([payload.mm, payload.ss, payload.cc, payload.precisionCs], [1, 13, 0, 100]);
  });

  it("editar só um parcial mantém a precisão do tempo final", () => {
    const draft = buildTimeDraft("w", cell, { mm: "", ss: "15", cc: "22" }, 25, "free", existing)!;
    assert.equal(draft.payload.precisionCs, 100);
    assert.equal(draft.payload.ss, 31);
  });
});
