import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { cancelDelayedTimeSave, flushAllTimeSaves, listScheduledTimeKeys, scheduleTimeSave, withDeleteConfirmed, type TimeSavePayload } from "./time-save";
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
