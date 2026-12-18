import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createGiftCodesRepository } from "../../db/gift-codes.repository.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-gift-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    db,
    userId,
    codes: createGiftCodesRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const values = (overrides = {}) => ({
  code: "LAUNCH50",
  grant_kind: "credits",
  grant_amount: 50,
  max_redemptions: null,
  expires_at: null,
  disabled_at: null,
  ...overrides,
});

test("a code round-trips", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values(), userId);
    const found = codes.findByCode("LAUNCH50");

    assert.equal(found.grant_amount, 50);
    assert.equal(found.max_redemptions, null);
    assert.equal(found.created_by, userId);
  } finally {
    cleanup();
  }
});

test("two codes cannot share text", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values(), userId);
    assert.throws(
      () => codes.create(values(), userId),
      /already exists|UNIQUE/i,
    );
  } finally {
    cleanup();
  }
});

test("a disabled code is stored but not redeemable", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values({ disabled_at: "2026-01-01 00:00:00" }), userId);

    assert.ok(codes.findByCode("LAUNCH50"), "the admin can still see it");
    assert.equal(codes.findRedeemable("LAUNCH50", "2026-06-01 00:00:00"), null);
  } finally {
    cleanup();
  }
});

test("an expired code is not redeemable, and expiry is part of the query", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values({ expires_at: "2026-01-01 00:00:00" }), userId);

    assert.ok(
      codes.findRedeemable("LAUNCH50", "2025-12-31 00:00:00"),
      "before",
    );
    assert.equal(
      codes.findRedeemable("LAUNCH50", "2026-06-01 00:00:00"),
      null,
      "after",
    );
  } finally {
    cleanup();
  }
});

test('a redemption is recorded, counted, and answers "has this account used it"', () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    const id = codes.create(values(), userId);

    assert.equal(codes.countRedemptions(id), 0);
    assert.equal(codes.hasRedeemed(id, userId), false);

    codes.recordRedemption(id, userId, null);

    assert.equal(codes.countRedemptions(id), 1);
    assert.equal(codes.hasRedeemed(id, userId), true);
  } finally {
    cleanup();
  }
});

test("the listing counts redemptions in one query, not one per code", () => {
  const { db, codes, userId, cleanup } = tempStore();
  try {
    for (const suffix of ["ONE", "TWO", "THREE", "FOUR"]) {
      codes.create(values({ code: `CODE-${suffix}` }), userId);
    }
    codes.recordRedemption(1, userId, null);

    let prepared = 0;
    const realPrepare = db.prepare.bind(db);
    db.prepare = (sql) => {
      prepared += 1;
      return realPrepare(sql);
    };
    const listed = codes.listCodes();
    db.prepare = realPrepare;

    assert.equal(listed.length, 4);
    assert.equal(
      listed.find((row) => row.code === "CODE-ONE").redemption_count,
      1,
    );
    assert.equal(
      listed.find((row) => row.code === "CODE-TWO").redemption_count,
      0,
      "zero, not blank",
    );
    assert.equal(
      prepared,
      0,
      "the listing statement is prepared once, at construction",
    );
  } finally {
    cleanup();
  }
});

test("who redeemed a code is answerable by email", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    const id = codes.create(values(), userId);
    codes.recordRedemption(id, userId, null);

    const who = codes.redemptionsOf("LAUNCH50");
    assert.equal(who.length, 1);
    assert.equal(who[0].email, "a@example.com");
    assert.ok(who[0].redeemed_at);
  } finally {
    cleanup();
  }
});

test("a code with a redemption cannot be deleted, and one without can", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values(), userId);
    assert.equal(codes.deleteCode("LAUNCH50"), true, "nobody used it");

    const second = codes.create(values({ code: "USED50" }), userId);
    codes.recordRedemption(second, userId, null);

    assert.equal(
      codes.deleteCode("USED50"),
      false,
      "the record of who used it is worth more",
    );
    assert.ok(codes.findByCode("USED50"), "and it is still there");
  } finally {
    cleanup();
  }
});

test("editing changes everything except the code itself", () => {
  const { codes, userId, cleanup } = tempStore();
  try {
    codes.create(values(), userId);
    codes.update("LAUNCH50", values({ grant_amount: 10, max_redemptions: 5 }));

    const found = codes.findByCode("LAUNCH50");
    assert.equal(found.grant_amount, 10);
    assert.equal(found.max_redemptions, 5);
  } finally {
    cleanup();
  }
});
