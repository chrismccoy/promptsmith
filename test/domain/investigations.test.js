import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../../db/migrations.js";
import {
  INVESTIGATION_CATEGORIES,
  DEFAULT_HOURS,
  validateInvestigation,
} from "../../domain/investigations.js";

test("a category outside the set is refused, and the message says what is allowed", () => {
  const result = validateInvestigation(
    { category: "fishing", note: "a reason" },
    { subjectId: 2, openerId: 1 },
  );

  assert.equal(result.ok, false);
  assert.match(result.error, /reported/);
});

test("a note is required, because the record is the whole point", () => {
  for (const note of [undefined, "", "   "]) {
    const result = validateInvestigation(
      { category: "reported", note },
      { subjectId: 2, openerId: 1 },
    );
    assert.equal(result.ok, false, JSON.stringify(note));
  }
});

test("an administrator cannot investigate themselves", () => {
  const result = validateInvestigation(
    { category: "reported", note: "a reason" },
    { subjectId: 1, openerId: 1 },
  );

  assert.equal(result.ok, false);
  assert.match(result.error, /your own/i);
});

test("a good one comes back with its hours, defaulted", () => {
  const result = validateInvestigation(
    { category: "legal", note: "  a stated reason  " },
    { subjectId: 2, openerId: 1 },
  );

  assert.equal(result.ok, true);
  assert.equal(result.value.category, "legal");
  assert.equal(result.value.note, "a stated reason", "trimmed");
  assert.equal(result.value.hours, DEFAULT_HOURS);
});

test("the categories are exactly the ones the database accepts", () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-investigation-categories-"),
  );
  const db = new Database(path.join(dir, "test.sqlite"));
  try {
    runMigrations(db);
    const sql = db
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'investigations'")
      .get().sql;

    for (const category of INVESTIGATION_CATEGORIES) {
      assert.ok(
        sql.includes(`'${category}'`),
        `${category} is not in the CHECK constraint`,
      );
    }
    assert.equal(
      sql.match(/'(reported|flagged|support|legal)'/g).length,
      INVESTIGATION_CATEGORIES.length,
      "and the constraint holds no category the application does not know",
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
