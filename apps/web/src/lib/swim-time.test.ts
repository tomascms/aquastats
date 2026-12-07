import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatTimeAsWritten, partsFromNumbers, precisionOfParts, writtenTime } from "./swim-time";

describe("precisão do tempo escrito", () => {
  it("CC vazio = segundos inteiros, 1 dígito = décimas, 2 dígitos = centésimas", () => {
    assert.equal(precisionOfParts({ mm: "1", ss: "13", cc: "" }), 100);
    assert.equal(precisionOfParts({ mm: "1", ss: "13", cc: "4" }), 10);
    assert.equal(precisionOfParts({ mm: "1", ss: "13", cc: "47" }), 1);
  });

  it("mostra o tempo como foi escrito", () => {
    assert.equal(writtenTime({ mm: 1, ss: 13, cc: 0, precisionCs: 100 }), "1:13");
    assert.equal(writtenTime({ mm: 1, ss: 13, cc: 40, precisionCs: 10 }), "1:13,4");
    assert.equal(writtenTime({ mm: 1, ss: 13, cc: 47 }), "1:13,47");
    assert.equal(writtenTime({ mm: 0, ss: 31, cc: 0, precisionCs: 100 }), "31");
    assert.equal(writtenTime({ mm: 0, ss: 31, cc: 40, precisionCs: 10 }), "31,4");
  });

  it("a grelha mostra o tempo no seu formato, com a precisão escrita", () => {
    assert.equal(formatTimeAsWritten({ mm: 1, ss: 13, cc: 0, precisionCs: 100 }), "01'13\"");
    assert.equal(formatTimeAsWritten({ mm: 0, ss: 31, cc: 40, precisionCs: 10 }), "00'31\"4");
    assert.equal(formatTimeAsWritten({ mm: 1, ss: 13, cc: 47, precisionCs: 1 }), "01'13\"47");
    assert.equal(formatTimeAsWritten({ mm: 1, ss: 13, cc: 47 }), "01'13\"47");
  });

  it("um tempo guardado volta ao teclado como foi escrito (regravar não muda a precisão)", () => {
    assert.equal(precisionOfParts(partsFromNumbers(0, 31, 0, 100)), 100);
    assert.equal(precisionOfParts(partsFromNumbers(0, 31, 40, 10)), 10);
    assert.equal(precisionOfParts(partsFromNumbers(0, 31, 47, 1)), 1);
    assert.deepEqual(partsFromNumbers(1, 13, 0), { mm: "01", ss: "13", cc: "00" });
  });
});
