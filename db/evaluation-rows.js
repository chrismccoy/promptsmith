import { CONSOLE_LOGGER } from "../lib/logger.js";
import { newPublicId } from "../lib/tokens.js";

const DIMENSION_COLUMNS = [
  ["dimension_key", "key"],
  ["dimension_name", "name"],
  ["score", "score"],
  ["level", "level"],
  ["evidence", "evidence"],
  ["explanation", "explanation"],
  ["improvement", "improvement"],
];

const JSON_COLUMNS = [
  "strengths",
  "risks",
  "top_improvement",
  "structural_risks",
];

export const DIMENSION_COLUMN_NAMES = DIMENSION_COLUMNS.map(
  ([column]) => column,
);

export function toEvaluationRow(
  prompt,
  record,
  userId,
  usage = null,
  parentId = null,
  promptId = null,
) {
  const row = {
    prompt,
    public_id: newPublicId(),
    user_id: userId,
    parent_id: parentId,
    prompt_id: promptId,
    overall_score: record.overall.score,
    grade: record.overall.grade,
    tier: record.overall.tier,
    summary: record.overall.summary,
    model: usage?.model ?? null,
    prompt_tokens: usage?.input_tokens ?? null,
    completion_tokens: usage?.output_tokens ?? null,
  };
  for (const column of JSON_COLUMNS)
    row[column] = JSON.stringify(record[column]);
  return row;
}

export function toDimensionRow(evaluationId, dimension) {
  const row = { evaluation_id: evaluationId };
  for (const [column, field] of DIMENSION_COLUMNS)
    row[column] = dimension[field];
  return row;
}

export function fromDimensionRow(row) {
  return Object.fromEntries(
    DIMENSION_COLUMNS.map(([column, field]) => [field, row[column]]),
  );
}

function parseJsonColumn(value, fallback, { id, column, logger }) {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch (error) {
    logger.error(
      `[db] evaluation ${id} has unparseable JSON in "${column}":`,
      error.message,
    );
    return fallback;
  }
}

export function overallFrom(row) {
  return {
    score: row.overall_score,
    grade: row.grade,
    tier: row.tier,
    summary: row.summary,
  };
}

const UNREADABLE_IMPROVEMENT = Object.freeze({
  label: "Not available",
  edit: "This part of the review could not be read.",
  before: "",
  after: "",
});

export function fromEvaluationRow(row, dimensionRows, logger = CONSOLE_LOGGER) {
  return {
    public_id: row.public_id,
    created_at: row.created_at,
    prompt: row.prompt,
    overall: overallFrom(row),
    dimensions: dimensionRows.map(fromDimensionRow),
    strengths: parseJsonColumn(row.strengths, [], {
      id: row.id,
      column: "strengths",
      logger,
    }),
    risks: parseJsonColumn(row.risks, [], {
      id: row.id,
      column: "risks",
      logger,
    }),
    top_improvement: parseJsonColumn(
      row.top_improvement,
      UNREADABLE_IMPROVEMENT,
      {
        id: row.id,
        column: "top_improvement",
        logger,
      },
    ),
    structural_risks: parseJsonColumn(row.structural_risks, [], {
      id: row.id,
      column: "structural_risks",
      logger,
    }),
  };
}
