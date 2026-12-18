import { z } from "zod";
import { SchemaValidationError } from "../lib/errors.js";
import { tidyText, tidySnippet } from "../lib/text.js";
import {
  dimensionShape,
  strengthShape,
  riskShape,
  topImprovementShape,
  structuralRiskShape,
  overallShape,
} from "./shapes.js";
import {
  DIMENSIONS,
  DIMENSION_KEYS,
  DIMENSION_NAMES,
  TIERS,
  LEVELS,
  clampScore,
} from "./taxonomy.js";

export const STRUCTURAL_RISK_KINDS = Object.freeze([
  "injection",
  "contradiction",
  "unreachable_logic",
]);

const rawTextSchema = z.string();

const modelDimensionSchema = dimensionShape({
  key: z.enum(DIMENSION_KEYS),
  text: rawTextSchema,
  score: z.number(),
  level: z.enum(LEVELS),
});

export const modelOutputSchema = z.object({
  overall: overallShape({
    score: z.number(),
    tier: z.enum(TIERS),
    text: rawTextSchema,
  }),
  dimensions: z.array(modelDimensionSchema),
  strengths: z.array(strengthShape({ text: rawTextSchema })),
  risks: z.array(riskShape({ text: rawTextSchema })),
  top_improvement: topImprovementShape({
    text: rawTextSchema,
    snippet: rawTextSchema,
  }),
  structural_risks: z.array(
    structuralRiskShape({
      kind: z.enum(STRUCTURAL_RISK_KINDS),
      text: rawTextSchema,
    }),
  ),
});

const MAX_LIST_ITEMS = 6;

function required(value, field) {
  const text = tidyText(value);
  if (!text) throw new SchemaValidationError(`${field} must not be empty`);
  return text;
}

function cleanObjectList(items, fields) {
  return items
    .map((item) =>
      Object.fromEntries(fields.map((name) => [name, tidyText(item[name])])),
    )
    .filter((item) => fields.every((name) => item[name]))
    .slice(0, MAX_LIST_ITEMS);
}

function canonicaliseDimensions(dimensions) {
  if (dimensions.length !== DIMENSIONS.length) {
    throw new SchemaValidationError(
      `expected exactly ${DIMENSIONS.length} dimensions, received ${dimensions.length}`,
    );
  }

  return dimensions.map((dimension, index) => {
    const expectedKey = DIMENSION_KEYS[index];
    if (dimension.key !== expectedKey) {
      throw new SchemaValidationError(
        `dimension ${index + 1} must have key "${expectedKey}" (received "${dimension.key}")`,
      );
    }
    return {
      key: expectedKey,
      name: DIMENSION_NAMES[expectedKey],
      score: clampScore(dimension.score),
      level: dimension.level,
      evidence: required(
        dimension.evidence,
        `dimensions.${expectedKey}.evidence`,
      ),
      explanation: required(
        dimension.explanation,
        `dimensions.${expectedKey}.explanation`,
      ),
      improvement: required(
        dimension.improvement,
        `dimensions.${expectedKey}.improvement`,
      ),
    };
  });
}

export function validateModelOutput(raw) {
  const parsed = modelOutputSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SchemaValidationError(
      `model output failed schema check at ${issue?.path?.join(".") || "(root)"}: ${issue?.message || "unknown issue"}`,
    );
  }

  const validated = parsed.data;

  return {
    overall: {
      score: clampScore(validated.overall.score),
      tier: validated.overall.tier,
      summary: required(validated.overall.summary, "overall.summary"),
    },
    dimensions: canonicaliseDimensions(validated.dimensions),
    strengths: cleanObjectList(validated.strengths, [
      "label",
      "evidence",
      "why",
    ]),
    risks: cleanObjectList(validated.risks, [
      "label",
      "risk",
      "failure_scenario",
    ]),
    top_improvement: {
      label: required(validated.top_improvement.label, "top_improvement.label"),
      edit: required(validated.top_improvement.edit, "top_improvement.edit"),
      before: tidySnippet(validated.top_improvement.before),
      after: tidySnippet(validated.top_improvement.after),
    },
    structural_risks: validated.structural_risks
      .map((item) => ({
        kind: item.kind,
        quote: tidyText(item.quote),
        note: tidyText(item.note),
      }))
      .filter((item) => item.quote && item.note)
      .slice(0, MAX_LIST_ITEMS),
  };
}
