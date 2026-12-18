import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { NotConfiguredError, ProviderError } from "../lib/errors.js";
import {
  EVALUATOR_INSTRUCTIONS,
  buildSubmissionMessage,
} from "../prompts/evaluator.js";
import { modelOutputSchema } from "../domain/model-output.js";

export function createProvider({ openai: openaiConfig, client = null }) {
  let cached = client;

  function getClient() {
    if (cached) return cached;
    if (!openaiConfig.apiKey) {
      throw new NotConfiguredError(
        "OPENAI_API_KEY is not set. Copy .env.example to .env and add a key.",
      );
    }
    cached = new OpenAI({
      apiKey: openaiConfig.apiKey,
      baseURL: openaiConfig.baseURL,
      timeout: openaiConfig.timeoutMs,
      maxRetries: openaiConfig.maxRetries,
    });
    return cached;
  }

  async function evaluatePrompt(
    submittedPrompt,
    { model = openaiConfig.model, effort = openaiConfig.reasoningEffort } = {},
  ) {
    const openai = getClient();

    let response;
    try {
      response = await openai.responses.parse({
        model,
        ...(effort ? { reasoning: { effort } } : {}),
        input: [
          { role: "developer", content: EVALUATOR_INSTRUCTIONS },
          { role: "user", content: buildSubmissionMessage(submittedPrompt) },
        ],
        text: {
          format: zodTextFormat(modelOutputSchema, "prompt_evaluation"),
        },
      });
    } catch (error) {
      throw new ProviderError(
        `OpenAI request failed: ${error?.message ?? "unknown error"}`,
        {
          status: error?.status,
          cause: error,
        },
      );
    }

    if (response.status === "incomplete") {
      throw new ProviderError(
        `OpenAI response incomplete: ${response.incomplete_details?.reason ?? "unknown reason"}`,
      );
    }

    const refusal = response.output
      ?.flatMap((item) => item.content ?? [])
      .find((part) => part.type === "refusal");
    if (refusal) {
      throw new ProviderError(`OpenAI refused the request: ${refusal.refusal}`);
    }

    const parsed = response.output_parsed;
    if (!parsed) {
      throw new ProviderError("OpenAI returned no structured output");
    }

    return {
      output: parsed,
      usage: response.usage
        ? {
            model: response.model ?? model,
            input_tokens: response.usage.input_tokens ?? null,
            output_tokens: response.usage.output_tokens ?? null,
          }
        : null,
    };
  }

  return { evaluatePrompt };
}
