import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../../db/migrations.js";
import {
  SUBMISSION_STATES,
  isOutstanding,
  validateSubmission,
} from "../../domain/submissions.js";

const LIMITS = { maxPromptChars: 100, minPromptChars: 1 };

test("the states are exactly the ones the database will accept", () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-submission-states-"),
  );
  const db = new Database(path.join(dir, "test.sqlite"));
  try {
    runMigrations(db);
    const sql = db
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'submissions'")
      .get().sql;

    for (const state of SUBMISSION_STATES) {
      assert.ok(
        sql.includes(`'${state}'`),
        `${state} is not in the CHECK constraint`,
      );
    }
    assert.equal(
      sql.match(/'(pending|running|done|failed)'/g).length,
      SUBMISSION_STATES.length,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("outstanding is pending and running, and nothing else", () => {
  assert.equal(isOutstanding("pending"), true);
  assert.equal(isOutstanding("running"), true);
  assert.equal(isOutstanding("done"), false);
  assert.equal(isOutstanding("failed"), false);
  assert.equal(isOutstanding(undefined), false);
});

test("a submission revises a review or comes from a saved prompt, never both", () => {
  const result = validateSubmission(
    { prompt: "x", prompt_id: "aaa", parent_id: "bbb" },
    LIMITS,
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /not both/i);
});

test("an empty or oversized prompt is refused before anything is reserved", () => {
  assert.equal(validateSubmission({ prompt: "   " }, LIMITS).ok, false);
  assert.equal(
    validateSubmission({ prompt: "x".repeat(101) }, LIMITS).ok,
    false,
  );
  assert.equal(validateSubmission({ prompt: "fine" }, LIMITS).ok, true);
});

test("a submission from the library carries no prompt text of its own", () => {
  const result = validateSubmission({ prompt_id: "aaa" }, LIMITS);

  assert.equal(result.ok, true);
  assert.equal(result.value.promptId, "aaa");
  assert.equal(result.value.prompt, "");
});

test("a prompt is trimmed, and the ids come back as given or null", () => {
  const result = validateSubmission({ prompt: "  spaced  " }, LIMITS);

  assert.equal(result.value.prompt, "spaced");
  assert.equal(result.value.promptId, null);
  assert.equal(result.value.parentId, null);
});
