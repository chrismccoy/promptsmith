import test from "node:test";
import assert from "node:assert/strict";
import { tooLong } from "../../domain/limits.js";
import { validatePromptBody } from "../../routes/parse.js";
import { validatePrompt } from "../../domain/prompts.js";
import { validateSubmission } from "../../domain/submissions.js";

test("text at the ceiling fits", () => {
  assert.equal(tooLong("x".repeat(10), 10), null);
});

test("one character over does not", () => {
  assert.match(tooLong("x".repeat(11), 10), /^That prompt is too long\./);
});

test("the ceiling is written the way a person reads a number", () => {
  assert.match(tooLong("x".repeat(20_001), 20_000), /under 20,000 characters/);
});

test("all three entry points refuse a long prompt in the same words", () => {
  const limits = { maxPromptChars: 10, minPromptChars: 1 };
  const long = "x".repeat(11);
  const expected = tooLong(long, 10);

  assert.equal(validatePromptBody({ prompt: long }, limits).error, expected);
  assert.equal(
    validatePrompt({ name: "n", body: long }, limits).error,
    expected,
  );
  assert.equal(validateSubmission({ prompt: long }, limits).error, expected);
});
