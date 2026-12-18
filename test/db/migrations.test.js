import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  runMigrations,
  SCHEMA_VERSION,
  BASELINE_VERSION,
  MIGRATIONS,
} from "../../db/migrations.js";
import { openDatabase } from "../../db/database.js";

const NARRATIVE_COLUMNS = [
  "strengths",
  "risks",
  "top_improvement",
  "structural_risks",
];

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-migrations-"));
  const db = new Database(path.join(dir, "test.sqlite"));
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const LEGACY_SCHEMA = `
  CREATE TABLE evaluations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, prompt TEXT NOT NULL, overall_score REAL NOT NULL,
    grade TEXT NOT NULL, tier TEXT NOT NULL, summary TEXT NOT NULL,
    strengths TEXT NOT NULL DEFAULT '[]', risks TEXT NOT NULL DEFAULT '[]',
    top_improvement TEXT NOT NULL DEFAULT '{}', structural_risks TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE evaluation_dimensions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, evaluation_id INTEGER NOT NULL,
    dimension_key TEXT NOT NULL, dimension_name TEXT NOT NULL, score REAL NOT NULL,
    level TEXT NOT NULL, evidence TEXT NOT NULL, explanation TEXT NOT NULL,
    improvement TEXT NOT NULL,
    FOREIGN KEY (evaluation_id) REFERENCES evaluations(id) ON DELETE CASCADE);
`;

function databaseAtVersion(version) {
  const { db, cleanup } = tempDb();
  db.exec(LEGACY_SCHEMA);
  db.pragma("user_version = 2");
  for (const migration of MIGRATIONS) {
    if (migration.version <= 2) continue;
    if (migration.version > version) break;
    migration.up(db);
    db.pragma(`user_version = ${migration.version}`);
  }
  return { db, cleanup };
}

const columnsOf = (db, table) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((r) => r.name);
const versionOf = (db) => Number(db.pragma("user_version", { simple: true }));

test("a fresh database is created at the current schema version", () => {
  const { db, cleanup } = tempDb();
  try {
    assert.equal(runMigrations(db), SCHEMA_VERSION);
    assert.equal(versionOf(db), SCHEMA_VERSION);

    const columns = columnsOf(db, "evaluations");
    for (const column of NARRATIVE_COLUMNS) {
      assert.ok(
        columns.includes(column),
        `fresh install must declare ${column} outright`,
      );
    }
    assert.ok(columnsOf(db, "evaluation_dimensions").includes("dimension_key"));
  } finally {
    cleanup();
  }
});

test("running migrations twice is a no-op", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const before = columnsOf(db, "evaluations");
    assert.equal(runMigrations(db), SCHEMA_VERSION);
    assert.deepEqual(
      columnsOf(db, "evaluations"),
      before,
      "no duplicated columns on a second run",
    );
  } finally {
    cleanup();
  }
});

test("the indexes the read path will need are created", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((row) => row.name);
    assert.ok(indexes.includes("idx_dimensions_evaluation"));
    assert.ok(indexes.includes("idx_evaluations_created_at"));
  } finally {
    cleanup();
  }
});

const notNullColumns = (db, table) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .filter((c) => c.notnull)
    .map((c) => c.name);

test("the columns the API contract requires are NOT NULL", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const evaluations = notNullColumns(db, "evaluations");
    for (const column of [
      "prompt",
      "summary",
      "strengths",
      "risks",
      "top_improvement",
      "structural_risks",
    ]) {
      assert.ok(
        evaluations.includes(column),
        `evaluations.${column} should be NOT NULL`,
      );
    }
    const dimensions = notNullColumns(db, "evaluation_dimensions");
    for (const column of ["evidence", "explanation", "improvement"]) {
      assert.ok(
        dimensions.includes(column),
        `evaluation_dimensions.${column} should be NOT NULL`,
      );
    }
  } finally {
    cleanup();
  }
});

test("an evaluation cannot be stored without an owner", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO evaluations (prompt, overall_score, grade, tier, summary) VALUES (?, ?, ?, ?, ?)",
          )
          .run("orphan", 5, "F", "Basic", "no owner"),
      /NOT NULL/,
      "an unowned row is not a state the application can reach",
    );
  } finally {
    cleanup();
  }
});

test("a fresh database has the refunds table at the current version", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name);

    assert.ok(names.includes("refund_requests"));
    assert.equal(versionOf(db), SCHEMA_VERSION);
  } finally {
    cleanup();
  }
});

test("a fresh database has the billing tables", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name);

    assert.ok(names.includes("subscriptions"));
    assert.ok(names.includes("payments"));
    assert.ok(names.includes("webhook_events"));
  } finally {
    cleanup();
  }
});

test("an account can carry a stripe customer id", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    assert.ok(columnsOf(db, "users").includes("stripe_customer_id"));
  } finally {
    cleanup();
  }
});

test("a subscription cannot outlive the account that bought it", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.pragma("foreign_keys = ON");
    const userId = Number(
      db
        .prepare(
          "INSERT INTO users (email, password_hash, role) VALUES (?,?,?)",
        )
        .run("payer@example.com", "x:y", "user").lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO subscriptions
         (user_id, plan_id, cents, cadence, credits, stripe_subscription_id, status)
       VALUES (?,?,?,?,?,?,?)`,
    ).run(userId, "pro", 1900, "month", 200, "sub_1", "active");

    db.prepare("DELETE FROM users WHERE id = ?").run(userId);

    assert.equal(
      db.prepare("SELECT count(*) AS n FROM subscriptions").get().n,
      0,
    );
  } finally {
    cleanup();
  }
});

test("no migration builds a table from the live schema constants", () => {
  const live = [
    "CREATE_EVALUATIONS",
    "CREATE_DIMENSIONS",
    "CREATE_ACCOUNTS",
    "CREATE_SCHEMA",
    "CREATE_PASSWORD_TOKENS",
    "CREATE_RATE_LIMITS",
    "CREATE_BILLING",
  ];

  for (const migration of MIGRATIONS) {
    const source = migration.up.toString();
    for (const name of live) {
      assert.ok(
        !new RegExp(`\\b${name}\\b(?!_V\\d)`).test(source),
        `migration v${migration.version} builds from the live ${name}; it needs a frozen snapshot`,
      );
    }
  }
});

test("no migration spells a table out inline", () => {
  for (const migration of MIGRATIONS) {
    assert.ok(
      !/CREATE\s+TABLE/i.test(migration.up.toString()),
      `migration v${migration.version} spells a table out inline; it needs a named _V${migration.version} snapshot`,
    );
  }
});

test("a database this build cannot reach is refused by name, not booted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-stale-"));
  const file = path.join(dir, "stale.sqlite");
  try {
    const seed = new Database(file);
    seed.exec(LEGACY_SCHEMA);
    const stale = BASELINE_VERSION - 1;
    seed.pragma(`user_version = ${stale}`);
    seed.close();

    assert.throws(
      () => openDatabase(file),
      (error) =>
        error.message.includes(file) &&
        new RegExp(`schema version ${stale}`).test(error.message),
      "the refusal must name the file, because deleting the right one is the fix",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the ladder starts after the baseline and ends at the current version", () => {
  assert.ok(MIGRATIONS.every((step) => step.version > BASELINE_VERSION));
  const versions = MIGRATIONS.map((step) => step.version);
  assert.deepEqual(
    versions,
    [...versions].sort((a, b) => a - b),
    "steps run in order",
  );
  assert.equal(versions.at(-1) ?? BASELINE_VERSION, SCHEMA_VERSION);
});

test("a version 10 database is upgraded with the ledger refund link", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-v10-"));
  const file = path.join(dir, "v10.sqlite");
  try {
    const seed = new Database(file);
    runMigrations(seed);
    seed.exec(
      "DROP INDEX idx_ledger_refund_of; ALTER TABLE credit_ledger DROP COLUMN refund_of;",
    );
    seed.pragma("user_version = 10");
    seed.close();

    const db = openDatabase(file);
    try {
      assert.equal(versionOf(db), SCHEMA_VERSION);
      assert.ok(columnsOf(db, "credit_ledger").includes("refund_of"));
      const index = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_ledger_refund_of'",
        )
        .get();
      assert.ok(index, "the unique index is created too");
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a fresh database carries the revision link and its index", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    assert.ok(columnsOf(db, "evaluations").includes("parent_id"));
    assert.ok(
      !notNullColumns(db, "evaluations").includes("parent_id"),
      "null is the ordinary state: most reviews revise nothing",
    );

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all();
    assert.ok(indexes.some((row) => row.name === "idx_evaluations_parent"));
  } finally {
    cleanup();
  }
});

test("a fresh database gives every review an opaque public id", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    assert.ok(columnsOf(db, "evaluations").includes("public_id"));
    assert.ok(
      notNullColumns(db, "evaluations").includes("public_id"),
      "every review has one; there is no state where a permalink cannot be built",
    );

    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x:y', 'user')",
    ).run();
    const insert = db.prepare(
      `INSERT INTO evaluations (public_id, user_id, prompt, overall_score, grade, tier, summary)
       VALUES (?, 1, 'p', 8, 'B', 'Advanced', 's')`,
    );
    insert.run("a-fixed-slug");
    assert.throws(
      () => insert.run("a-fixed-slug"),
      /UNIQUE/,
      "and no two reviews can share one",
    );
  } finally {
    cleanup();
  }
});

test("a fresh database can hold a prompt library", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const columns = columnsOf(db, "prompts");
    for (const column of [
      "public_id",
      "user_id",
      "name",
      "body",
      "created_at",
      "updated_at",
    ]) {
      assert.ok(columns.includes(column), `prompts.${column}`);
    }
    assert.ok(columnsOf(db, "evaluations").includes("prompt_id"));
    assert.ok(
      !notNullColumns(db, "evaluations").includes("prompt_id"),
      "most reviews come from nothing saved",
    );
  } finally {
    cleanup();
  }
});

test("deleting a saved prompt leaves the reviews made from it", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x:y', 'user')",
    ).run();
    db.prepare(
      "INSERT INTO prompts (public_id, user_id, name, body) VALUES ('slug-one-aa', 1, 'A prompt', 'body')",
    ).run();
    db.prepare(
      `INSERT INTO evaluations (public_id, user_id, prompt, overall_score, grade, tier, summary, prompt_id)
       VALUES ('review-aaaa', 1, 'body', 8, 'B', 'Advanced', 's', 1)`,
    ).run();

    db.prepare("DELETE FROM prompts WHERE id = 1").run();

    const review = db.prepare("SELECT * FROM evaluations WHERE id = 1").get();
    assert.ok(review, "a review is a record of work that happened");
    assert.equal(review.prompt_id, null, "and loses only its reference");
  } finally {
    cleanup();
  }
});

test("deleting an account takes its saved prompts with it", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x:y', 'user')",
    ).run();
    db.prepare(
      "INSERT INTO prompts (public_id, user_id, name, body) VALUES ('slug-one-aa', 1, 'A prompt', 'body')",
    ).run();

    db.prepare("DELETE FROM users WHERE id = 1").run();
    assert.equal(db.prepare("SELECT count(*) n FROM prompts").get().n, 0);
  } finally {
    cleanup();
  }
});

test("a fresh database can hold gift codes and their redemptions", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);

    const codes = columnsOf(db, "gift_codes");
    for (const column of [
      "code",
      "grant_kind",
      "grant_amount",
      "max_redemptions",
      "expires_at",
      "disabled_at",
      "created_by",
    ]) {
      assert.ok(codes.includes(column), `gift_codes.${column}`);
    }
    assert.ok(columnsOf(db, "gift_redemptions").includes("ledger_id"));
  } finally {
    cleanup();
  }
});

test("one account cannot redeem one code twice, and the database is what says so", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x:y', 'user')",
    ).run();
    db.prepare(
      `INSERT INTO gift_codes (code, grant_kind, grant_amount) VALUES ('LAUNCH50', 'credits', 50)`,
    ).run();

    const redeem = db.prepare(
      "INSERT INTO gift_redemptions (gift_code_id, user_id) VALUES (1, 1)",
    );
    redeem.run();
    assert.throws(() => redeem.run(), /UNIQUE/);
  } finally {
    cleanup();
  }
});

test("deleting an account takes its redemptions but leaves the code", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x:y', 'user')",
    ).run();
    db.prepare(
      `INSERT INTO gift_codes (code, grant_kind, grant_amount) VALUES ('LAUNCH50', 'credits', 50)`,
    ).run();
    db.prepare(
      "INSERT INTO gift_redemptions (gift_code_id, user_id) VALUES (1, 1)",
    ).run();

    db.prepare("DELETE FROM users WHERE id = 1").run();

    assert.equal(
      db.prepare("SELECT count(*) n FROM gift_redemptions").get().n,
      0,
    );
    assert.equal(
      db.prepare("SELECT count(*) n FROM gift_codes").get().n,
      1,
      "the code survives",
    );
  } finally {
    cleanup();
  }
});

test("a fresh database holds submissions, keyed by an opaque id", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const columns = columnsOf(db, "submissions");

    for (const column of [
      "public_id",
      "user_id",
      "prompt",
      "prompt_id",
      "parent_id",
      "state",
      "ledger_id",
      "evaluation_id",
      "failure",
      "created_at",
      "started_at",
      "finished_at",
    ]) {
      assert.ok(columns.includes(column), `submissions.${column} is missing`);
    }
  } finally {
    cleanup();
  }
});

test("a submission state is a closed set in SQL, not only in the application", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.co','x:y','user')",
    ).run();

    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO submissions (public_id, user_id, prompt, state) VALUES (?,?,?,?)",
          )
          .run("abc", 1, "p", "nonsense"),
      /CHECK/,
      "a typo in a state name must not become a row nothing will ever run",
    );
  } finally {
    cleanup();
  }
});

test("a fresh database holds investigations", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    const columns = columnsOf(db, "investigations");

    for (const column of [
      "public_id",
      "subject_user_id",
      "opened_by",
      "category",
      "note",
      "opened_at",
      "expires_at",
    ]) {
      assert.ok(
        columns.includes(column),
        `investigations.${column} is missing`,
      );
    }
  } finally {
    cleanup();
  }
});

test("an investigation outlives the administrator who opened it", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('subject@b.co','x:y','user')",
    ).run();
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('admin@b.co','x:y','admin')",
    ).run();
    db.prepare(
      `INSERT INTO investigations (public_id, subject_user_id, opened_by, category, note, expires_at)
       VALUES ('abc', 1, 2, 'reported', 'a note', datetime('now', '+1 day'))`,
    ).run();

    db.prepare("DELETE FROM users WHERE id = 2").run();

    const row = db.prepare("SELECT * FROM investigations").get();
    assert.ok(row, "the record survives");
    assert.equal(row.opened_by, null, "with a null opener");
  } finally {
    cleanup();
  }
});

test("an investigation category outside the set is refused by SQL, not only by the app", () => {
  const { db, cleanup } = tempDb();
  try {
    runMigrations(db);
    db.prepare(
      "INSERT INTO users (email, password_hash, role) VALUES ('a@b.co','x:y','user')",
    ).run();

    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO investigations (public_id, subject_user_id, category, note, expires_at)
             VALUES ('abc', 1, 'fishing', 'a note', datetime('now'))`,
          )
          .run(),
      /CHECK/,
    );
  } finally {
    cleanup();
  }
});
