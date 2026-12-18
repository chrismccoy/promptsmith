import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../db/database.js";
import { createUsersRepository } from "../db/users.repository.js";
import { createPromptsRepository } from "../db/prompts.repository.js";
import { createSubmissionsRepository } from "../db/submissions.repository.js";
import { createGiftCodesRepository } from "../db/gift-codes.repository.js";
import { createEvaluationsRepository } from "../db/evaluations.repository.js";
import { guard } from "../db/guard.js";
import { AppError } from "../lib/errors.js";
import { newHoldToken } from "../lib/tokens.js";
import { makeStoredRecord } from "./helpers/fixtures.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-db-smells-"));
let db;
let alice;
let bob;

before(() => {
  db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  alice = users.insertUser({
    email: "alice@example.com",
    passwordHash: "x",
    role: "user",
  });
  bob = users.insertUser({
    email: "bob@example.com",
    passwordHash: "x",
    role: "user",
  });
});

after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("held prompts get a token of their own kind", () => {
  assert.match(newHoldToken(), /^[A-Za-z0-9_-]{43}$/);
});

test("a gift code expiry compares as a time, not as text", () => {
  const codes = createGiftCodesRepository(db);
  codes.create(
    {
      code: "TIMEZONE",
      grant_kind: "credits",
      grant_amount: 1,
      max_redemptions: null,
      expires_at: "2026-06-01 10:00:00",
      disabled_at: null,
    },
    alice,
  );
  assert.ok(
    codes.findRedeemable("TIMEZONE", "2026-06-01T09:00:00.000Z"),
    "an hour before expiry",
  );
  assert.equal(
    codes.findRedeemable("TIMEZONE", "2026-06-01T11:00:00.000Z"),
    null,
  );
});

test("a submission without a ledger entry can be recorded", () => {
  const submissions = createSubmissionsRepository(db);
  assert.doesNotThrow(() =>
    submissions.create({ userId: alice, prompt: "free" }),
  );
});

test("a prompt can only be changed or deleted by its owner", () => {
  const prompts = createPromptsRepository(db);
  const id = prompts.findIdByPublicId(
    prompts.create(alice, { name: "Mine", body: "b" }),
  );
  assert.equal(prompts.update(id, bob, { name: "Taken", body: "x" }), false);
  assert.equal(prompts.deletePrompt(id, bob), false);
  assert.equal(prompts.findById(id).name, "Mine");
  assert.equal(prompts.update(id, alice, { name: "Renamed", body: "b" }), true);
});

test("a revision line longer than the limit says it was cut short", () => {
  const evaluations = createEvaluationsRepository(db);
  let parent = null;
  for (let n = 0; n < 52; n += 1) {
    parent = evaluations.insertEvaluation(
      `v${n}`,
      makeStoredRecord(),
      alice,
      null,
      parent,
    );
  }
  const { line, truncated } = evaluations.revisionLine(parent, alice);
  assert.equal(truncated, true);
  assert.equal(line.length, 50);
  assert.equal(line.at(-1).id, parent, "the newest version is still last");
  const short = evaluations.revisionLine(
    evaluations.insertEvaluation("solo", makeStoredRecord(), alice),
    alice,
  );
  assert.equal(short.truncated, false);
});

test("a describe callback that throws does not hide the original error", () => {
  const wrapped = guard(
    () => {
      throw new Error("describe broke");
    },
    () => {
      throw new Error("the real failure");
    },
  );
  assert.throws(wrapped, /the real failure/);
});

test("an AppError without a cause has no cause property", () => {
  assert.equal(Object.hasOwn(new AppError("x"), "cause"), false);
  assert.equal(new AppError("x", { cause: "why" }).cause, "why");
});
