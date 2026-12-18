import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createHeldPromptsRepository } from "../../db/held-prompts.repository.js";

function tempWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-held-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    db,
    repo: createHeldPromptsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a held prompt comes back once, and only once", () => {
  const { repo, cleanup } = tempWorld();
  try {
    const token = repo.hold("a prompt somebody pasted before registering");

    assert.equal(
      repo.claim(token),
      "a prompt somebody pasted before registering",
    );
    assert.equal(repo.claim(token), null, "the second claim gets nothing");
  } finally {
    cleanup();
  }
});

test("peeking shows it without spending it", () => {
  const { repo, cleanup } = tempWorld();
  try {
    const token = repo.hold("shown on the start page");

    assert.equal(repo.peek(token), "shown on the start page");
    assert.equal(repo.peek(token), "shown on the start page", "still there");
    assert.equal(
      repo.claim(token),
      "shown on the start page",
      "and still claimable",
    );
  } finally {
    cleanup();
  }
});

test("an unknown token, a spent one and an expired one answer the same", () => {
  const { db, repo, cleanup } = tempWorld();
  try {
    const spent = repo.hold("spent");
    repo.claim(spent);

    const stale = repo.hold("stale");
    db.prepare(
      "UPDATE held_prompts SET expires_at = datetime('now', '-1 minute') WHERE token = ?",
    ).run(stale);

    for (const token of ["never-existed", spent, stale, "", null, undefined]) {
      assert.equal(repo.claim(token), null, String(token));
      assert.equal(repo.peek(token), null, String(token));
    }
  } finally {
    cleanup();
  }
});

test("the token is long, because it is a bearer credential for somebody’s writing", () => {
  const { repo, cleanup } = tempWorld();
  try {
    const token = repo.hold("private words");
    assert.ok(token.length >= 32, `${token.length} characters is not enough`);
  } finally {
    cleanup();
  }
});

test("sweeping removes what nobody came back for, and nothing else", () => {
  const { db, repo, cleanup } = tempWorld();
  try {
    const live = repo.hold("still wanted");
    const dead = repo.hold("abandoned");
    db.prepare(
      "UPDATE held_prompts SET expires_at = datetime('now', '-1 hour') WHERE token = ?",
    ).run(dead);

    assert.equal(repo.sweep(), 1);
    assert.equal(repo.peek(live), "still wanted", "the live one survives");
  } finally {
    cleanup();
  }
});

test("holding does not need an account, which is the whole point", () => {
  const { db, repo, cleanup } = tempWorld();
  try {
    repo.hold("nobody is signed in");
    assert.equal(db.prepare("SELECT count(*) n FROM users").get().n, 0);
  } finally {
    cleanup();
  }
});
