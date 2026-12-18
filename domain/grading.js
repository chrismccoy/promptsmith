import {
  TIER_BANDS,
  TIERS,
  NOT_APPLICABLE_LEVEL,
  clampScore,
} from "./taxonomy.js";

export const GRADE_THRESHOLDS = Object.freeze([
  Object.freeze({ min: 9.0, grade: "A" }),
  Object.freeze({ min: 8.0, grade: "B" }),
  Object.freeze({ min: 7.0, grade: "C" }),
  Object.freeze({ min: 6.0, grade: "D" }),
  Object.freeze({ min: 0, grade: "F" }),
]);

export function letterGradeFor(score) {
  const match = GRADE_THRESHOLDS.find((threshold) => score >= threshold.min);
  return match ? match.grade : "F";
}

export function tierForScore(score) {
  const band = [...TIER_BANDS].reverse().find((entry) => score >= entry.min);
  return band ? band.tier : TIER_BANDS[0].tier;
}

export function isValidTier(tier) {
  return TIERS.includes(tier);
}

export function gradeEvaluation(overall) {
  const score = clampScore(overall.score);
  const derivedTier = tierForScore(score);
  const modelTier = isValidTier(overall.tier) ? overall.tier : null;
  const tierAdjusted = modelTier !== derivedTier;

  return {
    score,
    tier: derivedTier,
    grade: letterGradeFor(score),
    summary: overall.summary,
    tierAdjusted,
    modelTier,
  };
}

export const NA_NEUTRAL_SCORE = 5;

export function normalizeDimension(dimension) {
  if (dimension.level === NOT_APPLICABLE_LEVEL) {
    return {
      ...dimension,
      level: NOT_APPLICABLE_LEVEL,
      score: NA_NEUTRAL_SCORE,
    };
  }
  const score = clampScore(dimension.score);
  return { ...dimension, level: tierForScore(score), score };
}
