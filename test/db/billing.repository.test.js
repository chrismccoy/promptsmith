import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createBillingRepository } from "../../db/billing.repository.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-billing-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const userId = createUsersRepository(db).insertUser({
    email: "payer@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  return {
    db,
    userId,
    billing: createBillingRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const subscription = (userId, overrides = {}) => ({
  user_id: userId,
  plan_id: "pro",
  cents: 1900,
  cadence: "month",
  credits: 200,
  stripe_subscription_id: "sub_1",
  status: "active",
  current_period_end: "2026-10-12 00:00:00",
  cancel_at_period_end: 0,
  pending_plan_id: null,
  ...overrides,
});

const payment = (userId, overrides = {}) => ({
  user_id: userId,
  subscription_id: null,
  kind: "subscription",
  stripe_invoice_id: "in_1",
  stripe_payment_intent_id: "pi_1",
  cents: 1900,
  credits: 200,
  ...overrides,
});

test("a subscription is stored and read back by account", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    billing.upsertSubscription(subscription(userId));
    const found = billing.subscriptionFor(userId);

    assert.equal(found.plan_id, "pro");
    assert.equal(found.credits, 200);
    assert.equal(found.cancel_at_period_end, 0);
  } finally {
    cleanup();
  }
});

test("upserting the same stripe id updates rather than duplicating", () => {
  const { db, billing, userId, cleanup } = tempStore();
  try {
    billing.upsertSubscription(subscription(userId));
    billing.upsertSubscription(
      subscription(userId, { status: "past_due", cancel_at_period_end: 1 }),
    );
    const found = billing.subscriptionFor(userId);

    assert.equal(found.status, "past_due");
    assert.equal(found.cancel_at_period_end, 1);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM subscriptions").get().n,
      1,
    );
  } finally {
    cleanup();
  }
});

test("a subscription is found by its stripe id", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    billing.upsertSubscription(subscription(userId));

    assert.equal(billing.subscriptionByStripeId("sub_1").user_id, userId);
    assert.equal(billing.subscriptionByStripeId("sub_missing"), undefined);
  } finally {
    cleanup();
  }
});

test("a payment is recorded and listed newest first", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    const subscriptionId = billing.upsertSubscription(subscription(userId));
    billing.recordPayment(payment(userId, { subscription_id: subscriptionId }));
    billing.recordPayment(
      payment(userId, {
        subscription_id: subscriptionId,
        stripe_invoice_id: "in_2",
        stripe_payment_intent_id: "pi_2",
      }),
    );

    const list = billing.paymentsFor(userId);
    assert.equal(list.length, 2);
    assert.equal(list[0].stripe_invoice_id, "in_2");
  } finally {
    cleanup();
  }
});

test("a payment is found by its invoice id, so a redelivered event finds it", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    billing.recordPayment(payment(userId));

    assert.equal(billing.paymentByInvoice("in_1").cents, 1900);
    assert.equal(billing.paymentByInvoice("in_absent"), undefined);
  } finally {
    cleanup();
  }
});

test("a payment is found by its own id, for the ownership check", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    const id = billing.recordPayment(payment(userId));

    assert.equal(billing.paymentById(id).user_id, userId);
    assert.equal(billing.paymentById(999_999), undefined);
  } finally {
    cleanup();
  }
});

test("a payment records nothing about a card", () => {
  const { db, cleanup } = tempStore();
  try {
    const columns = db
      .prepare("PRAGMA table_info(payments)")
      .all()
      .map((row) => row.name);

    assert.deepEqual(columns, [
      "id",
      "user_id",
      "subscription_id",
      "kind",
      "stripe_invoice_id",
      "stripe_payment_intent_id",
      "cents",
      "credits",
      "refunded_cents",
      "created_at",
    ]);
  } finally {
    cleanup();
  }
});

test("how much of a payment has gone back is recorded", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    const id = billing.recordPayment(payment(userId));
    assert.equal(billing.paymentById(id).refunded_cents, 0);

    assert.equal(billing.setRefunded(id, 1900), true);

    assert.equal(billing.paymentById(id).refunded_cents, 1900);
    assert.equal(
      billing.setRefunded(999_999, 100),
      false,
      "and says so when there is no such row",
    );
  } finally {
    cleanup();
  }
});

test("a running total replaces the last one rather than adding to it", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    const id = billing.recordPayment(payment(userId));
    billing.setRefunded(id, 500);
    billing.setRefunded(id, 900);

    assert.equal(billing.paymentById(id).refunded_cents, 900);
  } finally {
    cleanup();
  }
});

test("a payment is found by the intent it was charged against", () => {
  const { billing, userId, cleanup } = tempStore();
  try {
    billing.recordPayment(payment(userId));

    assert.equal(billing.paymentByIntent("pi_1").cents, 1900);
    assert.equal(billing.paymentByIntent("pi_absent"), undefined);
  } finally {
    cleanup();
  }
});
