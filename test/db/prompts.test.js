import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createPromptsRepository } from "../../db/prompts.repository.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-prompts-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const alice = users.insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const bob = users.insertUser({
    email: "b@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    db,
    alice,
    bob,
    prompts: createPromptsRepository(db),
    reviews: createEvaluationsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("an entry round-trips, and carries an opaque id", () => {
  const { prompts, alice, cleanup } = tempStore();
  try {
    const slug = prompts.create(alice, {
      name: "Support agent",
      body: "You are…",
    });

    assert.ok(
      slug.length >= 8,
      `an opaque id should have been minted; got ${slug}`,
    );
    const found = prompts.findById(prompts.findIdByPublicId(slug));
    assert.equal(found.name, "Support agent");
    assert.equal(found.body, "You are…");
  } finally {
    cleanup();
  }
});

test("editing moves updated_at and leaves created_at alone", async () => {
  const { prompts, alice, cleanup } = tempStore();
  try {
    const slug = prompts.create(alice, { name: "First", body: "one" });
    const id = prompts.findIdByPublicId(slug);
    const before = prompts.findById(id);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    prompts.update(id, alice, { name: "Second", body: "two" });

    const after = prompts.findById(id);
    assert.equal(after.name, "Second");
    assert.equal(
      after.created_at,
      before.created_at,
      "when it was written does not change",
    );
    assert.notEqual(
      after.updated_at,
      before.updated_at,
      "when it was last changed does",
    );
  } finally {
    cleanup();
  }
});

test("two accounts never see each other’s", () => {
  const { prompts, alice, bob, cleanup } = tempStore();
  try {
    prompts.create(alice, { name: "Hers", body: "x" });
    const his = prompts.create(bob, { name: "His", body: "y" });

    assert.deepEqual(
      prompts.listForUser(alice).map((row) => row.name),
      ["Hers"],
    );
    assert.equal(prompts.countForUser(alice), 1);
    assert.equal(prompts.ownerOf(prompts.findIdByPublicId(his)), bob);
  } finally {
    cleanup();
  }
});

test("duplicate names are allowed, because a library is not a namespace", () => {
  const { prompts, alice, cleanup } = tempStore();
  try {
    prompts.create(alice, { name: "Same", body: "one" });
    prompts.create(alice, { name: "Same", body: "two" });
    assert.equal(prompts.countForUser(alice), 2);
  } finally {
    cleanup();
  }
});

test("the listing counts reviews in one query, and an unused entry reads zero", () => {
  const { db, prompts, reviews, alice, cleanup } = tempStore();
  try {
    const used = prompts.create(alice, { name: "Used", body: "x" });
    prompts.create(alice, { name: "Unused", body: "y" });
    const usedId = prompts.findIdByPublicId(used);
    reviews.insertEvaluation(
      "x",
      makeStoredRecord(),
      alice,
      null,
      null,
      usedId,
    );

    let prepared = 0;
    const realPrepare = db.prepare.bind(db);
    db.prepare = (sql) => {
      prepared += 1;
      return realPrepare(sql);
    };
    const listed = prompts.listForUser(alice);
    db.prepare = realPrepare;

    assert.equal(listed.find((row) => row.name === "Used").review_count, 1);
    assert.equal(
      listed.find((row) => row.name === "Unused").review_count,
      0,
      "zero, not blank",
    );
    assert.equal(
      prepared,
      0,
      "the statement is prepared once, at construction",
    );
  } finally {
    cleanup();
  }
});

test("the reviews made from an entry are listed, newest first, without the trash", () => {
  const { prompts, reviews, alice, cleanup } = tempStore();
  try {
    const slug = prompts.create(alice, { name: "Used", body: "x" });
    const id = prompts.findIdByPublicId(slug);
    const first = reviews.insertEvaluation(
      "one",
      makeStoredRecord(),
      alice,
      null,
      null,
      id,
    );
    const second = reviews.insertEvaluation(
      "two",
      makeStoredRecord(),
      alice,
      null,
      null,
      id,
    );
    reviews.trashEvaluation(first);

    const listed = prompts.reviewsOf(id);
    assert.equal(
      listed.length,
      1,
      "a trashed review is not part of the library view",
    );
    assert.equal(listed[0].public_id, reviews.publicIdOf(second));
  } finally {
    cleanup();
  }
});

test("editing an entry never changes a review already made from it", () => {
  const { prompts, reviews, alice, cleanup } = tempStore();
  try {
    const slug = prompts.create(alice, {
      name: "Original",
      body: "the original text",
    });
    const id = prompts.findIdByPublicId(slug);
    const review = reviews.insertEvaluation(
      "the original text",
      makeStoredRecord(),
      alice,
      null,
      null,
      id,
    );

    prompts.update(id, alice, {
      name: "Rewritten",
      body: "something completely different",
    });

    assert.equal(
      reviews.findEvaluation(review).prompt,
      "the original text",
      "a review is a record of what was analysed, not a pointer to what it is now",
    );
  } finally {
    cleanup();
  }
});

test("deleting an entry leaves its reviews, and drops nothing else", () => {
  const { prompts, reviews, alice, cleanup } = tempStore();
  try {
    const slug = prompts.create(alice, { name: "Doomed", body: "x" });
    const id = prompts.findIdByPublicId(slug);
    const review = reviews.insertEvaluation(
      "x",
      makeStoredRecord(),
      alice,
      null,
      null,
      id,
    );

    assert.equal(prompts.deletePrompt(id, alice), true);
    assert.ok(
      reviews.findEvaluation(review),
      "the review is a record of work that happened",
    );
    assert.equal(prompts.findById(id), null);
  } finally {
    cleanup();
  }
});
