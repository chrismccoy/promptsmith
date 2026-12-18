import test from "node:test";
import assert from "node:assert/strict";
import {
  validatePromptBody,
  parseId,
  parseLimit,
  MAX_LIST_LIMIT,
  DEFAULT_LIST_LIMIT,
} from "../../routes/parse.js";

const limits = { minPromptChars: 1, maxPromptChars: 500 };

test("a well-formed body yields the trimmed prompt", () => {
  assert.deepEqual(validatePromptBody({ prompt: "  hello  " }, limits), {
    ok: true,
    value: "hello",
  });
});

test("a body that is not a JSON object is refused", () => {
  for (const body of [null, undefined, [], "a string", 42]) {
    assert.ok(
      validatePromptBody(body, limits).error,
      `${JSON.stringify(body)} should be refused`,
    );
  }
});

test("a missing or non-string prompt is refused by name", () => {
  assert.match(validatePromptBody({}, limits).error, /"prompt" is required/);
  assert.match(
    validatePromptBody({ prompt: 42 }, limits).error,
    /must be a string/,
  );
});

test("an empty or whitespace-only prompt is refused", () => {
  for (const prompt of ["", "   ", "\n\t "]) {
    assert.match(
      validatePromptBody({ prompt }, limits).error,
      /paste a prompt/i,
    );
  }
});

test("the length limit applies after trimming, and names the limit", () => {
  assert.equal(
    validatePromptBody({ prompt: `  ${"x".repeat(500)}  ` }, limits).value
      .length,
    500,
  );
  const error = validatePromptBody({ prompt: "x".repeat(501) }, limits).error;
  assert.match(error, /too long/i);
  assert.match(error, /500/);
});

test("an id must be a positive whole number", () => {
  assert.equal(parseId("1"), 1);
  assert.equal(parseId("42"), 42);
  for (const bad of [
    "0",
    "-1",
    "1.5",
    "abc",
    "",
    " 1",
    "1e3",
    undefined,
    null,
  ]) {
    assert.equal(parseId(bad), null, `id "${bad}" should be refused`);
  }
});

test("an id beyond safe integer range is refused rather than rounded", () => {
  assert.equal(parseId("9007199254740993"), null);
});

test("an absent limit takes the default, and a present one is bounded", () => {
  assert.equal(parseLimit(undefined), DEFAULT_LIST_LIMIT);
  assert.equal(parseLimit("5"), 5);
  assert.equal(parseLimit("9999"), MAX_LIST_LIMIT, "the cap applies");
});

test("an unusable limit is refused rather than silently defaulted", () => {
  for (const bad of ["0", "-3", "many", "1.5", ""]) {
    assert.equal(parseLimit(bad), null, `limit "${bad}" should be refused`);
  }
});

test("the caller can override the default and the cap", () => {
  assert.equal(parseLimit(undefined, { fallback: 3 }), 3);
  assert.equal(parseLimit("100", { max: 10 }), 10);
});
