import { DIMENSIONS } from "../../domain/taxonomy.js";
import { gradeEvaluation } from "../../domain/grading.js";

export function makeModelOutput(overrides = {}) {
  const base = {
    overall: {
      score: 8.4,
      tier: "Advanced",
      summary:
        "Sectioned prompt with a specified output shape but thin failure handling.",
    },
    dimensions: DIMENSIONS.map((dimension, index) => ({
      key: dimension.key,
      name: dimension.name,
      score: 7 + (index % 3) * 0.5,
      level: "Advanced",
      evidence: `"ROLE" heading present - evidence for ${dimension.key}`,
      explanation: `Explanation for ${dimension.key}.`,
      improvement: `Improvement for ${dimension.key}.`,
    })),
    strengths: [
      {
        label: "Named single-purpose sections",
        evidence:
          'The prompt opens with "ROLE", then "INPUT", then "CONSTRAINTS", each holding one responsibility.',
        why: "A reader - or a model - can locate the rule that governs a decision without scanning the whole prompt.",
      },
      {
        label: "Explicit output schema",
        evidence: "The OUTPUT section names every field and its type.",
        why: "Downstream code can parse the result without guessing.",
      },
    ],
    risks: [
      {
        label: "Unbounded repair loop",
        risk: 'The prompt says to "try again" on a validation failure without naming a maximum number of attempts.',
        failure_scenario:
          "A permanently malformed input makes the model retry until the context window is exhausted.",
      },
      {
        label: "No refusal behavior",
        risk: "Nothing states what to emit when the request cannot be satisfied at all.",
        failure_scenario:
          "Given an out-of-scope request, the model invents a partial answer instead of declining.",
      },
    ],
    top_improvement: {
      label: "Bound the repair loop",
      edit: "Replace the open-ended retry instruction with a hard cap and a defined terminal state.",
      before: "If validation fails, try again.",
      after:
        'If validation fails, retry at most twice, then return {"error":"validation_failed"} and stop.',
    },
    structural_risks: [],
  };
  return { ...base, ...overrides };
}

export function makeStubClient(handler) {
  return {
    responses: {
      parse: async (request) => handler(request),
    },
  };
}

export function okResponse(parsed, usage = null) {
  return {
    status: "completed",
    output: [],
    output_parsed: parsed,
    ...(usage
      ? {
          model: usage.model,
          usage: {
            input_tokens: usage.input_tokens,
            output_tokens: usage.output_tokens,
          },
        }
      : {}),
  };
}

export function makeUsage(overrides = {}) {
  return {
    model: "gpt-test-1",
    input_tokens: 900,
    output_tokens: 400,
    ...overrides,
  };
}

export function makeStoredRecord(overrides = {}) {
  const output = makeModelOutput();
  return { ...output, overall: gradeEvaluation(output.overall), ...overrides };
}

export function slugOf(repository, id) {
  return repository.publicIdOf(id);
}
