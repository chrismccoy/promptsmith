import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import {
  seedDemo,
  makeRandom,
  daysAgo,
  backdate,
  makeRecord,
} from "../../scripts/seed-demo.js";

const NOW = new Date("2026-09-09T12:00:00Z");

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-seed-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function seeded() {
  const { db, cleanup } = tempDb();
  const summary = await seedDemo({ db, now: NOW });
  return { db, summary, cleanup };
}

function one(db, sql, ...params) {
  return Object.values(db.prepare(sql).get(...params))[0];
}

test("seeds every grade the interface can show", async () => {
  const { db, cleanup } = await seeded();
  try {
    const grades = db
      .prepare("SELECT DISTINCT grade FROM evaluations ORDER BY grade")
      .all();
    assert.deepEqual(
      grades.map((row) => row.grade),
      ["A", "B", "C", "D", "F"],
    );
  } finally {
    cleanup();
  }
});

test("seeds every level the scale defines", async () => {
  const { db, cleanup } = await seeded();
  try {
    const tiers = db
      .prepare("SELECT DISTINCT tier FROM evaluations")
      .all()
      .map((row) => row.tier);
    for (const tier of ["Novice", "Intermediate", "Advanced", "Expert"]) {
      assert.ok(tiers.includes(tier), `no seeded review is ${tier}`);
    }
  } finally {
    cleanup();
  }
});

test("seeds a revision chain, a trashed review and a live share link", async () => {
  const { db, cleanup } = await seeded();
  try {
    assert.ok(
      one(db, "SELECT COUNT(*) FROM evaluations WHERE parent_id IS NOT NULL") >=
        3,
    );
    assert.ok(
      one(
        db,
        "SELECT COUNT(*) FROM evaluations WHERE deleted_at IS NOT NULL",
      ) >= 1,
    );
    assert.ok(
      one(
        db,
        "SELECT COUNT(*) FROM evaluations WHERE share_token IS NOT NULL",
      ) >= 1,
    );
  } finally {
    cleanup();
  }
});

test("every review carries its eight dimensions", async () => {
  const { db, cleanup } = await seeded();
  try {
    const orphans = one(
      db,
      `SELECT COUNT(*) FROM evaluations e
        WHERE (SELECT COUNT(*) FROM evaluation_dimensions WHERE evaluation_id = e.id) <> 8`,
    );
    assert.equal(orphans, 0);
  } finally {
    cleanup();
  }
});

test("seeds a submission in each state the console can leave one in", async () => {
  const { db, cleanup } = await seeded();
  try {
    const states = db
      .prepare("SELECT DISTINCT state FROM submissions")
      .all()
      .map((row) => row.state);
    for (const state of ["done", "failed", "pending"]) {
      assert.ok(states.includes(state), `no seeded submission is ${state}`);
    }
  } finally {
    cleanup();
  }
});

test("seeds a refund waiting for a decision and one already decided", async () => {
  const { db, cleanup } = await seeded();
  try {
    assert.equal(
      one(db, "SELECT COUNT(*) FROM refund_requests WHERE status = 'pending'"),
      1,
    );
    const approved = db
      .prepare("SELECT * FROM refund_requests WHERE status = 'approved'")
      .get();
    assert.ok(approved, "no approved refund was seeded");
    assert.ok(
      approved.decided_by,
      "an approved refund carries the name of whoever decided it",
    );
    assert.ok(
      one(db, "SELECT COUNT(*) FROM payments WHERE refunded_cents > 0") >= 1,
    );
  } finally {
    cleanup();
  }
});

test("no balance is left below zero by the seed", async () => {
  const { db, cleanup } = await seeded();
  try {
    const lowest = one(
      db,
      `SELECT MIN(balance) FROM (
         SELECT SUM(delta) AS balance FROM credit_ledger GROUP BY user_id
       )`,
    );
    assert.ok(lowest >= 0, `an account was left at ${lowest}`);
  } finally {
    cleanup();
  }
});

test("a spend is settled, refunded, or still held by a submission in flight", async () => {
  const { db, cleanup } = await seeded();
  try {
    const stranded = one(
      db,
      `SELECT COUNT(*) FROM credit_ledger l
        WHERE l.reason = 'analysis'
          AND l.evaluation_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM submissions WHERE ledger_id = l.id)`,
    );
    assert.equal(stranded, 0);
  } finally {
    cleanup();
  }
});

test("seeds an account whose reviews are all in the trash", async () => {
  const { db, cleanup } = await seeded();
  try {
    const hidden = one(
      db,
      `SELECT COUNT(*) FROM users u
        WHERE (SELECT COUNT(*) FROM evaluations WHERE user_id = u.id) > 0
          AND (SELECT COUNT(*) FROM evaluations WHERE user_id = u.id AND deleted_at IS NULL) = 0`,
    );
    assert.ok(
      hidden >= 1,
      "the average-over-nothing rail has no account to show it",
    );
  } finally {
    cleanup();
  }
});

test("seeds an investigation that has already closed", async () => {
  const { db, cleanup } = await seeded();
  try {
    const row = db.prepare("SELECT * FROM investigations").get();
    assert.ok(row, "no investigation was seeded");
    assert.ok(row.expires_at < row.opened_at, "the seeded grant is still open");
  } finally {
    cleanup();
  }
});

test("backdates rows rather than leaving the whole site created at once", async () => {
  const { db, cleanup } = await seeded();
  try {
    const oldest = one(db, "SELECT MIN(created_at) FROM evaluations");
    const newest = one(db, "SELECT MAX(created_at) FROM evaluations");
    assert.ok(oldest < newest, "every review carries the same timestamp");
    assert.ok(
      oldest < daysAgo(NOW, 60),
      "nothing in the seed is more than two months old",
    );
  } finally {
    cleanup();
  }
});

test("refuses a database that already holds accounts", async () => {
  const { db, cleanup } = await seeded();
  try {
    await assert.rejects(
      () => seedDemo({ db, now: NOW }),
      /already holds 6 account/,
    );
  } finally {
    cleanup();
  }
});

test("the same seed produces the same site twice", async () => {
  const first = await seeded();
  const second = await seeded();
  try {
    const scores = (db) =>
      db
        .prepare("SELECT score FROM evaluation_dimensions ORDER BY id")
        .all()
        .map((r) => r.score);
    assert.deepEqual(scores(first.db), scores(second.db));
  } finally {
    first.cleanup();
    second.cleanup();
  }
});

test("backdate refuses a table it was not told about", () => {
  const { db, cleanup } = tempDb();
  try {
    assert.throws(
      () => backdate(db, "sessions", 1, daysAgo(NOW, 1)),
      /does not backdate sessions/,
    );
  } finally {
    cleanup();
  }
});

test("a record scores the grade its overall score earns", () => {
  const random = makeRandom(1);
  const record = makeRecord({ score: 9.4, name: "Support triage", random });
  assert.equal(record.overall.grade, "A");
  assert.equal(record.overall.tier, "Expert");
  assert.equal(record.dimensions.length, 8);
});

test("a prompt too thin to judge leaves a dimension not applicable", () => {
  const random = makeRandom(2);
  const record = makeRecord({ score: 3.4, name: "Code explainer", random });
  assert.ok(record.dimensions.some((dimension) => dimension.level === "N/A"));
});
