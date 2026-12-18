import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-revisions-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const alice = users.insertUser({
    email: "alice@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const bob = users.insertUser({
    email: "bob@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    db,
    alice,
    bob,
    repo: createEvaluationsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a lone review is its own whole chain", () => {
  const { repo, alice, cleanup } = tempStore();
  try {
    const only = repo.insertEvaluation("v1", makeStoredRecord(), alice);
    assert.deepEqual(
      repo.ancestorsOf(only, alice).map((row) => row.id),
      [only],
      "the walk includes the review it started from",
    );
    assert.deepEqual(repo.childrenOf(only, alice), []);
  } finally {
    cleanup();
  }
});

test("the ancestor line runs oldest first", () => {
  const { repo, alice, cleanup } = tempStore();
  try {
    const v1 = repo.insertEvaluation("v1", makeStoredRecord(), alice);
    const v2 = repo.insertEvaluation("v2", makeStoredRecord(), alice, null, v1);
    const v3 = repo.insertEvaluation("v3", makeStoredRecord(), alice, null, v2);

    assert.deepEqual(
      repo.ancestorsOf(v3, alice).map((row) => row.id),
      [v1, v2, v3],
    );
  } finally {
    cleanup();
  }
});

test("a trashed version stays in the line, marked", () => {
  const { repo, alice, cleanup } = tempStore();
  try {
    const v1 = repo.insertEvaluation("v1", makeStoredRecord(), alice);
    const v2 = repo.insertEvaluation("v2", makeStoredRecord(), alice, null, v1);
    repo.trashEvaluation(v1);

    const line = repo.ancestorsOf(v2, alice);
    assert.deepEqual(
      line.map((row) => row.id),
      [v1, v2],
      "history is not rewritten by a delete",
    );
    assert.ok(line[0].deleted_at, "and the panel can tell it is gone");
  } finally {
    cleanup();
  }
});

test("branching gives each child its own straight line, and names the sibling", () => {
  const { repo, alice, cleanup } = tempStore();
  try {
    const v1 = repo.insertEvaluation("v1", makeStoredRecord(), alice);
    const a = repo.insertEvaluation("a", makeStoredRecord(), alice, null, v1);
    const b = repo.insertEvaluation("b", makeStoredRecord(), alice, null, v1);

    assert.deepEqual(
      repo.ancestorsOf(a, alice).map((row) => row.id),
      [v1, a],
    );
    assert.deepEqual(
      repo.ancestorsOf(b, alice).map((row) => row.id),
      [v1, b],
    );
    assert.deepEqual(
      repo
        .childrenOf(v1, alice)
        .map((row) => row.id)
        .sort(),
      [a, b].sort(),
    );
  } finally {
    cleanup();
  }
});

test("the walk never leaves the account that owns the chain", () => {
  const { repo, db, alice, bob, cleanup } = tempStore();
  try {
    const hers = repo.insertEvaluation("hers", makeStoredRecord(), bob);
    const his = repo.insertEvaluation("his", makeStoredRecord(), alice);
    const changed = db
      .prepare("UPDATE evaluations SET parent_id = ? WHERE id = ?")
      .run(hers, his).changes;
    assert.equal(
      changed,
      1,
      "the fixture must actually write the link it is testing",
    );

    assert.deepEqual(
      repo.ancestorsOf(his, alice).map((row) => row.id),
      [his],
      "the walk stops rather than reading a row this account may not see",
    );
    assert.deepEqual(repo.childrenOf(hers, alice), []);
  } finally {
    cleanup();
  }
});

test("a cycle terminates instead of spinning", () => {
  const { repo, db, alice, cleanup } = tempStore();
  try {
    const a = repo.insertEvaluation("a", makeStoredRecord(), alice);
    const b = repo.insertEvaluation("b", makeStoredRecord(), alice, null, a);
    const changed = db
      .prepare("UPDATE evaluations SET parent_id = ? WHERE id = ?")
      .run(b, a).changes;
    assert.equal(
      changed,
      1,
      "the fixture must actually write the cycle it is testing",
    );

    const line = repo.ancestorsOf(b, alice);
    assert.ok(line.length <= 50, `the walk is capped; got ${line.length}`);
  } finally {
    cleanup();
  }
});

test("asking about someone else’s review answers with nothing, not with theirs", () => {
  const { repo, alice, bob, cleanup } = tempStore();
  try {
    const hers = repo.insertEvaluation("hers", makeStoredRecord(), bob);
    assert.deepEqual(repo.ancestorsOf(hers, alice), []);
    assert.deepEqual(repo.childrenOf(hers, alice), []);
  } finally {
    cleanup();
  }
});
