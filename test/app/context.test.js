import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createConfig } from "../../config/index.js";
import { createAppContext, prepareStorage } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { createMemoryLogger } from "../../lib/logger.js";
import { CONTENT_KEYS } from "../../domain/content/index.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-context-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
});

let db;

before(() => {
  db = openDatabase(testConfig.db.file);
});

after(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function storedPages() {
  return db.prepare("SELECT count(*) AS n FROM content_blocks").get().n;
}

test("building a context stores no content", () => {
  createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });

  assert.equal(storedPages(), 0, "wiring is not starting");
});

test("a page still reads before anything has been seeded", () => {
  const context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });

  assert.equal(typeof context.content.read("pricing").heading, "string");
  assert.equal(storedPages(), 0, "and reading did not write one");
});

test("preparing storage seeds every page", () => {
  const context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });

  prepareStorage(context);

  assert.equal(storedPages(), CONTENT_KEYS.length);
});

test("preparing storage twice changes nothing", () => {
  const context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });
  const before = db
    .prepare("SELECT key, value FROM content_blocks ORDER BY key")
    .all();

  prepareStorage(context);

  assert.deepEqual(
    db.prepare("SELECT key, value FROM content_blocks ORDER BY key").all(),
    before,
  );
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM content_revisions").get().n,
    0,
    "seeding is not a change anybody made, so it writes no revision",
  );
});

test("an edited page is not overwritten by a later boot", () => {
  const context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });
  const edited = { ...context.content.read("contact"), heading: "Talk to us" };
  context.content.write("contact", edited, { note: "a change", by: null });

  prepareStorage(context);

  assert.equal(context.content.read("contact").heading, "Talk to us");
});
