import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createSessionsRepository } from "../../db/sessions.repository.js";
import { createAuthService } from "../../services/auth.service.js";
import { createFirstAdmin } from "../../scripts/create-admin.js";

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-admin-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("creates an admin with the supplied password", async () => {
  const { db, cleanup } = tempDb();
  try {
    const { user, generated } = await createFirstAdmin({
      db,
      email: "admin@example.com",
      password: "a chosen password",
    });
    assert.equal(user.role, "admin");
    assert.equal(user.email, "admin@example.com");
    assert.equal(generated, false);
  } finally {
    cleanup();
  }
});

test("generates a password when none is given, and reports it", async () => {
  const { db, cleanup } = tempDb();
  try {
    const { password, generated } = await createFirstAdmin({
      db,
      email: "admin@example.com",
    });
    assert.equal(generated, true);
    assert.ok(
      password.length >= 16,
      "a generated password must be worth having",
    );
  } finally {
    cleanup();
  }
});

test("the created admin can actually sign in", async () => {
  const { db, cleanup } = tempDb();
  try {
    const { password } = await createFirstAdmin({
      db,
      email: "admin@example.com",
    });
    const auth = createAuthService({
      users: createUsersRepository(db),
      sessions: createSessionsRepository(db),
      sessionDays: 30,
    });

    const { user } = await auth.signIn("admin@example.com", password);
    assert.equal(
      user.role,
      "admin",
      "the bootstrap is only useful if it lets you in",
    );
  } finally {
    cleanup();
  }
});

test("refuses to overwrite an existing email", async () => {
  const { db, cleanup } = tempDb();
  try {
    await createFirstAdmin({
      db,
      email: "admin@example.com",
      password: "first",
    });
    await assert.rejects(
      () =>
        createFirstAdmin({
          db,
          email: "Admin@Example.com",
          password: "second",
        }),
      /already exists/i,
      "case must not slip a second account past the check",
    );
  } finally {
    cleanup();
  }
});

test("refuses an email that is obviously not one", async () => {
  const { db, cleanup } = tempDb();
  try {
    for (const bad of [
      "",
      "not-an-email",
      "no@domain",
      "@example.com",
      undefined,
    ]) {
      await assert.rejects(
        () => createFirstAdmin({ db, email: bad }),
        /email/i,
        `"${bad}"`,
      );
    }
  } finally {
    cleanup();
  }
});
