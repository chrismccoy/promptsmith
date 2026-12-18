import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createCreditsRepository } from "../../db/credits.repository.js";
import { InsufficientCreditsError } from "../../domain/credits.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function tempLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-credits-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    userId,
    credits: createCreditsRepository(db),
    evaluations: createEvaluationsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a new account has a balance of zero, not null", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.equal(
      credits.balance(userId),
      0,
      "SUM over no rows is NULL; the balance is a number",
    );
  } finally {
    cleanup();
  }
});

test("a grant raises the balance", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 5, "signup");
    assert.equal(credits.balance(userId), 5);
  } finally {
    cleanup();
  }
});

test("reserving spends one credit and returns the row it wrote", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 2, "signup");
    const entryId = credits.reserve(userId);

    assert.ok(
      Number.isSafeInteger(entryId) && entryId > 0,
      "the debit row is identified",
    );
    assert.equal(credits.balance(userId), 1);
  } finally {
    cleanup();
  }
});

test("reserving with no credits refuses and writes nothing", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.throws(() => credits.reserve(userId), InsufficientCreditsError);
    assert.equal(credits.balance(userId), 0);
    assert.equal(
      credits.listEntries(userId).length,
      0,
      "a refusal is not a ledger event",
    );
  } finally {
    cleanup();
  }
});

test("the last credit can be spent, and the next attempt cannot", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 1, "signup");
    credits.reserve(userId);
    assert.equal(credits.balance(userId), 0);
    assert.throws(() => credits.reserve(userId), InsufficientCreditsError);
  } finally {
    cleanup();
  }
});

test("a refund is its own row, never an edit or a delete", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 1, "signup");
    const entryId = credits.reserve(userId);
    credits.refund(userId, entryId);

    assert.equal(credits.balance(userId), 1, "the credit came back");
    const entries = credits.listEntries(userId);
    assert.equal(entries.length, 3, "grant, debit, refund - all three survive");
    assert.deepEqual(
      entries.map((entry) => entry.delta),
      [1, -1, 1],
      "the debit is still there; the reversal is a new row",
    );
  } finally {
    cleanup();
  }
});

test("settling attaches the evaluation the credit paid for", () => {
  const { credits, evaluations, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 1, "signup");
    const entryId = credits.reserve(userId);
    const evaluationId = evaluations.insertEvaluation(
      "a prompt",
      makeStoredRecord(),
      userId,
    );

    credits.settle(entryId, evaluationId);

    const debit = credits
      .listEntries(userId)
      .find((entry) => entry.id === entryId);
    assert.equal(
      debit.evaluation_id,
      evaluationId,
      '"what did this credit buy?" must be answerable',
    );
    assert.equal(debit.delta, -1, "settling does not change the amount");
  } finally {
    cleanup();
  }
});

test("a balance is the sum of its history, however it got there", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 10, "admin_grant");
    for (let i = 0; i < 4; i += 1) credits.reserve(userId);
    credits.refund(userId, credits.listEntries(userId).at(-1).id);

    const entries = credits.listEntries(userId);
    const summed = entries.reduce((total, entry) => total + entry.delta, 0);
    assert.equal(credits.balance(userId), summed);
    assert.equal(credits.balance(userId), 7);
  } finally {
    cleanup();
  }
});

test("one user’s ledger is not another’s", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 3, "signup");
    assert.equal(
      credits.balance(userId + 999),
      0,
      "an unknown user has no credits, not everyone’s",
    );
    assert.equal(credits.listEntries(userId + 999).length, 0);
  } finally {
    cleanup();
  }
});

test("a reason outside the known set is refused", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.throws(() => credits.grant(userId, 1, "because"), /reason/i);
  } finally {
    cleanup();
  }
});

test("a grant must be positive", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.throws(() => credits.grant(userId, 0, "admin_grant"), /positive/i);
    assert.throws(() => credits.grant(userId, -5, "admin_grant"), /positive/i);
    assert.equal(
      credits.balance(userId),
      0,
      "a debit disguised as a grant writes nothing",
    );
  } finally {
    cleanup();
  }
});

test("an adjustment is a new row, and may be negative", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 1000, "admin_grant");
    credits.adjust(userId, -900, "typed an extra zero");

    assert.equal(credits.balance(userId), 100);
    const entries = credits.listEntries(userId);
    assert.equal(entries.length, 2, "the mistake is still on the record");
    assert.equal(entries.at(-1).reason, "admin_adjust");
    assert.equal(entries.at(-1).note, "typed an extra zero");
  } finally {
    cleanup();
  }
});

test("an adjustment cannot take a balance below zero", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 5, "admin_grant");
    assert.throws(() => credits.adjust(userId, -6, "too far"), /below zero/i);
    assert.equal(credits.balance(userId), 5, "and nothing was written");
  } finally {
    cleanup();
  }
});

test("zeroing a balance leaves the account and its history", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 43, "admin_grant");
    credits.adjust(userId, -credits.balance(userId), "left the team");

    assert.equal(credits.balance(userId), 0);
    assert.equal(credits.listEntries(userId).length, 2, "nothing was deleted");
  } finally {
    cleanup();
  }
});

test("an adjustment of nothing is refused rather than written", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 5, "admin_grant");
    assert.throws(() => credits.adjust(userId, 0, "no change"), /zero/i);
    assert.equal(credits.listEntries(userId).length, 1);
  } finally {
    cleanup();
  }
});

test("a spend can be priced and named by its caller", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 10, "admin_grant");

    credits.reserve(userId);
    assert.equal(
      credits.balance(userId),
      9,
      "the default is one credit for an analysis",
    );

    assert.throws(
      () => credits.reserve(userId, { cost: 100 }),
      InsufficientCreditsError,
      "a price above the balance is refused like any other",
    );
    assert.equal(credits.balance(userId), 9, "and takes nothing");
  } finally {
    cleanup();
  }
});

test("a gift is a reason the ledger recognises", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 50, "gift");
    assert.equal(credits.balance(userId), 50);
    assert.equal(credits.listEntries(userId).at(-1).reason, "gift");
  } finally {
    cleanup();
  }
});

test("a clawback takes credits back and says why", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 200, "subscription");

    credits.clawback(userId, 200, "subscription_refund", "refund of payment 7");

    assert.equal(credits.balance(userId), 0);
    const last = credits.listEntries(userId).at(-1);
    assert.equal(last.delta, -200);
    assert.equal(last.reason, "subscription_refund");
    assert.equal(last.note, "refund of payment 7");
  } finally {
    cleanup();
  }
});

test("a clawback may take a balance below zero", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 200, "subscription");
    credits.reserve(userId, { cost: 200 });

    credits.clawback(userId, 200, "subscription_refund", "refund of payment 7");

    assert.equal(credits.balance(userId), -200);
  } finally {
    cleanup();
  }
});

test("an adjustment still refuses to go below zero", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    credits.grant(userId, 10, "admin_grant");

    assert.throws(() => credits.adjust(userId, -50, "too far"), /below zero/);
  } finally {
    cleanup();
  }
});

test("a clawback of nothing is refused", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.throws(
      () => credits.clawback(userId, 0, "subscription_refund", "nothing"),
      /positive/,
    );
    assert.throws(
      () => credits.clawback(userId, -5, "subscription_refund", "backwards"),
      /positive/,
    );
  } finally {
    cleanup();
  }
});

test("a clawback with an unknown reason is refused", () => {
  const { credits, userId, cleanup } = tempLedger();
  try {
    assert.throws(
      () => credits.clawback(userId, 10, "made_up", "why"),
      /unknown ledger reason/,
    );
  } finally {
    cleanup();
  }
});
