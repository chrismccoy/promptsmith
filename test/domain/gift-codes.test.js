import test from "node:test";
import assert from "node:assert/strict";
import {
  normaliseCode,
  validateGiftCode,
  GRANT_KINDS,
} from "../../domain/gift-codes.js";

const fields = (overrides = {}) => ({
  code: "LAUNCH50",
  grant_kind: "credits",
  grant_amount: "50",
  max_redemptions: "",
  expires_at: "",
  enabled: "on",
  ...overrides,
});

test("a code is stored the way it will be typed back", () => {
  assert.equal(normaliseCode("  launch50 "), "LAUNCH50");
  assert.equal(normaliseCode("Launch-50"), "LAUNCH-50");
});

test("a valid submission comes back as values, not strings", () => {
  const result = validateGiftCode(fields());

  assert.equal(result.ok, true);
  assert.equal(result.value.code, "LAUNCH50");
  assert.equal(result.value.grant_amount, 50);
  assert.equal(
    result.value.max_redemptions,
    null,
    "an empty limit means unlimited",
  );
  assert.equal(result.value.expires_at, null, "an empty expiry means never");
  assert.equal(result.value.disabled_at, null, "checked means live");
});

test("an unchecked toggle disables the code", () => {
  const result = validateGiftCode(fields({ enabled: undefined }));
  assert.equal(result.ok, true);
  assert.ok(
    result.value.disabled_at,
    'an unchecked box is off, not "leave it alone"',
  );
});

test("a code must be sayable, and is refused when it is not", () => {
  for (const code of [
    "",
    "AB",
    "a".repeat(33),
    "LAUNCH 50",
    "LAUNCH_50",
    "LAUNCH!",
  ]) {
    const result = validateGiftCode(fields({ code }));
    assert.equal(result.ok, false, `"${code}" should be refused`);
    assert.match(result.error, /code/i);
  }
});

test("an amount must be a whole number above zero", () => {
  for (const grant_amount of ["0", "-5", "1.5", "lots", ""]) {
    assert.equal(
      validateGiftCode(fields({ grant_amount })).ok,
      false,
      grant_amount,
    );
  }
});

test("a limit is absent or a whole number above zero", () => {
  assert.equal(
    validateGiftCode(fields({ max_redemptions: "3" })).value.max_redemptions,
    3,
  );
  for (const max_redemptions of ["0", "-1", "2.5", "many"]) {
    assert.equal(
      validateGiftCode(fields({ max_redemptions })).ok,
      false,
      max_redemptions,
    );
  }
});

test("an expiry is a date, and one already past is accepted", () => {
  const past = validateGiftCode(fields({ expires_at: "2000-01-01" }));
  assert.equal(
    past.ok,
    true,
    "refusing it would be a validation rule about the clock",
  );
  assert.match(past.value.expires_at, /^2000-01-01/);

  assert.equal(validateGiftCode(fields({ expires_at: "someday" })).ok, false);
});

test("only the kinds the app can actually honour are accepted", () => {
  assert.deepEqual([...GRANT_KINDS], ["credits"]);
  assert.equal(
    validateGiftCode(fields({ grant_kind: "plan_months" })).ok,
    false,
  );
  assert.equal(validateGiftCode(fields({ grant_kind: "credits" })).ok, true);
});
