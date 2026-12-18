import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createCreditsRepository } from "../../db/credits.repository.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function tempWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-metrics-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  return {
    db,
    repo: createEvaluationsRepository(db),
    credits: createCreditsRepository(db),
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

function runAnalysis(world, userId) {
  const id = world.repo.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    userId,
  );
  world.credits.settle(world.credits.reserve(userId), id);
  return id;
}

test("the ledger totals are per user, not per database", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 10, "admin_grant");
    world.credits.grant(world.bob, 3, "signup");
    runAnalysis(world, world.alice);
    runAnalysis(world, world.alice);

    const totals = world.credits.ledgerTotals();
    assert.deepEqual(totals.get(world.alice), {
      balance: 8,
      granted: 10,
      used: 2,
      submitted: 2,
    });
    assert.deepEqual(totals.get(world.bob), {
      balance: 3,
      granted: 3,
      used: 0,
      submitted: 0,
    });
  } finally {
    world.cleanup();
  }
});

test("submitted survives a purge; stored does not", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 10, "admin_grant");
    const doomed = runAnalysis(world, world.alice);
    runAnalysis(world, world.alice);
    runAnalysis(world, world.alice);

    world.repo.trashEvaluation(doomed);
    world.repo.purgeEvaluation(doomed);

    assert.equal(
      world.credits.ledgerTotals().get(world.alice).submitted,
      3,
      "ran three",
    );
    assert.equal(
      world.repo.userTotals().get(world.alice).stored,
      2,
      "holds two",
    );
  } finally {
    world.cleanup();
  }
});

test("a refund is not counted as spending", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 5, "admin_grant");
    const entry = world.credits.reserve(world.alice);
    world.credits.refund(world.alice, entry);

    const totals = world.credits.ledgerTotals().get(world.alice);
    assert.equal(totals.balance, 5, "the credit came back");
    assert.equal(totals.used, 1, "the attempt still counts as one spend");
    assert.equal(totals.granted, 6, "and the refund appears as a grant of one");
  } finally {
    world.cleanup();
  }
});

test("trashed analyses are counted apart, and left out of the average", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 10, "admin_grant");
    const kept = runAnalysis(world, world.alice);
    const binned = runAnalysis(world, world.alice);
    world.db
      .prepare("UPDATE evaluations SET overall_score = 9 WHERE id = ?")
      .run(kept);
    world.db
      .prepare("UPDATE evaluations SET overall_score = 3 WHERE id = ?")
      .run(binned);
    world.repo.trashEvaluation(binned);

    const totals = world.repo.userTotals().get(world.alice);
    assert.equal(totals.stored, 1);
    assert.equal(totals.trashed, 1);
    assert.equal(
      totals.averageScore,
      9,
      "a disowned analysis must not hold their average down",
    );
  } finally {
    world.cleanup();
  }
});

test("an account that has done nothing is absent, so callers must default", () => {
  const world = tempWorld();
  try {
    assert.equal(world.credits.ledgerTotals().get(world.alice), undefined);
    assert.equal(world.repo.userTotals().get(world.alice), undefined);
  } finally {
    world.cleanup();
  }
});

test("the tokens an account has spent are summed, absent ones counting as none", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 5, "admin_grant");
    const id = runAnalysis(world, world.alice);
    world.db
      .prepare(
        "UPDATE evaluations SET prompt_tokens = 900, completion_tokens = 400 WHERE id = ?",
      )
      .run(id);
    runAnalysis(world, world.alice);

    assert.equal(
      world.repo.userTotals().get(world.alice).tokens,
      1300,
      "unknown counts as zero",
    );
  } finally {
    world.cleanup();
  }
});

test("both totals cost one query each, however many rows there are", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 50, "admin_grant");
    for (let i = 0; i < 20; i += 1) runAnalysis(world, world.alice);

    let prepared = 0;
    const real = world.db.prepare.bind(world.db);
    world.db.prepare = (sql) => {
      prepared += 1;
      return real(sql);
    };
    try {
      assert.equal(world.credits.ledgerTotals().get(world.alice).submitted, 20);
      assert.equal(world.repo.userTotals().get(world.alice).stored, 20);
    } finally {
      world.db.prepare = real;
    }

    assert.equal(prepared, 0, "statements are prepared once, at construction");
  } finally {
    world.cleanup();
  }
});

test("sitewide totals cover every account, not one", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 10, "admin_grant");
    world.credits.grant(world.bob, 6, "signup");
    runAnalysis(world, world.alice);
    runAnalysis(world, world.bob);
    runAnalysis(world, world.bob);

    const ledger = world.credits.ledgerSiteTotals();
    assert.equal(ledger.issued, 16, "every credit ever granted");
    assert.equal(ledger.spent, 3, "every credit ever spent on an analysis");
    assert.equal(ledger.outstanding, 13, "and what is left");
    assert.equal(ledger.submitted, 3, "analyses run across the whole site");
  } finally {
    world.cleanup();
  }
});

test("sitewide submitted survives a purge, as the per-account figure does", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 5, "admin_grant");
    const doomed = runAnalysis(world, world.alice);
    world.repo.trashEvaluation(doomed);
    world.repo.purgeEvaluation(doomed);

    assert.equal(
      world.credits.ledgerSiteTotals().submitted,
      1,
      "it was still run",
    );
    assert.equal(
      world.repo.evaluationSiteTotals().stored,
      0,
      "it is just no longer held",
    );
  } finally {
    world.cleanup();
  }
});

test("recent activity is bounded by a window, not by everything", () => {
  const world = tempWorld();
  try {
    world.credits.grant(world.alice, 5, "admin_grant");
    const old = runAnalysis(world, world.alice);
    world.db
      .prepare(
        "UPDATE evaluations SET created_at = datetime('now', '-30 days') WHERE id = ?",
      )
      .run(old);
    runAnalysis(world, world.alice);

    const totals = world.repo.evaluationSiteTotals();
    assert.equal(totals.stored, 2, "both are held");
    assert.equal(totals.recent, 1, "but only one is recent");
  } finally {
    world.cleanup();
  }
});

test("an empty database gives zeroes, not nulls", () => {
  const world = tempWorld();
  try {
    for (const [key, value] of Object.entries(
      world.credits.ledgerSiteTotals(),
    )) {
      assert.equal(typeof value, "number", `${key} is ${value}`);
    }
    assert.equal(world.repo.evaluationSiteTotals().stored, 0);
    assert.equal(
      world.repo.evaluationSiteTotals().averageScore,
      null,
      "except an average of nothing",
    );
  } finally {
    world.cleanup();
  }
});

test("role counts separate admins from everyone else", () => {
  const world = tempWorld();
  try {
    const users = createUsersRepository(world.db);
    users.insertUser({
      email: "boss@example.com",
      passwordHash: "x:y",
      role: "admin",
    });

    assert.deepEqual(users.roleCounts(), { total: 3, admins: 1 });
  } finally {
    world.cleanup();
  }
});
