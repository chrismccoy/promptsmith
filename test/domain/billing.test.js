import test from "node:test";
import assert from "node:assert/strict";
import {
  purchasable,
  creditsForInvoice,
  stripeInterval,
  switchDirection,
  sellableTopUp,
  refundable,
  REFUND_WINDOW_DAYS,
} from "../../domain/billing.js";
import { CREDIT_REASONS } from "../../domain/credits.js";

function plan(overrides = {}) {
  return {
    id: "pro",
    name: "Pro",
    cents: 1900,
    cadence: "month",
    credits: 200,
    enabled: true,
    ...overrides,
  };
}

test("a paid recurring plan is purchasable", () => {
  assert.equal(purchasable(plan()), true);
});

test("a free plan is not purchasable", () => {
  assert.equal(purchasable(plan({ cents: 0, cadence: "once" })), false);
});

test("a one-time cadence is not purchasable as a subscription", () => {
  assert.equal(purchasable(plan({ cadence: "once" })), false);
});

test("a switched-off plan is not purchasable", () => {
  assert.equal(purchasable(plan({ enabled: false })), false);
});

test("a missing plan is not purchasable", () => {
  assert.equal(purchasable(undefined), false);
});

test("a first invoice grants the whole allowance", () => {
  assert.equal(
    creditsForInvoice("subscription_create", {
      credits: 200,
      previousCredits: 0,
    }),
    200,
  );
});

test("a renewal grants the whole allowance", () => {
  assert.equal(
    creditsForInvoice("subscription_cycle", {
      credits: 200,
      previousCredits: 200,
    }),
    200,
  );
});

test("a mid-period upgrade grants only the difference", () => {
  assert.equal(
    creditsForInvoice("subscription_update", {
      credits: 1000,
      previousCredits: 200,
    }),
    800,
  );
});

test("a mid-period downgrade grants nothing rather than a negative", () => {
  assert.equal(
    creditsForInvoice("subscription_update", {
      credits: 200,
      previousCredits: 1000,
    }),
    0,
  );
});

test("an invoice for anything else grants nothing", () => {
  assert.equal(
    creditsForInvoice("manual", { credits: 200, previousCredits: 0 }),
    0,
  );
});

test("a cadence becomes a stripe interval", () => {
  assert.equal(stripeInterval("month"), "month");
  assert.equal(stripeInterval("year"), "year");
});

test("a one-time cadence has no interval", () => {
  assert.throws(() => stripeInterval("once"), /not a recurring cadence/);
});

test("the ledger knows what a subscription grant is", () => {
  assert.ok(CREDIT_REASONS.includes("subscription"));
});

test("a more expensive plan is an upgrade", () => {
  assert.equal(switchDirection(1900, 4900), "upgrade");
});

test("a cheaper plan is a downgrade", () => {
  assert.equal(switchDirection(4900, 1900), "downgrade");
});

test("the same price counts as an upgrade, so a better plan starts today", () => {
  assert.equal(switchDirection(1900, 1900), "upgrade");
});

test("a top-up with a price and credits is sellable", () => {
  assert.equal(sellableTopUp({ cents: 1200, credits: 100 }), true);
});

test("a free or empty top-up is not sellable", () => {
  assert.equal(sellableTopUp({ cents: 0, credits: 100 }), false);
  assert.equal(sellableTopUp({ cents: 1200, credits: 0 }), false);
  assert.equal(sellableTopUp(undefined), false);
});

test("the ledger knows what a top-up grant is", () => {
  assert.ok(CREDIT_REASONS.includes("top_up"));
});

const paidDaysAgo = (days, overrides = {}) => ({
  cents: 1900,
  refunded_cents: 0,
  stripe_payment_intent_id: "pi_1",
  created_at: new Date(Date.now() - days * 86_400_000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19),
  ...overrides,
});

test("a recent payment with nothing refunded can be refunded", () => {
  assert.equal(refundable(paidDaysAgo(3)), true);
});

test("a payment older than the window cannot", () => {
  assert.equal(refundable(paidDaysAgo(REFUND_WINDOW_DAYS + 1)), false);
  assert.equal(refundable(paidDaysAgo(REFUND_WINDOW_DAYS - 1)), true);
});

test("a fully refunded payment cannot be refunded again", () => {
  assert.equal(refundable(paidDaysAgo(3, { refunded_cents: 1900 })), false);
});

test("a partly refunded payment still has a remainder", () => {
  assert.equal(refundable(paidDaysAgo(3, { refunded_cents: 500 })), true);
});

test("a payment that is not there is not refundable", () => {
  assert.equal(refundable(undefined), false);
});

test("a payment with no date is not refundable", () => {
  assert.equal(refundable(paidDaysAgo(3, { created_at: null })), false);
});

test("the ledger knows what money coming back is", () => {
  assert.ok(CREDIT_REASONS.includes("subscription_refund"));
  assert.ok(CREDIT_REASONS.includes("refund"));
});

test("a payment with nothing to refund against is not refundable", () => {
  assert.equal(
    refundable(paidDaysAgo(3, { stripe_payment_intent_id: null })),
    false,
  );
});
