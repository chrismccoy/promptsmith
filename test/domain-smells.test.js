import test from "node:test";
import assert from "node:assert/strict";
import { validateContact } from "../domain/contact.js";
import { senderAddress } from "../domain/messages.js";
import { refundable } from "../domain/billing.js";
import { validateInvestigation } from "../domain/investigations.js";
import { validateGiftCode } from "../domain/gift-codes.js";
import { InsufficientCreditsError } from "../domain/credits.js";
import {
  evaluationResponseSchema,
  apiOverallSchema,
} from "../domain/contract.js";
import { tierForScore } from "../domain/grading.js";
import { validateModelOutput } from "../domain/model-output.js";
import { validateContent, contentDefaults } from "../domain/content/index.js";
import { formFromDocument, contentFromForm } from "../domain/content/form.js";
import { withRowAdded } from "../domain/content/rows.js";
import { EVALUATOR_INSTRUCTIONS } from "../prompts/evaluator.js";
import { makeModelOutput } from "./helpers/fixtures.js";

test("a contact subject on two lines keeps its words apart", () => {
  const checked = validateContact({
    email: "a@b.co",
    subject: "two\r\nlines",
    message: "m",
  });
  assert.equal(checked.value.subject, "two lines");
});

test("a sender address cannot smuggle a line break into the From header", () => {
  assert.doesNotMatch(
    senderAddress({ address: "a@b.co\r\nBcc: x@y.z", name: "Ops" }),
    /[\r\n]/,
  );
  assert.doesNotMatch(
    senderAddress({ address: "a@b.co\nBcc: x@y.z" }),
    /[\r\n]/,
  );
});

test("a payment time that already names its zone is still refundable", () => {
  const now = new Date("2026-06-02T00:00:00Z");
  const payment = {
    cents: 100,
    refunded_cents: 0,
    stripe_payment_intent_id: "pi",
  };
  assert.equal(
    refundable({ ...payment, created_at: "2026-06-01T00:00:00Z" }, now),
    true,
  );
  assert.equal(
    refundable({ ...payment, created_at: "2026-06-01 00:00:00" }, now),
    true,
  );
});

test("opening an investigation into yourself is refused whatever the ID type", () => {
  const checked = validateInvestigation(
    { category: "support", note: "n" },
    { subjectId: "7", openerId: 7 },
  );
  assert.equal(checked.ok, false);
});

test("a non-numeric gift amount gets the friendly message", () => {
  const checked = validateGiftCode({
    code: "ABCD",
    grant_kind: "credits",
    grant_amount: "lots",
  });
  assert.equal(checked.ok, false);
  assert.match(checked.error, /whole number above zero/);
});

test("the out-of-credits message does not only point at an administrator", () => {
  assert.match(
    new InsufficientCreditsError("x").publicMessage,
    /Buy more|gift code/,
  );
});

test("the public contract takes its grades from the grading table and its risk kinds from the model schema", () => {
  assert.equal(apiOverallSchema.shape.grade.safeParse("E").success, false);
  const output = makeModelOutput();
  const body = {
    public_id: "p",
    ...output,
    overall: { ...output.overall, grade: "A", tier: "Expert", score: 9.5 },
    structural_risks: [{ kind: "made_up", quote: "q", note: "n" }],
  };
  assert.equal(evaluationResponseSchema.safeParse(body).success, false);
});

test("a score between two bands gets the lower band, not the lowest tier", () => {
  assert.equal(tierForScore(6.95), "Intermediate");
  assert.equal(tierForScore(3.95), "Novice");
  assert.equal(tierForScore(8.95), "Advanced");
});

test("empty model list items do not use up the slots of valid ones", () => {
  const output = makeModelOutput();
  const blank = { label: "", evidence: "", why: "" };
  const valid = (n) => ({ label: `l${n}`, evidence: `e${n}`, why: `w${n}` });
  output.strengths = [
    blank,
    blank,
    valid(1),
    valid(2),
    valid(3),
    valid(4),
    valid(5),
    valid(6),
  ];
  const cleaned = validateModelOutput(output);
  assert.equal(cleaned.strengths.length, 6);
});

test("the top-up price is capped like plan prices", () => {
  const pricing = contentDefaults().pricing;
  const checked = validateContent("pricing", {
    ...pricing,
    topUp: { ...pricing.topUp, cents: 99_999_999 },
  });
  assert.equal(checked.ok, false);
});

test("a blank credits box is refused, not saved as zero", () => {
  const form = formFromDocument("pricing", contentDefaults().pricing);
  const result = contentFromForm("pricing", { ...form, "plans.0.credits": "" });
  assert.equal(result.ok, false);
});

test("odd stored values still open in the editor", () => {
  const pricing = contentDefaults().pricing;
  const broken = {
    ...pricing,
    plans: [
      { ...pricing.plans[0], cents: "oops", features: "not a list" },
      ...pricing.plans.slice(1),
    ],
  };
  const values = formFromDocument("pricing", broken);
  assert.equal(values["plans.0.cents"], "");
  assert.equal(values["plans.0.features"], "not a list");
});

test("a negative row count is refused", () => {
  const form = formFromDocument("pricing", contentDefaults().pricing);
  assert.equal(
    withRowAdded("pricing", { ...form, "plans.count": "-1" }, "plans"),
    null,
  );
});

test("the evaluator instructions have no doubled spaces between sentences", () => {
  assert.doesNotMatch(EVALUATOR_INSTRUCTIONS, /\.  [A-Z]/);
});
