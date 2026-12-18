import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { DatabaseError } from "../../lib/errors.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createSessionsRepository } from "../../db/sessions.repository.js";
import { newSessionToken } from "../../lib/tokens.js";

function clock(start = Date.UTC(2026, 0, 1)) {
  let time = start;
  return { now: () => new Date(time), advance: (ms) => (time += ms) };
}

function tempSessions() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-sessions-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const userId = users.insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const time = clock();
  return {
    db,
    userId,
    time,
    sessions: createSessionsRepository(db, { now: time.now }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("session tokens are long, url-safe and unique", () => {
  const tokens = new Set();
  for (let i = 0; i < 100; i += 1) {
    const token = newSessionToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/, "32 bytes, base64url, unpadded");
    tokens.add(token);
  }
  assert.equal(tokens.size, 100, "tokens must not repeat");
});

test("a session round-trips and carries its user", () => {
  const { sessions, userId, cleanup } = tempSessions();
  try {
    const token = sessions.createSession(
      userId,
      new Date(Date.UTC(2026, 1, 1)),
    );
    assert.equal(sessions.findSession(token).user_id, userId);
  } finally {
    cleanup();
  }
});

test("an expired session is not returned", () => {
  const { sessions, userId, time, cleanup } = tempSessions();
  try {
    const token = sessions.createSession(
      userId,
      new Date(time.now().getTime() + 1000),
    );
    assert.ok(sessions.findSession(token), "valid before expiry");

    time.advance(1001);
    assert.equal(
      sessions.findSession(token),
      null,
      "expiry is enforced on read, not only by sweep",
    );
  } finally {
    cleanup();
  }
});

test("an unknown or empty token is null, not an error", () => {
  const { sessions, cleanup } = tempSessions();
  try {
    assert.equal(sessions.findSession("not-a-real-token"), null);
    assert.equal(sessions.findSession(""), null);
    assert.equal(sessions.findSession(undefined), null);
  } finally {
    cleanup();
  }
});

test("deleting a session revokes it immediately", () => {
  const { sessions, userId, cleanup } = tempSessions();
  try {
    const token = sessions.createSession(
      userId,
      new Date(Date.UTC(2026, 1, 1)),
    );
    assert.equal(sessions.deleteSession(token), true);
    assert.equal(sessions.findSession(token), null);
    assert.equal(sessions.deleteSession(token), false);
  } finally {
    cleanup();
  }
});

test("every session for a user can be revoked at once", () => {
  const { sessions, userId, cleanup } = tempSessions();
  try {
    const a = sessions.createSession(userId, new Date(Date.UTC(2026, 1, 1)));
    const b = sessions.createSession(userId, new Date(Date.UTC(2026, 1, 1)));
    assert.equal(sessions.deleteUserSessions(userId), 2);
    assert.equal(sessions.findSession(a), null);
    assert.equal(sessions.findSession(b), null);
  } finally {
    cleanup();
  }
});

test("sweeping removes expired rows and leaves live ones", () => {
  const { sessions, userId, time, cleanup } = tempSessions();
  try {
    sessions.createSession(userId, new Date(time.now().getTime() + 1000));
    const live = sessions.createSession(
      userId,
      new Date(time.now().getTime() + 60_000),
    );

    time.advance(1001);
    assert.equal(sessions.sweepExpired(), 1);
    assert.ok(sessions.findSession(live), "a live session survives the sweep");
  } finally {
    cleanup();
  }
});

test("deleting a user takes their sessions with them", () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-sessions-cascade-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  try {
    const users = createUsersRepository(db);
    const sessions = createSessionsRepository(db);
    const userId = users.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "user",
    });
    const token = sessions.createSession(userId, new Date(Date.now() + 60_000));

    users.deleteUser(userId);
    assert.equal(
      sessions.findSession(token),
      null,
      "a deleted user cannot still be signed in",
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed session write is reported as a database error", () => {
  const { db, sessions, cleanup } = tempSessions();
  try {
    db.exec("DROP TABLE sessions");

    assert.throws(() => sessions.deleteUserSessions(1), DatabaseError);
    assert.throws(() => sessions.sweepExpired(), DatabaseError);
  } finally {
    cleanup();
  }
});
