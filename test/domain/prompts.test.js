import test from "node:test";
import assert from "node:assert/strict";
import { validatePrompt, NAME_MAX } from "../../domain/prompts.js";

const limits = { maxPromptChars: 20000 };

test("a valid entry comes back trimmed", () => {
  const result = validatePrompt(
    { name: "  Support agent  ", body: "  You are…  " },
    limits,
  );

  assert.equal(result.ok, true);
  assert.equal(result.value.name, "Support agent");
  assert.equal(result.value.body, "You are…");
});

test("a name is required, and bounded", () => {
  assert.equal(validatePrompt({ name: "", body: "x" }, limits).ok, false);
  assert.equal(validatePrompt({ name: "   ", body: "x" }, limits).ok, false);
  assert.equal(
    validatePrompt({ name: "a".repeat(NAME_MAX + 1), body: "x" }, limits).ok,
    false,
  );
  assert.equal(
    validatePrompt({ name: "a".repeat(NAME_MAX), body: "x" }, limits).ok,
    true,
  );
});

test("a body is required", () => {
  assert.equal(validatePrompt({ name: "A name", body: "" }, limits).ok, false);
  assert.equal(
    validatePrompt({ name: "A name", body: "   " }, limits).ok,
    false,
  );
});

test("a short body saves, because a library is where a prompt is built up", () => {
  const result = validatePrompt({ name: "A stub", body: "You are" }, limits);
  assert.equal(result.ok, true);
});

test("a body over the analyser’s ceiling is refused, because it could never be submitted", () => {
  const tooLong = "x".repeat(limits.maxPromptChars + 1);
  const result = validatePrompt({ name: "Too long", body: tooLong }, limits);

  assert.equal(result.ok, false);
  assert.match(result.error, /too long/i);
});

test("the ceiling is read per call, so an admin lowering it takes effect at once", () => {
  const body = "x".repeat(500);
  assert.equal(
    validatePrompt({ name: "n", body }, { maxPromptChars: 1000 }).ok,
    true,
  );
  assert.equal(
    validatePrompt({ name: "n", body }, { maxPromptChars: 100 }).ok,
    false,
  );
});
