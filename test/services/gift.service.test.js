import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createCreditsRepository } from "../../db/credits.repository.js";
import { createGiftCodesRepository } from "../../db/gift-codes.repository.js";
import { createGiftService } from "../../services/gift.service.js";

function tempWorld() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-gift-service-"),
  );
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
  const giftCodes = createGiftCodesRepository(db);
  const credits = createCreditsRepository(db);
  return {
    db,
    alice,
    bob,
    credits,
    giftCodes,
    gift: createGiftService({ db, giftCodes, credits }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function seedCode(giftCodes, createdBy, overrides = {}) {
  return giftCodes.create(
    {
      code: "LAUNCH50",
      grant_kind: "credits",
      grant_amount: 50,
      max_redemptions: null,
      expires_at: null,
      disabled_at: null,
      ...overrides,
    },
    createdBy,
  );
}

test("redeeming grants the credits and says the new balance", () => {
  const { gift, giftCodes, credits, alice, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice);
    const result = gift.redeem("LAUNCH50", alice);

    assert.equal(result.ok, true);
    assert.equal(result.granted, 50);
    assert.equal(result.balance, 50);
    assert.equal(credits.balance(alice), 50);
    assert.equal(credits.listEntries(alice).at(-1).reason, "gift");
  } finally {
    cleanup();
  }
});

test("the redemption records which ledger row it produced", () => {
  const { gift, giftCodes, credits, alice, cleanup } = tempWorld();
  try {
    const id = seedCode(giftCodes, alice);
    gift.redeem("LAUNCH50", alice);

    const ledgerId = credits.listEntries(alice).at(-1).id;
    assert.equal(giftCodes.redemptionsOf("LAUNCH50").length, 1);
    assert.equal(giftCodes.countRedemptions(id), 1);
    assert.ok(ledgerId, "and the ledger row exists to point at");
  } finally {
    cleanup();
  }
});

test("one account cannot redeem the same code twice, even unlimited", () => {
  const { gift, giftCodes, credits, alice, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice, { max_redemptions: null });

    assert.equal(gift.redeem("LAUNCH50", alice).ok, true);
    const second = gift.redeem("LAUNCH50", alice);

    assert.equal(second.ok, false);
    assert.equal(second.reason, "already");
    assert.equal(credits.balance(alice), 50, "and no second grant");
  } finally {
    cleanup();
  }
});

test("a limit counts accounts, and the one past it is refused", () => {
  const { gift, giftCodes, alice, bob, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice, { max_redemptions: 1 });

    assert.equal(gift.redeem("LAUNCH50", alice).ok, true);
    const refused = gift.redeem("LAUNCH50", bob);

    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "unusable");
  } finally {
    cleanup();
  }
});

test("unknown, expired and disabled are one answer", () => {
  const { db, gift, giftCodes, alice, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice, {
      code: "EXPIRED",
      expires_at: "2000-01-01 00:00:00",
    });
    seedCode(giftCodes, alice, {
      code: "SWITCHEDOFF",
      disabled_at: "2000-01-01 00:00:00",
    });

    for (const code of ["NOSUCHCODE", "EXPIRED", "SWITCHEDOFF"]) {
      assert.deepEqual(
        gift.redeem(code, alice),
        { ok: false, reason: "unusable" },
        code,
      );
    }
    assert.equal(
      db.prepare("SELECT count(*) n FROM gift_redemptions").get().n,
      0,
    );
  } finally {
    cleanup();
  }
});

test("a code is matched however it was typed", () => {
  const { gift, giftCodes, alice, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice);
    assert.equal(gift.redeem("  launch50 ", alice).ok, true);
  } finally {
    cleanup();
  }
});

test("a redemption is one transaction: the ledger never moves without the record", () => {
  const { db, giftCodes, credits, alice, cleanup } = tempWorld();
  try {
    seedCode(giftCodes, alice);
    const broken = createGiftService({
      db,
      giftCodes,
      credits: {
        ...credits,
        grant() {
          throw new Error("the ledger is unavailable");
        },
      },
    });

    assert.throws(() => broken.redeem("LAUNCH50", alice));
    assert.equal(
      db.prepare("SELECT count(*) n FROM gift_redemptions").get().n,
      0,
    );
    assert.equal(credits.balance(alice), 0);
  } finally {
    cleanup();
  }
});
