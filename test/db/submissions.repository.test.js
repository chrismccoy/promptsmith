import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createSubmissionsRepository } from "../../db/submissions.repository.js";

function tempWorld() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-submissions-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  return {
    db,
    repo: createSubmissionsRepository(db),
    alice: users.insertUser({
      email: "a@example.com",
      passwordHash: "x:y",
      role: "user",
    }),
    bob: users.insertUser({
      email: "b@example.com",
      passwordHash: "x:y",
      role: "user",
    }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a new submission is pending, and addressed by an opaque id", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const first = repo.create({ userId: alice, prompt: "p", ledgerId: null });
    const second = repo.create({ userId: alice, prompt: "p", ledgerId: null });

    assert.equal(first.publicId.length, 12);
    assert.notEqual(first.publicId, second.publicId);
    assert.notEqual(
      first.publicId,
      String(first.id),
      "the row id is not the address",
    );
    assert.equal(repo.findByPublicId(first.publicId).state, "pending");
  } finally {
    cleanup();
  }
});

test("claiming is atomic: two runners never take the same row", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    for (let n = 0; n < 5; n += 1)
      repo.create({ userId: alice, prompt: `p${n}`, ledgerId: null });

    const first = repo.claimNext(3);
    const second = repo.claimNext(3);

    assert.equal(first.length, 3);
    assert.equal(
      second.length,
      2,
      "the remaining two, not the same three again",
    );
    assert.equal(
      new Set([...first, ...second].map((row) => row.id)).size,
      5,
      "none twice",
    );
    assert.ok(first.every((row) => row.state === "running"));
  } finally {
    cleanup();
  }
});

test("interrupted rows are returned once, and are not running afterwards", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    repo.create({ userId: alice, prompt: "p", ledgerId: null });
    repo.claimNext(1);

    const first = repo.interrupted();
    const second = repo.interrupted();

    assert.equal(first.length, 1, "the row that was running");
    assert.equal(second.length, 0, "and booting twice does not refund twice");
    assert.equal(first[0].state, "failed");
    assert.equal(first[0].failure, "interrupted");
  } finally {
    cleanup();
  }
});

test("a pending row is left alone by recovery: nothing was attempted", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const { publicId } = repo.create({
      userId: alice,
      prompt: "p",
      ledgerId: null,
    });

    assert.equal(repo.interrupted().length, 0);
    assert.equal(repo.findByPublicId(publicId).state, "pending");
  } finally {
    cleanup();
  }
});

test("finishing records what it produced, and failing records why", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const done = repo.create({ userId: alice, prompt: "p", ledgerId: null });
    const failed = repo.create({ userId: alice, prompt: "p", ledgerId: null });
    repo.claimNext(2);

    repo.markDone(done.id, null);
    repo.markFailed(failed.id, "the provider is down");

    assert.equal(repo.findByPublicId(done.publicId).state, "done");
    assert.ok(repo.findByPublicId(done.publicId).finished_at);
    assert.equal(
      repo.findByPublicId(failed.publicId).failure,
      "the provider is down",
    );
  } finally {
    cleanup();
  }
});

test("a listing is one account’s own, newest first", () => {
  const { repo, alice, bob, cleanup } = tempWorld();
  try {
    repo.create({ userId: alice, prompt: "mine one", ledgerId: null });
    repo.create({ userId: alice, prompt: "mine two", ledgerId: null });
    repo.create({ userId: bob, prompt: "theirs", ledgerId: null });

    const mine = repo.listForUser(alice, { limit: 10, offset: 0 });

    assert.equal(mine.length, 2);
    assert.equal(mine[0].prompt, "mine two", "newest first");
    assert.equal(repo.countForUser(alice), 2);
    assert.ok(!mine.some((row) => row.prompt === "theirs"));
  } finally {
    cleanup();
  }
});

test("the owner is answered from storage, and an unknown id is null", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const { id } = repo.create({ userId: alice, prompt: "p", ledgerId: null });

    assert.equal(repo.ownerOf(id), alice);
    assert.equal(repo.ownerOf(999999), null);
    assert.equal(repo.findByPublicId("nosuchid00000"), null);
  } finally {
    cleanup();
  }
});
