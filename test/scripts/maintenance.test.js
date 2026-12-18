import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createSettingsRepository } from "../../db/settings.repository.js";
import { createSettingsService } from "../../domain/settings.js";
import { createConfig } from "../../config/index.js";
import { runMaintenance } from "../../scripts/maintenance.js";

function tempWorld() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-maintenance-script-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const settings = createSettingsService({
    repository: createSettingsRepository(db),
    config: createConfig({}),
  });
  return {
    db,
    read: () => settings.get("maintenance_mode") === true,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("it turns maintenance on and off with no browser involved", () => {
  const { db, read, cleanup } = tempWorld();
  try {
    runMaintenance("on", { db });
    assert.equal(read(), true);

    runMaintenance("off", { db });
    assert.equal(read(), false);
  } finally {
    cleanup();
  }
});

test("status reports without changing anything", () => {
  const { db, read, cleanup } = tempWorld();
  try {
    runMaintenance("on", { db });

    const reported = runMaintenance("status", { db });
    assert.equal(reported.state, true);
    assert.match(reported.message, /ON/);
    assert.equal(read(), true, "and it is still on");
  } finally {
    cleanup();
  }
});

test("it refuses what it does not understand rather than guessing", () => {
  const { db, read, cleanup } = tempWorld();
  try {
    assert.throws(() => runMaintenance("sideways", { db }), /on, off, status/);
    assert.throws(() => runMaintenance(undefined, { db }));
    assert.equal(read(), false, "and changed nothing on the way");
  } finally {
    cleanup();
  }
});
