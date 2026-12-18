import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createEvaluationService } from "../../services/evaluation.service.js";
import { makeModelOutput, makeUsage } from "../helpers/fixtures.js";

function tempService(reply) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-cost-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const service = createEvaluationService({
    provider: { evaluatePrompt: async () => reply() },
    repository: createEvaluationsRepository(db),
  });
  return {
    service,
    db,
    userId,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("the token counts and model reach the stored row", async () => {
  const usage = makeUsage({ input_tokens: 1234, output_tokens: 567 });
  const { service, db, userId, cleanup } = tempService(() => ({
    output: makeModelOutput(),
    usage,
  }));
  try {
    const { id } = await service.createEvaluation("a prompt", userId);
    const row = db
      .prepare(
        "SELECT model, prompt_tokens, completion_tokens FROM evaluations WHERE id = ?",
      )
      .get(id);

    assert.equal(row.prompt_tokens, 1234);
    assert.equal(row.completion_tokens, 567);
    assert.equal(row.model, usage.model);
  } finally {
    cleanup();
  }
});

test("a provider that reports no usage still stores the evaluation", async () => {
  const { service, db, userId, cleanup } = tempService(() => ({
    output: makeModelOutput(),
    usage: null,
  }));
  try {
    const { id } = await service.createEvaluation("a prompt", userId);
    const row = db
      .prepare("SELECT model, prompt_tokens FROM evaluations WHERE id = ?")
      .get(id);

    assert.equal(
      row.prompt_tokens,
      null,
      "unknown is null, not zero - zero would be a measurement",
    );
    assert.equal(row.model, null);
  } finally {
    cleanup();
  }
});

test("cost never reaches the response the browser gets", async () => {
  const { service, userId, cleanup } = tempService(() => ({
    output: makeModelOutput(),
    usage: makeUsage(),
  }));
  try {
    const result = await service.createEvaluation("a prompt", userId);
    for (const field of [
      "model",
      "prompt_tokens",
      "completion_tokens",
      "usage",
    ]) {
      assert.ok(
        !(field in result),
        `${field} is an operational detail, not the caller's`,
      );
    }
  } finally {
    cleanup();
  }
});
