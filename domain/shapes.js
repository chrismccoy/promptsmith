import { z } from "zod";

export function dimensionShape({ key, text, score, level }) {
  return z.object({
    key,
    name: text,
    score,
    level,
    evidence: text,
    explanation: text,
    improvement: text,
  });
}

export function strengthShape({ text }) {
  return z.object({ label: text, evidence: text, why: text });
}

export function riskShape({ text }) {
  return z.object({ label: text, risk: text, failure_scenario: text });
}

export function topImprovementShape({ text, snippet }) {
  return z.object({ label: text, edit: text, before: snippet, after: snippet });
}

export function structuralRiskShape({ kind, text }) {
  return z.object({ kind, quote: text, note: text });
}

export function overallShape({ score, tier, text }) {
  return z.object({ score, tier, summary: text });
}
