import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../../helpers/browser-modules.js";

const scoring = await loadModule("scoring");

const dimension = (key, score, level = "Advanced") => ({ key, score, level });

test("the helper module exposes its public surface", () => {
  assert.ok(scoring);
  assert.equal(typeof scoring.weakestDimension, "function");
});

test("the lowest scored dimension is returned", () => {
  const weakest = scoring.weakestDimension([
    dimension("structure", 8),
    dimension("constraints", 6.2, "Intermediate"),
    dimension("efficiency", 7.5),
  ]);
  assert.equal(weakest.key, "constraints");
});

test("an N/A first dimension never wins on its pinned neutral score", () => {
  const weakest = scoring.weakestDimension([
    dimension("structure", 5, "N/A"),
    dimension("constraints", 8),
    dimension("efficiency", 9.4, "Expert"),
  ]);
  assert.equal(
    weakest.key,
    "constraints",
    "the N/A neutral 5 must not be reported as the weakest",
  );
  assert.equal(weakest.score, 8);
});

test("an N/A dimension in any other position is also excluded", () => {
  const weakest = scoring.weakestDimension([
    dimension("structure", 8),
    dimension("constraints", 5, "N/A"),
    dimension("efficiency", 7.1),
  ]);
  assert.equal(weakest.key, "efficiency");
});

test("an all-N/A scorecard yields null rather than a misleading dimension", () => {
  const weakest = scoring.weakestDimension([
    dimension("structure", 5, "N/A"),
    dimension("constraints", 5, "N/A"),
  ]);
  assert.equal(weakest, null);
});

test("an empty or missing list yields null", () => {
  assert.equal(scoring.weakestDimension([]), null);
  assert.equal(scoring.weakestDimension(undefined), null);
});

test("ties keep the first of the tied dimensions", () => {
  const weakest = scoring.weakestDimension([
    dimension("structure", 6),
    dimension("constraints", 6),
  ]);
  assert.equal(weakest.key, "structure");
});
