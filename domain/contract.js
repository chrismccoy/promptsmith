import { z } from "zod";
import { GRADE_THRESHOLDS } from "./grading.js";
import { STRUCTURAL_RISK_KINDS } from "./model-output.js";
import {
  DIMENSION_KEYS,
  TIERS,
  LEVELS,
  SCORE_MIN,
  SCORE_MAX,
} from "./taxonomy.js";
import {
  dimensionShape,
  strengthShape,
  riskShape,
  topImprovementShape,
  structuralRiskShape,
  overallShape,
} from "./shapes.js";

export const EVALUATION_RESPONSE_FIELDS = Object.freeze([
  "public_id",
  "overall",
  "dimensions",
  "strengths",
  "risks",
  "top_improvement",
  "structural_risks",
]);

export const STORED_ONLY_FIELDS = Object.freeze(["created_at", "prompt"]);

const textSchema = z.string().min(1);
const snippetSchema = z.string();
const scoreSchema = z.number().min(SCORE_MIN).max(SCORE_MAX);

export const apiOverallSchema = overallShape({
  score: scoreSchema,
  tier: z.enum(TIERS),
  text: textSchema,
}).extend({
  grade: z.enum(GRADE_THRESHOLDS.map((threshold) => threshold.grade)),
});

export const apiDimensionSchema = dimensionShape({
  key: z.enum(DIMENSION_KEYS),
  text: textSchema,
  score: scoreSchema,
  level: z.enum(LEVELS),
});

export const evaluationResponseSchema = z
  .object({
    public_id: z.string().min(1),
    overall: apiOverallSchema,
    dimensions: z.array(apiDimensionSchema).length(DIMENSION_KEYS.length),
    strengths: z.array(strengthShape({ text: textSchema })),
    risks: z.array(riskShape({ text: textSchema })),
    top_improvement: topImprovementShape({
      text: textSchema,
      snippet: snippetSchema,
    }),
    structural_risks: z.array(
      structuralRiskShape({
        kind: z.enum(STRUCTURAL_RISK_KINDS),
        text: textSchema,
      }),
    ),
  })
  .strict();

export const storedEvaluationSchema = evaluationResponseSchema
  .extend({ created_at: z.string(), prompt: z.string() })
  .strict();

export const evaluationSummarySchema = z
  .object({
    public_id: z.string().min(1),
    created_at: z.string(),
    overall: apiOverallSchema,
    prompt_preview: z.string(),
    prompt_chars: z.number().int().nonnegative(),
  })
  .strict();

export const evaluationListResponseSchema = z
  .object({ evaluations: z.array(evaluationSummarySchema) })
  .strict();
