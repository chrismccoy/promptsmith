import { GRADE_THRESHOLDS } from "./grading.js";
import { TIERS } from "./taxonomy.js";

export const FILTERABLE_GRADES = Object.freeze(
  GRADE_THRESHOLDS.map(({ grade }) => grade),
);
export const FILTERABLE_TIERS = Object.freeze([...TIERS]);

export function likePattern(term) {
  const text = String(term ?? "").trim();
  if (!text) return null;

  return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}
