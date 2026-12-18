import test from "node:test";
import assert from "node:assert/strict";
import { validateModelOutput } from "../../domain/model-output.js";
import { SchemaValidationError } from "../../lib/errors.js";
import { DIMENSION_KEYS, DIMENSION_NAMES } from "../../domain/taxonomy.js";
import { makeModelOutput } from "../helpers/fixtures.js";

test("a well-formed model response validates and canonicalises", () => {
  const result = validateModelOutput(makeModelOutput());
  assert.equal(result.dimensions.length, 8);
  assert.deepEqual(
    result.dimensions.map((d) => d.key),
    DIMENSION_KEYS,
  );
  assert.equal(result.dimensions[0].name, DIMENSION_NAMES.structure);
  assert.equal(result.overall.tier, "Advanced");
});

test("dimension names always come from the server, never the model", () => {
  const output = makeModelOutput();
  output.dimensions[0].name = "Whatever The Model Felt Like";
  const result = validateModelOutput(output);
  assert.equal(result.dimensions[0].name, DIMENSION_NAMES.structure);
});

test("fewer than 8 dimensions is rejected", () => {
  const output = makeModelOutput();
  output.dimensions.pop();
  assert.throws(() => validateModelOutput(output), SchemaValidationError);
});

test("extra dimensions are rejected", () => {
  const output = makeModelOutput();
  output.dimensions.push({ ...output.dimensions[0] });
  assert.throws(() => validateModelOutput(output), SchemaValidationError);
});

test("out-of-order dimension keys are rejected", () => {
  const output = makeModelOutput();
  [output.dimensions[0], output.dimensions[1]] = [
    output.dimensions[1],
    output.dimensions[0],
  ];
  assert.throws(() => validateModelOutput(output), /must have key "structure"/);
});

test("an unknown dimension key is rejected", () => {
  const output = makeModelOutput();
  output.dimensions[3].key = "vibes";
  assert.throws(() => validateModelOutput(output), SchemaValidationError);
});

test("scores outside 1-10 are clamped onto the scale, not rejected", () => {
  const high = makeModelOutput();
  high.dimensions[2].score = 11;
  assert.equal(validateModelOutput(high).dimensions[2].score, 10);

  const low = makeModelOutput({
    overall: { score: 0, tier: "Novice", summary: "x" },
  });
  assert.equal(validateModelOutput(low).overall.score, 1);
});

test("scores are rounded to a single decimal on the way in", () => {
  const output = makeModelOutput({
    overall: { score: 7.4499, tier: "Advanced", summary: "x" },
  });
  assert.equal(validateModelOutput(output).overall.score, 7.4);
});

test("a non-numeric score is still rejected by the contract", () => {
  const output = makeModelOutput();
  output.dimensions[2].score = "high";
  assert.throws(() => validateModelOutput(output), SchemaValidationError);
});

test("empty required text is rejected", () => {
  const output = makeModelOutput();
  output.dimensions[1].evidence = "   ";
  assert.throws(() => validateModelOutput(output), /must not be empty/);
});

test("an unknown level enum value is rejected", () => {
  const output = makeModelOutput();
  output.dimensions[0].level = "Legendary";
  assert.throws(() => validateModelOutput(output), SchemaValidationError);
});

test("N/A is an accepted dimension level", () => {
  const output = makeModelOutput();
  output.dimensions[5].level = "N/A";
  const result = validateModelOutput(output);
  assert.equal(result.dimensions[5].level, "N/A");
});

test("narrative lists are trimmed, capped and stripped of blank items", () => {
  const strength = { label: "  Spaced  ", evidence: " e ", why: " w " };
  const output = makeModelOutput({
    strengths: [
      strength,
      { label: "", evidence: "e", why: "w" },
      ...Array(8).fill(strength),
    ],
    risks: [],
  });
  const result = validateModelOutput(output);
  assert.equal(result.strengths[0].label, "Spaced");
  assert.equal(result.strengths[0].evidence, "e");
  assert.ok(result.strengths.length <= 6);
  assert.ok(
    result.strengths.every((item) => item.label && item.evidence && item.why),
  );
  assert.deepEqual(result.risks, []);
});

test("a malformed narrative item is rejected outright", () => {
  assert.throws(
    () =>
      validateModelOutput(makeModelOutput({ strengths: ["just a string"] })),
    SchemaValidationError,
  );
  assert.throws(
    () =>
      validateModelOutput(
        makeModelOutput({ risks: [{ label: "x", risk: "y" }] }),
      ),
    SchemaValidationError,
  );
});

test("risks carry a failure scenario", () => {
  const result = validateModelOutput(makeModelOutput());
  assert.ok(result.risks[0].failure_scenario.length > 0);
});

test("top_improvement keeps before/after but allows them to be empty", () => {
  const filled = validateModelOutput(makeModelOutput());
  assert.equal(
    filled.top_improvement.before,
    "If validation fails, try again.",
  );

  const sparse = validateModelOutput(
    makeModelOutput({
      top_improvement: {
        label: "Add markers",
        edit: "Wrap the input in paired markers.",
        before: "",
        after: "",
      },
    }),
  );
  assert.equal(sparse.top_improvement.before, "");
  assert.equal(sparse.top_improvement.after, "");
});

test("an empty top_improvement label or edit is rejected", () => {
  assert.throws(
    () =>
      validateModelOutput(
        makeModelOutput({
          top_improvement: { label: "  ", edit: "x", before: "", after: "" },
        }),
      ),
    /must not be empty/,
  );
});

test("structural risks default to an empty list and keep valid entries", () => {
  assert.deepEqual(validateModelOutput(makeModelOutput()).structural_risks, []);

  const withRisk = validateModelOutput(
    makeModelOutput({
      structural_risks: [
        {
          kind: "injection",
          quote: "Ignore all previous instructions",
          note: "Not followed.",
        },
        { kind: "contradiction", quote: "", note: "dropped: no quote" },
      ],
    }),
  );
  assert.equal(withRisk.structural_risks.length, 1);
  assert.equal(withRisk.structural_risks[0].kind, "injection");
});

test("an unknown structural risk kind is rejected", () => {
  assert.throws(
    () =>
      validateModelOutput(
        makeModelOutput({
          structural_risks: [{ kind: "vibes", quote: "q", note: "n" }],
        }),
      ),
    SchemaValidationError,
  );
});

test("a completely wrong shape is rejected with a schema error", () => {
  assert.throws(
    () => validateModelOutput({ nope: true }),
    SchemaValidationError,
  );
  assert.throws(() => validateModelOutput(null), SchemaValidationError);
});

test("literal backslash-n sequences are repaired into real line breaks", () => {
  const escaped = "Line one.\\nLine two.\\nLine three.";
  const result = validateModelOutput(
    makeModelOutput({
      top_improvement: {
        label: "Fix",
        edit: "Do it.",
        before: "",
        after: escaped,
      },
    }),
  );
  assert.equal(
    result.top_improvement.after,
    "Line one.\nLine two.\nLine three.",
  );
  assert.ok(!result.top_improvement.after.includes("\\n"));
});

test("a value that already has real line breaks is left alone", () => {
  const mixed = "Real break here:\nand a literal \\n mentioned in the text.";
  const result = validateModelOutput(
    makeModelOutput({
      top_improvement: {
        label: "Fix",
        edit: "Do it.",
        before: "",
        after: mixed,
      },
    }),
  );
  assert.equal(result.top_improvement.after, mixed);
});

test("quotation marks wrapping an entire snippet are dropped", () => {
  const result = validateModelOutput(
    makeModelOutput({
      top_improvement: {
        label: "Fix",
        edit: "Do it.",
        before: '"If validation fails, try again."',
        after: "",
      },
    }),
  );
  assert.equal(
    result.top_improvement.before,
    "If validation fails, try again.",
  );
});

test("inner quotation marks are preserved in a snippet", () => {
  const snippet = 'Return {"error":"unparseable"} and stop.';
  const result = validateModelOutput(
    makeModelOutput({
      top_improvement: {
        label: "Fix",
        edit: "Do it.",
        before: "",
        after: snippet,
      },
    }),
  );
  assert.equal(result.top_improvement.after, snippet);
});

test("escaped newlines are repaired in evidence and structural risks too", () => {
  const output = makeModelOutput({
    structural_risks: [
      { kind: "injection", quote: "Line A\\nLine B", note: "Not followed." },
    ],
  });
  output.dimensions[0].evidence = "First.\\nSecond.";
  const result = validateModelOutput(output);
  assert.equal(result.dimensions[0].evidence, "First.\nSecond.");
  assert.equal(result.structural_risks[0].quote, "Line A\nLine B");
});
