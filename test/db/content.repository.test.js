import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createContentRepository } from "../../db/content.repository.js";
import { createMemoryLogger } from "../../lib/logger.js";
import { contentDefaults } from "../../domain/content/index.js";
import { DatabaseError } from "../../lib/errors.js";

const first = { ...contentDefaults().pricing, heading: "Launch prices" };
const second = { ...contentDefaults().pricing, heading: "Raised prices" };

function tempWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-content-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const repo = createContentRepository(db, { logger: createMemoryLogger() });
  repo.seed(contentDefaults());
  return {
    db,
    repo,
    users,
    admin: users.insertUser({
      email: "admin@example.com",
      passwordHash: "x:y",
      role: "admin",
    }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a save keeps what it replaced, exactly once", () => {
  const { repo, admin, cleanup } = tempWorld();
  try {
    repo.write("pricing", first, { note: "launch prices", by: admin });
    repo.write("pricing", second, { note: "raised Pro", by: admin });

    const history = repo.revisions("pricing");

    assert.equal(history.length, 2, "the two values that were replaced");
    assert.deepEqual(
      history[0].value,
      first,
      "newest first, and it is the replaced value",
    );
    assert.equal(
      history[0].note,
      "raised Pro",
      "the note describes the change that replaced it",
    );
    assert.deepEqual(repo.read("pricing"), second);
  } finally {
    cleanup();
  }
});

test("restoring writes a new revision rather than rewinding", () => {
  const { repo, admin, cleanup } = tempWorld();
  try {
    repo.write("pricing", first, { by: admin });
    repo.write("pricing", second, { by: admin });
    const [replaced] = repo.revisions("pricing");
    const before = repo.revisions("pricing").length;

    repo.restore(replaced.id, { by: admin });

    assert.deepEqual(
      repo.read("pricing"),
      first,
      "the old value is current again",
    );
    assert.equal(
      repo.revisions("pricing").length,
      before + 1,
      "and nothing was removed",
    );
  } finally {
    cleanup();
  }
});

test("a corrupt row reads as the default rather than throwing", () => {
  const { db, repo, cleanup } = tempWorld();
  try {
    db.prepare(
      "UPDATE content_blocks SET value = '{not json' WHERE key = 'pricing'",
    ).run();

    assert.deepEqual(
      repo.read("pricing"),
      contentDefaults().pricing,
      "the page still renders",
    );
  } finally {
    cleanup();
  }
});

test("a row that no longer satisfies the schema reads as the default too", () => {
  const { db, repo, cleanup } = tempWorld();
  try {
    db.prepare(
      "UPDATE content_blocks SET value = '{\"heading\":\"x\"}' WHERE key = 'pricing'",
    ).run();

    assert.deepEqual(repo.read("pricing"), contentDefaults().pricing);
  } finally {
    cleanup();
  }
});

test("the cache is dropped by the write that changes it", () => {
  const { repo, admin, cleanup } = tempWorld();
  try {
    repo.read("pricing");
    repo.write("pricing", second, { by: admin });

    assert.deepEqual(repo.read("pricing"), second, "no restart, no stale read");
  } finally {
    cleanup();
  }
});

test("deleting the administrator leaves the revision, with nobody named", () => {
  const { repo, users, admin, cleanup } = tempWorld();
  try {
    repo.write("pricing", first, { by: admin });
    repo.write("pricing", second, { by: admin });

    users.deleteUser(admin);

    const history = repo.revisions("pricing");
    assert.equal(history.length, 2, "the record survives its author");
    assert.equal(history[0].created_by, null);
  } finally {
    cleanup();
  }
});

test("seeding is idempotent, so a restart does not overwrite an edit", () => {
  const { repo, admin, cleanup } = tempWorld();
  try {
    repo.write("pricing", second, { by: admin });

    repo.seed(contentDefaults());

    assert.deepEqual(repo.read("pricing"), second);
    assert.equal(
      repo.revisions("pricing").length,
      1,
      "and seeding is not an edit",
    );
  } finally {
    cleanup();
  }
});

test("restoring a revision that does not exist changes nothing", () => {
  const { repo, admin, cleanup } = tempWorld();
  try {
    repo.write("pricing", second, { by: admin });

    assert.equal(repo.restore(9999, { by: admin }), false);
    assert.deepEqual(repo.read("pricing"), second);
    assert.equal(repo.revisions("pricing").length, 1);
  } finally {
    cleanup();
  }
});

test("a failed read is a database error, not an empty page", () => {
  const { repo, db, cleanup } = tempWorld();
  try {
    db.exec("DROP TABLE content_blocks");

    assert.throws(() => repo.read("pricing"), DatabaseError);
  } finally {
    cleanup();
  }
});
