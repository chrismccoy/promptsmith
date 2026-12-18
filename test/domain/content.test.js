import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTENT_KEYS,
  CONTENT_SCHEMAS,
  CONTENT_LABELS,
  contentDefaults,
  validateContent,
} from "../../domain/content/index.js";
import { toCents, toDollars } from "../../domain/content/form.js";

const defaults = () => structuredClone(contentDefaults().pricing);

function withPlan(changes) {
  const document = defaults();
  document.plans[1] = { ...document.plans[1], ...changes };
  return document;
}

test("the shipped defaults are valid, or nothing else here means anything", () => {
  for (const key of CONTENT_KEYS) {
    const result = validateContent(key, contentDefaults()[key]);
    assert.equal(result.ok, true, `${key}: ${result.error}`);
  }
});

test("a fractional price is refused, not rounded", () => {
  const result = validateContent("pricing", withPlan({ cents: 1999.5 }));

  assert.equal(result.ok, false);
  assert.match(result.error, /whole/i);
});

test("a negative price is refused", () => {
  assert.equal(validateContent("pricing", withPlan({ cents: -100 })).ok, false);
});

test("a plan carries a credit allowance", () => {
  const pro = defaults().plans.find((plan) => plan.id === "pro");

  assert.equal(typeof pro.credits, "number");
  assert.equal(pro.credits, 200);
});

test("a plan without a credit allowance is refused", () => {
  const document = defaults();
  document.plans = document.plans.map(({ credits, ...rest }) => rest);

  assert.equal(validateContent("pricing", document).ok, false);
});

test("a negative allowance is refused", () => {
  assert.equal(validateContent("pricing", withPlan({ credits: -1 })).ok, false);
});

test("a fractional allowance is refused, not rounded", () => {
  const result = validateContent("pricing", withPlan({ credits: 200.5 }));

  assert.equal(result.ok, false);
  assert.match(result.error, /whole/i);
});

test("at most three plans can be enabled, because the page is built for three", () => {
  const document = defaults();
  document.plans.push({
    ...document.plans[0],
    id: "extra",
    highlighted: false,
    enabled: true,
  });

  const result = validateContent("pricing", document);

  assert.equal(result.ok, false);
  assert.match(
    result.error,
    /three/i,
    "and says the limit in words a person can act on",
  );
});

test("a fourth plan is fine as long as it is switched off", () => {
  const document = defaults();
  document.plans.push({
    ...document.plans[0],
    id: "extra",
    highlighted: false,
    enabled: false,
  });

  assert.equal(validateContent("pricing", document).ok, true);
});

test("a page with no plan enabled is refused, because it would render empty", () => {
  const document = defaults();
  document.plans = document.plans.map((plan) => ({ ...plan, enabled: false }));

  const result = validateContent("pricing", document);

  assert.equal(result.ok, false);
  assert.match(result.error, /switched off/i);
});

test("the highlighted plan has to be one of the enabled ones", () => {
  const document = defaults();
  const highlighted = document.plans.findIndex((plan) => plan.highlighted);
  document.plans[highlighted].enabled = false;

  const result = validateContent("pricing", document);

  assert.equal(result.ok, false);
  assert.match(result.error, /highlight/i);
});

test("two highlighted plans are refused, in words a person can act on", () => {
  const document = defaults();
  document.plans = document.plans.map((plan) => ({
    ...plan,
    highlighted: true,
  }));

  const result = validateContent("pricing", document);

  assert.equal(result.ok, false);
  assert.match(result.error, /exactly one/i);
});

test("no highlighted plan is refused too", () => {
  const document = defaults();
  document.plans = document.plans.map((plan) => ({
    ...plan,
    highlighted: false,
  }));

  assert.equal(validateContent("pricing", document).ok, false);
});

test("duplicate plan ids are refused, because a checkout will key on them", () => {
  const document = defaults();
  document.plans[1].id = document.plans[0].id;

  const result = validateContent("pricing", document);

  assert.equal(result.ok, false);
  assert.match(result.error, /id/i);
});

test("a document with no plans, and a plan with no features, are both refused", () => {
  const empty = defaults();
  empty.plans = [];

  assert.equal(validateContent("pricing", empty).ok, false);
  assert.equal(
    validateContent("pricing", withPlan({ features: [] })).ok,
    false,
  );
});

test("an empty heading is refused, because the page would render blank", () => {
  assert.equal(
    validateContent("pricing", { ...defaults(), heading: "" }).ok,
    false,
  );
});

test("dollars and cents survive the awkward values", () => {
  assert.equal(toCents("0"), 0);
  assert.equal(toCents("19"), 1900);
  assert.equal(toCents("19.5"), 1950);
  assert.equal(toCents("19.99"), 1999);
  assert.equal(toCents(" 19.99 "), 1999, "and whitespace somebody pasted");

  assert.equal(toDollars(0), "0");
  assert.equal(toDollars(1900), "19");
  assert.equal(toDollars(1950), "19.50");
  assert.equal(toDollars(1999), "19.99");
});

test("a price that is not a number is refused rather than becoming NaN", () => {
  for (const typed of ["", "free", "$19", "19.999", "1e3", "-5"]) {
    assert.equal(toCents(typed), null, typed);
  }
});

test("the labels describe exactly the fields the schema defines", () => {
  assert.deepEqual(
    Object.keys(CONTENT_LABELS).sort(),
    [...CONTENT_KEYS].sort(),
  );
  for (const key of CONTENT_KEYS) {
    assert.deepEqual(
      Object.keys(CONTENT_LABELS[key]).sort(),
      Object.keys(CONTENT_SCHEMAS[key].shape).sort(),
      `${key} labels and fields disagree`,
    );
  }
});

test("an unknown key is refused rather than stored", () => {
  const result = validateContent("not-a-page", {});
  assert.equal(result.ok, false);
});

test("a question is bounded at both ends, like every other string here", () => {
  const document = structuredClone(contentDefaults().questions);

  document.entries[0].question = "";
  assert.equal(validateContent("questions", document).ok, false, "empty");

  document.entries[0].question = "x".repeat(400);
  assert.equal(
    validateContent("questions", document).ok,
    false,
    "too long to lay out",
  );

  document.entries[0].question = "A reasonable question?";
  assert.equal(validateContent("questions", document).ok, true);
});

test("two questions cannot share an id, because the id is what a link points at", () => {
  const document = structuredClone(contentDefaults().questions);
  document.entries[1].id = document.entries[0].id;

  const result = validateContent("questions", document);

  assert.equal(result.ok, false);
  assert.match(result.error, /id/i);
});
