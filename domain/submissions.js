import { tooLong } from "./limits.js";

export const SUBMISSION_STATES = Object.freeze([
  "pending",
  "running",
  "done",
  "failed",
]);

export const BOTH_ORIGINS =
  "A submission can revise a review or come from a saved prompt, not both.";

export function isOutstanding(state) {
  return state === "pending" || state === "running";
}

export function validateSubmission(body, limits) {
  const promptId = body?.prompt_id ? String(body.prompt_id) : null;
  const parentId = body?.parent_id ? String(body.parent_id) : null;

  if (promptId && parentId) return { ok: false, error: BOTH_ORIGINS };

  const prompt = String(body?.prompt ?? "").trim();

  if (!prompt && promptId)
    return { ok: true, value: { prompt: "", promptId, parentId } };

  if (!prompt)
    return {
      ok: false,
      error: "Please write a prompt, or choose one from your library.",
    };
  if (prompt.length < limits.minPromptChars) {
    return { ok: false, error: "That prompt is too short to review." };
  }
  const long = tooLong(prompt, limits.maxPromptChars);
  if (long) return { ok: false, error: long };

  return { ok: true, value: { prompt, promptId, parentId } };
}
