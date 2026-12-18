import { letterGradeFor, tierForScore } from "./grading.js";

export function railScore(repository, userId) {
  const totals = repository.userTotalsFor(userId);
  const score = totals?.averageScore ?? null;
  const count = totals?.stored ?? 0;

  if (score === null)
    return {
      railScore: null,
      railGrade: null,
      railTier: null,
      railCount: count,
    };

  return {
    railScore: score,
    railGrade: letterGradeFor(score),
    railTier: tierForScore(score),
    railCount: count,
  };
}
