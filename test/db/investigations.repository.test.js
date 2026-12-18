import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createInvestigationsRepository } from "../../db/investigations.repository.js";

function tempWorld() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-investigations-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  return {
    db,
    repo: createInvestigationsRepository(db),
    alice: users.insertUser({
      email: "alice@example.com",
      passwordHash: "x:y",
      role: "user",
    }),
    bob: users.insertUser({
      email: "bob@example.com",
      passwordHash: "x:y",
      role: "admin",
    }),
    carol: users.insertUser({
      email: "carol@example.com",
      passwordHash: "x:y",
      role: "admin",
    }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("what the subject can read carries no note, ever", () => {
  const { repo, alice, bob, cleanup } = tempWorld();
  try {
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "SECRETNOTE",
      hours: -1,
    });

    const rows = repo.expiredFor(alice);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].category, "reported");
    assert.equal(
      rows[0].note,
      undefined,
      "the column is not selected, not merely unrendered",
    );
    assert.doesNotMatch(JSON.stringify(rows), /SECRETNOTE/);
  } finally {
    cleanup();
  }
});

test("an open grant is unexpired; an expired one grants nothing", () => {
  const { repo, alice, bob, cleanup } = tempWorld();
  try {
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "n",
      hours: 24,
    });
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "legal",
      note: "n",
      hours: -1,
    });

    assert.equal(repo.openFor(bob).length, 1, "only the live one grants");
    assert.equal(
      repo.expiredFor(alice).length,
      1,
      "and only the dead one is disclosed",
    );
    assert.equal(repo.expiredFor(alice)[0].category, "legal");
  } finally {
    cleanup();
  }
});

test("a grant belongs to the administrator who opened it", () => {
  const { repo, alice, bob, carol, cleanup } = tempWorld();
  try {
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "n",
      hours: 24,
    });

    assert.equal(repo.openFor(bob).length, 1);
    assert.equal(
      repo.openFor(carol).length,
      0,
      "one admin opening it does not open it for all",
    );
  } finally {
    cleanup();
  }
});

test("a grant names one subject and no other", () => {
  const { repo, alice, bob, carol, cleanup } = tempWorld();
  try {
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "n",
      hours: 24,
    });

    const [grant] = repo.openFor(bob);
    assert.equal(grant.subject_user_id, alice);
    assert.notEqual(grant.subject_user_id, carol);
  } finally {
    cleanup();
  }
});

test("the administrators’ listing carries the note and both addresses", () => {
  const { repo, alice, bob, cleanup } = tempWorld();
  try {
    repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "legal",
      note: "a stated reason",
      hours: 24,
    });

    const [row] = repo.listAll({ limit: 10, offset: 0 });

    assert.equal(
      row.note,
      "a stated reason",
      "the operator’s own record keeps it",
    );
    assert.equal(row.subject_email, "alice@example.com");
    assert.equal(row.opener_email, "bob@example.com");
    assert.equal(repo.countAll(), 1);
  } finally {
    cleanup();
  }
});

test("an investigation is addressed by an opaque id", () => {
  const { repo, alice, bob, cleanup } = tempWorld();
  try {
    const first = repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "n",
      hours: 1,
    });
    const second = repo.open({
      subjectId: alice,
      openedBy: bob,
      category: "reported",
      note: "n",
      hours: 1,
    });

    assert.equal(first.publicId.length, 12);
    assert.notEqual(first.publicId, second.publicId);
  } finally {
    cleanup();
  }
});
