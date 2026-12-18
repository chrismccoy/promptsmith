import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createBillingRepository } from "../../db/billing.repository.js";
import { createRefundsRepository } from "../../db/refunds.repository.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-refunds-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const billing = createBillingRepository(db);
  const userId = users.insertUser({
    email: "payer@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const paymentId = billing.recordPayment({
    user_id: userId,
    kind: "subscription",
    stripe_invoice_id: "in_1",
    stripe_payment_intent_id: "pi_1",
    cents: 1900,
    credits: 200,
  });
  return {
    db,
    userId,
    paymentId,
    billing,
    refunds: createRefundsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a request is raised and read back", () => {
  const { refunds, userId, paymentId, cleanup } = tempStore();
  try {
    const id = refunds.create({
      userId,
      paymentId,
      reason: "Bought the wrong plan.",
    });
    const found = refunds.byId(id);

    assert.equal(found.user_id, userId);
    assert.equal(found.payment_id, paymentId);
    assert.equal(found.reason, "Bought the wrong plan.");
    assert.equal(found.status, "pending", "a new request waits for somebody");
    assert.equal(found.decided_by, null);
    assert.equal(found.stripe_refund_id, null);
  } finally {
    cleanup();
  }
});

test("an unknown id is undefined rather than a throw", () => {
  const { refunds, cleanup } = tempStore();
  try {
    assert.equal(refunds.byId(999_999), undefined);
  } finally {
    cleanup();
  }
});

test("what is waiting is listed with the payment and the account it belongs to", () => {
  const { refunds, userId, paymentId, cleanup } = tempStore();
  try {
    refunds.create({ userId, paymentId, reason: "Charged twice." });
    const [row] = refunds.pending();

    assert.equal(row.reason, "Charged twice.");
    assert.equal(row.email, "payer@example.com");
    assert.equal(row.cents, 1900);
    assert.equal(row.credits, 200);
    assert.equal(row.kind, "subscription");
  } finally {
    cleanup();
  }
});

test("a decided request is no longer waiting", () => {
  const { refunds, userId, paymentId, cleanup } = tempStore();
  try {
    const id = refunds.create({
      userId,
      paymentId,
      reason: "Changed my mind.",
    });
    assert.equal(refunds.countPending(), 1);

    refunds.decide(id, {
      status: "approved",
      note: null,
      decidedBy: userId,
      stripeRefundId: "re_1",
    });

    assert.equal(refunds.countPending(), 0);
    assert.deepEqual(refunds.pending(), []);
    const after = refunds.byId(id);
    assert.equal(after.status, "approved");
    assert.equal(after.decided_by, userId);
    assert.equal(after.stripe_refund_id, "re_1");
    assert.ok(after.decided_at, "and when it was decided");
  } finally {
    cleanup();
  }
});

test("a declined request records why", () => {
  const { refunds, userId, paymentId, cleanup } = tempStore();
  try {
    const id = refunds.create({ userId, paymentId, reason: "Please." });
    refunds.decide(id, {
      status: "declined",
      note: "Outside the refund window.",
      decidedBy: userId,
      stripeRefundId: null,
    });

    const after = refunds.byId(id);
    assert.equal(after.status, "declined");
    assert.equal(after.decision_note, "Outside the refund window.");
    assert.equal(after.stripe_refund_id, null);
  } finally {
    cleanup();
  }
});

test("deciding one that is already decided changes nothing", () => {
  const { refunds, userId, paymentId, cleanup } = tempStore();
  try {
    const id = refunds.create({ userId, paymentId, reason: "Twice." });
    assert.equal(
      refunds.decide(id, {
        status: "approved",
        note: null,
        decidedBy: userId,
        stripeRefundId: "re_1",
      }),
      true,
    );
    assert.equal(
      refunds.decide(id, {
        status: "declined",
        note: "no",
        decidedBy: userId,
        stripeRefundId: null,
      }),
      false,
    );

    assert.equal(refunds.byId(id).status, "approved");
  } finally {
    cleanup();
  }
});

test("an account sees its own requests, newest first", () => {
  const { refunds, userId, paymentId, billing, cleanup } = tempStore();
  try {
    const second = billing.recordPayment({
      user_id: userId,
      kind: "top_up",
      stripe_invoice_id: "in_2",
      stripe_payment_intent_id: "pi_2",
      cents: 1200,
      credits: 100,
    });
    refunds.create({ userId, paymentId, reason: "first" });
    refunds.create({ userId, paymentId: second, reason: "second" });

    const mine = refunds.forUser(userId);
    assert.equal(mine.length, 2);
    assert.equal(mine[0].reason, "second");
  } finally {
    cleanup();
  }
});

test("a request dies with the payment it points at", () => {
  const { db, refunds, userId, paymentId, cleanup } = tempStore();
  try {
    refunds.create({ userId, paymentId, reason: "orphan" });
    db.prepare("DELETE FROM payments WHERE id = ?").run(paymentId);

    assert.equal(
      db.prepare("SELECT count(*) AS n FROM refund_requests").get().n,
      0,
    );
  } finally {
    cleanup();
  }
});
