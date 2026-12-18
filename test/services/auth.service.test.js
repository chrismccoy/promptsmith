import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createSessionsRepository } from "../../db/sessions.repository.js";
import { createAuthService } from "../../services/auth.service.js";
import { InvalidCredentialsError } from "../../lib/errors.js";

function tempAuth() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-auth-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  return {
    users,
    auth: createAuthService({ users, sessions, sessionDays: 30 }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a registered user can sign in and the session resolves back", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });
    const { token, user } = await auth.signIn(
      "a@example.com",
      "a good password",
    );

    assert.equal(user.email, "a@example.com");
    assert.equal(auth.loadSession(token).user.id, user.id);
  } finally {
    cleanup();
  }
});

test("the wrong password is refused", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });
    await assert.rejects(
      () => auth.signIn("a@example.com", "the wrong password"),
      InvalidCredentialsError,
    );
  } finally {
    cleanup();
  }
});

test("an unknown email is refused the same way as a wrong password", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });

    const unknown = await auth
      .signIn("nobody@example.com", "x")
      .catch((e) => e);
    const wrong = await auth.signIn("a@example.com", "x").catch((e) => e);

    assert.ok(unknown instanceof InvalidCredentialsError);
    assert.equal(
      unknown.publicMessage,
      wrong.publicMessage,
      "the two must be indistinguishable, or registered emails can be enumerated",
    );
    assert.equal(unknown.publicStatus, 401);
  } finally {
    cleanup();
  }
});

test("signing in again issues a new token", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });
    const first = await auth.signIn("a@example.com", "a good password");
    const second = await auth.signIn("a@example.com", "a good password");

    assert.notEqual(
      first.token,
      second.token,
      "a fresh token defeats session fixation",
    );
    assert.ok(auth.loadSession(second.token), "the new session works");
  } finally {
    cleanup();
  }
});

test("signing out revokes the session immediately", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });
    const { token } = await auth.signIn("a@example.com", "a good password");

    assert.equal(auth.signOut(token), true);
    assert.equal(auth.loadSession(token), null);
  } finally {
    cleanup();
  }
});

test("the stored password is never the password", async () => {
  const { auth, users, cleanup } = tempAuth();
  try {
    await auth.register({
      email: "a@example.com",
      password: "a good password",
      role: "user",
    });
    const row = users.findByEmail("a@example.com");
    assert.ok(!row.password_hash.includes("a good password"));
    assert.match(row.password_hash, /^[0-9a-f]+:[0-9a-f]+$/);
  } finally {
    cleanup();
  }
});

test("an unknown or empty token loads nothing", () => {
  const { auth, cleanup } = tempAuth();
  try {
    assert.equal(auth.loadSession("nope"), null);
    assert.equal(auth.loadSession(""), null);
    assert.equal(auth.loadSession(undefined), null);
  } finally {
    cleanup();
  }
});

test("registering returns the created user, with its role", async () => {
  const { auth, cleanup } = tempAuth();
  try {
    const user = await auth.register({
      email: "Admin@Example.com",
      password: "a good password",
      role: "admin",
    });
    assert.equal(user.role, "admin");
    assert.equal(user.email, "admin@example.com", "normalised on the way in");
  } finally {
    cleanup();
  }
});
