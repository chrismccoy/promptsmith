import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createWebhookEventsRepository } from "../../db/webhook-events.repository.js";

function tempStore() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-webhook-events-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    db,
    events: createWebhookEventsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("the first sighting of an event id is remembered", () => {
  const { events, cleanup } = tempStore();
  try {
    assert.equal(events.remember("evt_1", "invoice.paid"), true);
  } finally {
    cleanup();
  }
});

test("a second sighting is refused", () => {
  const { db, events, cleanup } = tempStore();
  try {
    events.remember("evt_1", "invoice.paid");

    assert.equal(events.remember("evt_1", "invoice.paid"), false);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM webhook_events").get().n,
      1,
    );
  } finally {
    cleanup();
  }
});

test("a different id is remembered independently", () => {
  const { events, cleanup } = tempStore();
  try {
    events.remember("evt_1", "invoice.paid");

    assert.equal(events.remember("evt_2", "invoice.paid"), true);
  } finally {
    cleanup();
  }
});
