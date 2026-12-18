import test from "node:test";
import assert from "node:assert/strict";
import {
  AppError,
  SchemaValidationError,
  NotConfiguredError,
  ProviderError,
  DatabaseError,
  toPublicError,
  GENERIC_MESSAGE,
} from "../../lib/errors.js";

test("every application error is an AppError and keeps its name", () => {
  const cases = [
    [new SchemaValidationError("x"), "SchemaValidationError"],
    [new NotConfiguredError("x"), "NotConfiguredError"],
    [new ProviderError("x"), "ProviderError"],
    [new DatabaseError("x"), "DatabaseError"],
  ];
  for (const [error, name] of cases) {
    assert.ok(error instanceof AppError, name);
    assert.ok(error instanceof Error, name);
    assert.equal(error.name, name);
  }
});

test("each error maps to the status the API contract promises", () => {
  assert.equal(toPublicError(new SchemaValidationError("x")).status, 502);
  assert.equal(toPublicError(new NotConfiguredError("x")).status, 503);
  assert.equal(toPublicError(new DatabaseError("x")).status, 500);
});

test("a provider error is 429 only when the provider rate-limited us", () => {
  assert.equal(
    toPublicError(new ProviderError("x", { status: 429 })).status,
    429,
  );
  assert.match(
    toPublicError(new ProviderError("x", { status: 429 })).message,
    /busy/i,
  );

  for (const status of [401, 500, 503, undefined]) {
    const mapped = toPublicError(new ProviderError("x", { status }));
    assert.equal(mapped.status, 502, `provider status ${status}`);
    assert.match(mapped.message, /unavailable/i);
  }
});

test("a provider error keeps the raw provider status for logging", () => {
  assert.equal(new ProviderError("x", { status: 401 }).status, 401);
});

test("public messages never carry the internal message or the cause", () => {
  const cause = new Error("OpenAI 401: invalid api key sk-secret-123");
  const errors = [
    new SchemaValidationError(
      "model output failed schema check at overall.score",
    ),
    new NotConfiguredError(
      "OPENAI_API_KEY is not set. Copy .env.example to .env.",
    ),
    new ProviderError("OpenAI request failed: invalid api key sk-secret-123", {
      status: 401,
      cause,
    }),
    new DatabaseError("failed to store evaluation: SQLITE_FULL", { cause }),
  ];
  for (const error of errors) {
    const { message } = toPublicError(error);
    assert.ok(!message.includes("sk-secret-123"), error.name);
    assert.ok(!message.includes(error.message), error.name);
    assert.ok(!/OpenAI|sqlite|schema check/i.test(message), error.name);
  }
});

test("errors preserve their cause for server-side logging", () => {
  const cause = new Error("root");
  assert.equal(new DatabaseError("wrapped", { cause }).cause, cause);
  assert.equal(new ProviderError("wrapped", { cause }).cause, cause);
});

test("an unknown thrown value falls back to a generic 500", () => {
  for (const thrown of [
    new Error("boom"),
    "a string",
    null,
    undefined,
    { random: true },
  ]) {
    const mapped = toPublicError(thrown);
    assert.equal(mapped.status, 500);
    assert.equal(mapped.message, GENERIC_MESSAGE);
  }
});
