import assert from "node:assert/strict";
import { test } from "node:test";
import { consentBody, EMPTY_CONSENT } from "./consent-fields";

const born = (years: number) => `${new Date().getFullYear() - years}-01-01`;

test("a autorização para o modelo comum só vai com a de guardar os dados, e só a partir dos 13", () => {
  const adult = { ...EMPTY_CONSENT, birthDate: born(16), acceptTerms: true };
  assert.deepEqual(consentBody(adult), { acceptTerms: true, birthDate: born(16) });
  assert.deepEqual(consentBody({ ...adult, healthConsent: true }), { acceptTerms: true, birthDate: born(16), healthConsent: true });
  assert.deepEqual(consentBody({ ...adult, healthConsent: true, modelHealth: true }), {
    acceptTerms: true, birthDate: born(16), healthConsent: true, modelHealth: true,
  });
  // The box is only on screen with the first one ticked: an answer left behind is not sent.
  assert.equal("modelHealth" in consentBody({ ...adult, healthConsent: false, modelHealth: true }), false);
  const child = { ...adult, birthDate: born(10), guardianEmail: " mae@exemplo.test ", healthConsent: true, modelHealth: true };
  assert.deepEqual(consentBody(child), { acceptTerms: true, birthDate: born(10), guardianEmail: "mae@exemplo.test" });
  assert.deepEqual(consentBody({ ...adult, healthConsent: true, modelHealth: true }, false), { acceptTerms: true });
});
