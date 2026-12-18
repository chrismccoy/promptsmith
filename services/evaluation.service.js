import { gradeEvaluation, normalizeDimension } from "../domain/grading.js";
import { validateModelOutput } from "../domain/model-output.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";

export function createEvaluationService({
  provider,
  repository,
  logger = CONSOLE_LOGGER,
}) {
  async function createEvaluation(
    prompt,
    userId,
    { model, parentId = null, promptId = null } = {},
  ) {
    const { output, usage } = await provider.evaluatePrompt(prompt, { model });
    const validated = validateModelOutput(output);

    const overall = gradeEvaluation(validated.overall);
    const record = {
      overall: {
        score: overall.score,
        grade: overall.grade,
        tier: overall.tier,
        summary: overall.summary,
      },
      dimensions: validated.dimensions.map(normalizeDimension),
      strengths: validated.strengths,
      risks: validated.risks,
      top_improvement: validated.top_improvement,
      structural_risks: validated.structural_risks,
    };

    if (overall.tierAdjusted) {
      const said =
        overall.modelTier === null
          ? "no valid tier"
          : `tier "${overall.modelTier}"`;
      logger.warn(
        `[evaluation] model gave ${said} for score ${overall.score}; normalised to "${overall.tier}"`,
      );
    }

    const id = repository.insertEvaluation(
      prompt,
      record,
      userId,
      usage,
      parentId,
      promptId,
    );
    return { id, public_id: repository.publicIdOf(id), ...record };
  }

  return { createEvaluation };
}
