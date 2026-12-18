import { tooLong } from "./limits.js";

export const NAME_MAX = 80;

export function validatePrompt(body, limits) {
  const name = String(body?.name ?? "").trim();
  const text = String(body?.body ?? "").trim();

  if (!name) return { ok: false, error: "Please give this prompt a name." };
  if (name.length > NAME_MAX) {
    return {
      ok: false,
      error: `A name must be at most ${NAME_MAX} characters.`,
    };
  }
  if (!text) return { ok: false, error: "Please write the prompt itself." };
  const long = tooLong(text, limits.maxPromptChars);
  if (long) return { ok: false, error: long };

  return { ok: true, value: { name, body: text } };
}
