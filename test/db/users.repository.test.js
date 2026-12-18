import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { DatabaseError } from "../../lib/errors.js";

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-users-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    db,
    repo: createUsersRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a user round-trips by id and by email", () => {
  const { repo, cleanup } = tempRepo();
  try {
    const id = repo.insertUser({
      email: "a@example.com",
      passwordHash: "salt:key",
      role: "admin",
    });
    assert.equal(typeof id, "number");

    const byId = repo.findById(id);
    assert.equal(byId.email, "a@example.com");
    assert.equal(byId.role, "admin");
    assert.equal(byId.verified_at, null);
    assert.equal(repo.findByEmail("a@example.com").id, id);
  } finally {
    cleanup();
  }
});

test("email lookup is case-insensitive and stored lowercase", () => {
  const { repo, cleanup } = tempRepo();
  try {
    repo.insertUser({
      email: "  Mixed@Example.COM ",
      passwordHash: "salt:key",
      role: "user",
    });
    assert.equal(
      repo.findByEmail("mixed@example.com").email,
      "mixed@example.com",
    );
    assert.equal(
      repo.findByEmail("  MIXED@EXAMPLE.COM  ").email,
      "mixed@example.com",
    );
  } finally {
    cleanup();
  }
});

test("an unknown user is null, not an error", () => {
  const { repo, cleanup } = tempRepo();
  try {
    assert.equal(repo.findByEmail("nobody@example.com"), null);
    assert.equal(repo.findById(9999), null);
  } finally {
    cleanup();
  }
});

test("a duplicate email is refused as a DatabaseError", () => {
  const { repo, cleanup } = tempRepo();
  try {
    repo.insertUser({
      email: "a@example.com",
      passwordHash: "salt:key",
      role: "user",
    });
    assert.throws(
      () =>
        repo.insertUser({
          email: "A@example.com",
          passwordHash: "other:key",
          role: "user",
        }),
      DatabaseError,
      "case must not create a second account for the same person",
    );
  } finally {
    cleanup();
  }
});

test("deleting a user reports whether anything was deleted", () => {
  const { repo, cleanup } = tempRepo();
  try {
    const id = repo.insertUser({
      email: "a@example.com",
      passwordHash: "salt:key",
      role: "user",
    });
    assert.equal(repo.deleteUser(id), true);
    assert.equal(repo.findById(id), null);
    assert.equal(repo.deleteUser(id), false, "deleting twice is not an error");
  } finally {
    cleanup();
  }
});

test("admins can be counted, so the last one can be protected", () => {
  const { repo, cleanup } = tempRepo();
  try {
    assert.equal(repo.countAdmins(), 0);
    repo.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "admin",
    });
    repo.insertUser({
      email: "b@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    assert.equal(repo.countAdmins(), 1);
  } finally {
    cleanup();
  }
});

test("users list newest first", () => {
  const { repo, cleanup } = tempRepo();
  try {
    const first = repo.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "admin",
    });
    const second = repo.insertUser({
      email: "b@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    assert.deepEqual(
      repo.listUsers().map((u) => u.id),
      [second, first],
    );
  } finally {
    cleanup();
  }
});

test("deleting a user takes their evaluations with them", () => {
  const { repo, db, cleanup } = tempRepo();
  try {
    const id = repo.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    db.prepare(
      `INSERT INTO evaluations (public_id, user_id, prompt, overall_score, grade, tier, summary)
       VALUES (?,?,?,?,?,?,?)`,
    ).run("a-fixed-slug", id, "their prompt", 8.4, "B", "Advanced", "s");

    repo.deleteUser(id);
    assert.equal(db.prepare("SELECT count(*) c FROM evaluations").get().c, 0);
  } finally {
    cleanup();
  }
});

test("a stripe customer is attached to an account", () => {
  const { repo, cleanup } = tempRepo();
  try {
    const id = repo.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    assert.equal(
      repo.findById(id).stripe_customer_id,
      null,
      "null until something charges them",
    );

    assert.equal(repo.setStripeCustomer(id, "cus_1"), true);
    assert.equal(repo.findById(id).stripe_customer_id, "cus_1");
  } finally {
    cleanup();
  }
});

test("attaching a customer to an account that is gone changes nothing", () => {
  const { repo, cleanup } = tempRepo();
  try {
    assert.equal(repo.setStripeCustomer(999_999, "cus_1"), false);
  } finally {
    cleanup();
  }
});

test("a failed write is reported as a database error, not a driver one", () => {
  const { repo, db, cleanup } = tempRepo();
  try {
    const id = repo.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    db.exec("DROP TABLE users");

    assert.throws(() => repo.deleteUser(id), DatabaseError);
    assert.throws(() => repo.updatePassword(id, "new:hash"), DatabaseError);
    assert.throws(() => repo.findById(id), DatabaseError);
  } finally {
    cleanup();
  }
});
