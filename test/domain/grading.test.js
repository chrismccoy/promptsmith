import test from "node:test";
import assert from "node:assert/strict";
import {
  letterGradeFor,
  tierForScore,
  gradeEvaluation,
  normalizeDimension,
  NA_NEUTRAL_SCORE,
  GRADE_THRESHOLDS,
} from "../../domain/grading.js";

test("letter grades follow the documented thresholds", () => {
  assert.equal(letterGradeFor(10), "A");
  assert.equal(letterGradeFor(9.0), "A");
  assert.equal(letterGradeFor(8.9), "B");
  assert.equal(letterGradeFor(8.0), "B");
  assert.equal(letterGradeFor(7.9), "C");
  assert.equal(letterGradeFor(7.0), "C");
  assert.equal(letterGradeFor(6.9), "D");
  assert.equal(letterGradeFor(6.0), "D");
  assert.equal(letterGradeFor(5.9), "F");
  assert.equal(letterGradeFor(1), "F");
});

test("grade thresholds are ordered high to low so lookup is unambiguous", () => {
  const mins = GRADE_THRESHOLDS.map((entry) => entry.min);
  assert.deepEqual(
    mins,
    [...mins].sort((a, b) => b - a),
  );
});

test("tier bands map scores to the source evaluator tiers", () => {
  assert.equal(tierForScore(1), "Novice");
  assert.equal(tierForScore(3.9), "Novice");
  assert.equal(tierForScore(4), "Intermediate");
  assert.equal(tierForScore(6.9), "Intermediate");
  assert.equal(tierForScore(7), "Advanced");
  assert.equal(tierForScore(8.9), "Advanced");
  assert.equal(tierForScore(9), "Expert");
  assert.equal(tierForScore(10), "Expert");
});

test("consistent model output passes through unchanged", () => {
  const result = gradeEvaluation({
    score: 8.7,
    tier: "Advanced",
    summary: "ok",
  });
  assert.equal(result.score, 8.7);
  assert.equal(result.tier, "Advanced");
  assert.equal(result.grade, "B");
  assert.equal(result.tierAdjusted, false);
});

test("an inconsistent tier is normalised from the score band", () => {
  const result = gradeEvaluation({ score: 5.2, tier: "Expert", summary: "ok" });
  assert.equal(result.tier, "Intermediate");
  assert.equal(result.grade, "F");
  assert.equal(result.tierAdjusted, true);
  assert.equal(result.modelTier, "Expert");
  assert.equal(tierForScore(result.score), result.tier);
});

test("scores are clamped into 1-10 and rounded to one decimal", () => {
  assert.equal(
    gradeEvaluation({ score: 12, tier: "Expert", summary: "s" }).score,
    10,
  );
  assert.equal(
    gradeEvaluation({ score: 0.2, tier: "Novice", summary: "s" }).score,
    1,
  );
  assert.equal(
    gradeEvaluation({ score: 7.4499, tier: "Advanced", summary: "s" }).score,
    7.4,
  );
});

test("an unknown tier is replaced rather than trusted", () => {
  const result = gradeEvaluation({ score: 9.5, tier: "Wizard", summary: "s" });
  assert.equal(result.tier, "Expert");
  assert.equal(result.tierAdjusted, true);
  assert.equal(result.modelTier, null);
});

test("a dimension level is normalised from its own score band", () => {
  const result = normalizeDimension({
    key: "structure",
    score: 9.4,
    level: "Novice",
  });
  assert.equal(result.level, "Expert");
  assert.equal(result.score, 9.4);
});

test("an N/A dimension keeps its label and is pinned to the neutral score", () => {
  const result = normalizeDimension({
    key: "scale_coherence",
    score: 10,
    level: "N/A",
  });
  assert.equal(result.level, "N/A");
  assert.equal(result.score, NA_NEUTRAL_SCORE);
  assert.equal(NA_NEUTRAL_SCORE, 5);
});
