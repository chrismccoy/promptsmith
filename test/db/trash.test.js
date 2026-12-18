import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createCreditsRepository } from "../../db/credits.repository.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-trash-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const repo = createEvaluationsRepository(db);
  return {
    db,
    repo,
    userId,
    credits: createCreditsRepository(db),
    id: repo.insertEvaluation("a prompt to trash", makeStoredRecord(), userId),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("every read hides a trashed analysis", () => {
  const { repo, userId, id, cleanup } = tempRepo();
  try {
    const kept = repo.insertEvaluation(
      "a prompt to keep",
      makeStoredRecord(),
      userId,
    );
    repo.trashEvaluation(id);

    assert.equal(repo.findEvaluation(id), null, "findEvaluation");
    assert.equal(repo.findOwnerId(id), null, "findOwnerId");
    assert.equal(repo.findShareState(id), null, "findShareState");
    assert.deepEqual(
      repo.listEvaluations({ limit: 50, userId }).map((row) => row.id),
      [kept],
      "listEvaluations",
    );
    assert.equal(repo.countEvaluations({ userId }), 1, "countEvaluations");
    assert.equal(repo.countEvaluations(), 1, "countEvaluations, every owner");
  } finally {
    cleanup();
  }
});

test("the trash lists exactly what was trashed", () => {
  const { repo, userId, id, cleanup } = tempRepo();
  try {
    repo.insertEvaluation("a prompt to keep", makeStoredRecord(), userId);
    repo.trashEvaluation(id);

    assert.deepEqual(
      repo.listTrashed({ limit: 50, userId }).map((row) => row.id),
      [id],
    );
    assert.equal(repo.countTrashed({ userId }), 1);
  } finally {
    cleanup();
  }
});

test("restoring puts it back exactly as it was", () => {
  const { repo, userId, id, cleanup } = tempRepo();
  try {
    const before = repo.findEvaluation(id);
    repo.trashEvaluation(id);
    repo.restoreEvaluation(id);

    assert.deepEqual(
      repo.findEvaluation(id),
      before,
      "nothing about the record changed",
    );
    assert.equal(repo.countTrashed({ userId }), 0);
  } finally {
    cleanup();
  }
});

test("trashing revokes the share link, and restoring does not bring it back", () => {
  const { repo, id, cleanup } = tempRepo();
  try {
    const token = repo.shareEvaluation(id);
    assert.ok(repo.findByShareToken(token));

    repo.trashEvaluation(id);
    assert.equal(
      repo.findByShareToken(token),
      null,
      "a trashed analysis is not shared",
    );

    repo.restoreEvaluation(id);
    assert.equal(
      repo.findByShareToken(token),
      null,
      "a revoked link never comes back to life",
    );
    assert.equal(
      repo.findShareState(id),
      null,
      "and the analysis is back in the unshared state",
    );
  } finally {
    cleanup();
  }
});

test("a restored analysis can be shared again, under a new link", () => {
  const { repo, id, cleanup } = tempRepo();
  try {
    const original = repo.shareEvaluation(id);
    repo.trashEvaluation(id);
    repo.restoreEvaluation(id);

    const replacement = repo.shareEvaluation(id);

    assert.notEqual(
      replacement,
      original,
      "a new link, not the old one resurrected",
    );
    assert.equal(
      repo.findByShareToken(replacement).public_id,
      repo.publicIdOf(id),
      "and it works",
    );
    assert.equal(
      repo.findByShareToken(original),
      null,
      "while the old one stays dead",
    );
  } finally {
    cleanup();
  }
});

test("something in the trash cannot be shared", () => {
  const { repo, id, cleanup } = tempRepo();
  try {
    repo.trashEvaluation(id);
    const token = repo.shareEvaluation(id);

    assert.equal(token, null, "sharing a trashed analysis does nothing");
    repo.restoreEvaluation(id);
    assert.equal(
      repo.findShareState(id),
      null,
      "and the restore is still unshared",
    );
  } finally {
    cleanup();
  }
});

test("a trashed analysis keeps its dimensions, so a restore is whole", () => {
  const { db, repo, id, cleanup } = tempRepo();
  try {
    repo.trashEvaluation(id);

    assert.ok(
      db
        .prepare(
          "SELECT count(*) AS n FROM evaluation_dimensions WHERE evaluation_id = ?",
        )
        .get(id).n > 0,
      "trashing is not deleting",
    );
    repo.restoreEvaluation(id);
    assert.equal(repo.findEvaluation(id).dimensions.length, 8);
  } finally {
    cleanup();
  }
});

test("purging removes it and its dimensions for good", () => {
  const { db, repo, userId, id, cleanup } = tempRepo();
  try {
    repo.trashEvaluation(id);
    repo.purgeEvaluation(id);

    assert.equal(repo.findEvaluation(id), null);
    assert.equal(repo.countTrashed({ userId }), 0);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) AS n FROM evaluation_dimensions WHERE evaluation_id = ?",
        )
        .get(id).n,
      0,
    );
  } finally {
    cleanup();
  }
});

test("something not in the trash cannot be purged", () => {
  const { repo, id, cleanup } = tempRepo();
  try {
    assert.equal(
      repo.purgeEvaluation(id),
      false,
      "purging is a second step, never a first",
    );
    assert.ok(repo.findEvaluation(id), "and it is untouched");
  } finally {
    cleanup();
  }
});

test("neither trashing nor purging refunds the credit", () => {
  const { repo, credits, userId, id, cleanup } = tempRepo();
  try {
    credits.grant(userId, 5, "admin_grant");
    const entryId = credits.reserve(userId);
    credits.settle(entryId, id);
    const spent = credits.balance(userId);

    repo.trashEvaluation(id);
    assert.equal(credits.balance(userId), spent, "the trash is not a refund");

    repo.purgeEvaluation(id);
    assert.equal(credits.balance(userId), spent, "and neither is emptying it");
    assert.equal(
      credits.listEntries(userId).find((entry) => entry.id === entryId).delta,
      -1,
      "the debit stays; a ledger that forgets a spend cannot explain a balance",
    );
  } finally {
    cleanup();
  }
});

test("ownership can still be established for something in the trash", () => {
  const { repo, userId, id, cleanup } = tempRepo();
  try {
    repo.trashEvaluation(id);

    assert.equal(repo.findOwnerId(id), null, "hidden from the ordinary path");
    assert.equal(
      repo.findOwnerId(id, { includeTrashed: true }),
      userId,
      "but restoring it has to know whose it is",
    );
  } finally {
    cleanup();
  }
});

test("purging a parent leaves its child as the head of its own chain", () => {
  const { repo, userId, cleanup } = tempRepo();
  try {
    const first = repo.insertEvaluation("v1", makeStoredRecord(), userId);
    const second = repo.insertEvaluation(
      "v2",
      makeStoredRecord(),
      userId,
      null,
      first,
    );

    repo.trashEvaluation(first);
    repo.purgeEvaluation(first);

    assert.ok(repo.findEvaluation(second), "the child survives the purge");
    assert.equal(
      repo.parentIdOf(second),
      null,
      "and has become the head of its own chain",
    );
  } finally {
    cleanup();
  }
});

test("trashing and restoring a parent leave the link alone", () => {
  const { repo, userId, cleanup } = tempRepo();
  try {
    const first = repo.insertEvaluation("v1", makeStoredRecord(), userId);
    const second = repo.insertEvaluation(
      "v2",
      makeStoredRecord(),
      userId,
      null,
      first,
    );

    repo.trashEvaluation(first);
    assert.equal(
      repo.parentIdOf(second),
      first,
      "the trash hides a row; it does not unlink it",
    );

    repo.restoreEvaluation(first);
    assert.equal(repo.parentIdOf(second), first);
  } finally {
    cleanup();
  }
});
