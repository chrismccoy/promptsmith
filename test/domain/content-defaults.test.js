import test from "node:test";
import assert from "node:assert/strict";
import { PLANS, TOP_UP } from "../../domain/content/defaults.js";
import { formatPrice } from "../../lib/format.js";

test("every price is whole cents, never a float", () => {
  for (const plan of PLANS) {
    assert.ok(Number.isSafeInteger(plan.cents), `${plan.id} is not an integer`);
    assert.ok(plan.cents >= 0, `${plan.id} is negative`);
  }
  assert.ok(Number.isSafeInteger(TOP_UP.cents));
});

test("plan ids are unique and url-safe, because a checkout will key on them", () => {
  const ids = PLANS.map((plan) => plan.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(
    ids.every((id) => /^[a-z0-9-]+$/.test(id)),
    ids.join(", "),
  );
});

test("exactly one plan is highlighted", () => {
  assert.equal(PLANS.filter((plan) => plan.highlighted).length, 1);
});

test("every plan says what it gives", () => {
  for (const plan of PLANS) {
    assert.ok(plan.name && plan.blurb && plan.cadence, plan.id);
    assert.ok(plan.features.length > 0, `${plan.id} lists nothing`);
  }
});

test("prices are formatted from cents, with no arithmetic in a template", () => {
  assert.equal(formatPrice(0), "$0");
  assert.equal(formatPrice(1900), "$19");
  assert.equal(formatPrice(1250), "$12.50");
});

test("the data is frozen, because it is read everywhere and written nowhere", () => {
  assert.throws(() => {
    PLANS.push({});
  }, TypeError);
  assert.throws(() => {
    PLANS[0].cents = 1;
  }, TypeError);
});
