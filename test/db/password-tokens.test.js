import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createPasswordTokensRepository } from "../../db/password-tokens.repository.js";

function tempTokens({ now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-tokens-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    db,
    userId,
    tokens: createPasswordTokensRepository(db, { now }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a minted token is opaque and url-safe", () => {
  const { tokens, userId, cleanup } = tempTokens();
  try {
    const minted = Array.from({ length: 8 }, () =>
      tokens.mint(userId, "invite"),
    );

    for (const token of minted) {
      assert.equal(token.length, 43, "32 bytes, base64url");
      assert.match(token, /^[A-Za-z0-9_-]+$/, "survives being pasted anywhere");
    }
    assert.equal(
      new Set(minted).size,
      minted.length,
      "every token is distinct",
    );
    assert.equal(
      new Set(minted.map((token) => token.slice(0, 8))).size,
      minted.length,
      "and they share no derived prefix",
    );
  } finally {
    cleanup();
  }
});

test("consuming a token returns whose it is, once", () => {
  const { tokens, userId, cleanup } = tempTokens();
  try {
    const token = tokens.mint(userId, "invite");

    assert.deepEqual(tokens.consume(token), { userId, kind: "invite" });
    assert.equal(tokens.consume(token), null, "a link works once, not twice");
  } finally {
    cleanup();
  }
});

test("an expired token is refused", () => {
  let time = new Date("2026-01-01T00:00:00Z");
  const { tokens, userId, cleanup } = tempTokens({ now: () => time });
  try {
    const token = tokens.mint(userId, "reset");
    time = new Date("2026-01-09T00:00:00Z");

    assert.equal(
      tokens.consume(token),
      null,
      "a week is long enough to accept an invite",
    );
  } finally {
    cleanup();
  }
});

test("an unknown token is refused the same way an expired one is", () => {
  const { tokens, cleanup } = tempTokens();
  try {
    assert.equal(tokens.consume("nonsense"), null);
    assert.equal(tokens.consume(""), null);
  } finally {
    cleanup();
  }
});

test("revoking kills every outstanding token for one account", () => {
  const { tokens, userId, cleanup } = tempTokens();
  try {
    const first = tokens.mint(userId, "invite");
    const second = tokens.mint(userId, "reset");

    tokens.revokeFor(userId);

    assert.equal(tokens.consume(first), null);
    assert.equal(tokens.consume(second), null);
  } finally {
    cleanup();
  }
});

test("an outstanding token can be seen without being consumed", () => {
  const { tokens, userId, cleanup } = tempTokens();
  try {
    assert.equal(tokens.outstandingFor(userId), null, "nothing yet");

    tokens.mint(userId, "invite");
    assert.equal(
      tokens.outstandingFor(userId),
      "invite",
      "so a second is not minted blindly",
    );

    tokens.revokeFor(userId);
    assert.equal(tokens.outstandingFor(userId), null);
  } finally {
    cleanup();
  }
});

test("two simultaneous uses cannot both succeed", () => {
  const { tokens, userId, cleanup } = tempTokens();
  try {
    const token = tokens.mint(userId, "invite");
    const results = [tokens.consume(token), tokens.consume(token)];

    assert.equal(
      results.filter(Boolean).length,
      1,
      "stamped in the same transaction that reads it",
    );
  } finally {
    cleanup();
  }
});
