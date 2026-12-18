import test from "node:test";
import assert from "node:assert/strict";
import { compareEvaluations } from "../../domain/revisions.js";

const review = (score, dimensions) => ({
  overall: { score },
  dimensions: dimensions.map(([key, dimensionScore, level = "Advanced"]) => ({
    key,
    name: key.replace(/_/g, " "),
    score: dimensionScore,
    level,
  })),
});

test("a higher score reads as better, with the difference stated", () => {
  const result = compareEvaluations(
    review(9.1, [["structure", 9]]),
    review(8.4, [["structure", 8]]),
  );

  assert.equal(result.overall.from, 8.4);
  assert.equal(result.overall.to, 9.1);
  assert.equal(result.overall.delta, 0.7);
  assert.equal(result.overall.direction, "better");
});

test("a lower score reads as worse rather than as a smaller improvement", () => {
  const result = compareEvaluations(
    review(7, [["structure", 7]]),
    review(8, [["structure", 8]]),
  );

  assert.equal(result.overall.delta, -1);
  assert.equal(result.overall.direction, "worse");
});

test("an unchanged score is neither better nor worse", () => {
  const result = compareEvaluations(
    review(8, [["structure", 8]]),
    review(8, [["structure", 8]]),
  );
  assert.equal(result.overall.direction, "same");
  assert.equal(result.overall.delta, 0);
});

test("the difference does not accumulate floating point noise", () => {
  const result = compareEvaluations(review(9.1, []), review(8.4, []));
  assert.equal(result.overall.delta, 0.7);
});

test("dimensions are paired by key, not by position", () => {
  const current = review(8, [
    ["constraints", 9],
    ["structure", 6],
  ]);
  const parent = review(8, [
    ["structure", 5],
    ["constraints", 7],
  ]);

  const result = compareEvaluations(current, parent);
  const byKey = Object.fromEntries(result.dimensions.map((d) => [d.key, d]));

  assert.equal(byKey.structure.from, 5);
  assert.equal(byKey.structure.to, 6);
  assert.equal(byKey.constraints.delta, 2);
});

test("a dimension that became scoreable reads as words, not as a number", () => {
  const result = compareEvaluations(
    review(8, [["structure", 7]]),
    review(8, [["structure", 5, "N/A"]]),
  );

  const [structure] = result.dimensions;
  assert.equal(structure.movement, "now-scored");
  assert.equal(
    structure.delta,
    null,
    "a pinned neutral score is not a score to subtract from",
  );
  assert.equal(structure.from, null);
});

test("a dimension that stopped being scoreable says so too", () => {
  const result = compareEvaluations(
    review(8, [["structure", 5, "N/A"]]),
    review(8, [["structure", 7]]),
  );

  assert.equal(result.dimensions[0].movement, "no-longer-scored");
  assert.equal(result.dimensions[0].delta, null);
});

test("a dimension scored in neither version is quiet", () => {
  const result = compareEvaluations(
    review(8, [["structure", 5, "N/A"]]),
    review(8, [["structure", 5, "N/A"]]),
  );

  assert.equal(result.dimensions[0].movement, "never-scored");
});

test("a dimension the parent did not have at all is treated as unscored", () => {
  const result = compareEvaluations(
    review(8, [["newcomer", 7]]),
    review(8, [["structure", 7]]),
  );

  assert.equal(result.dimensions[0].movement, "now-scored");
  assert.equal(result.dimensions[0].from, null);
});
