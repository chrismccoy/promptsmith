import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Stripe from "stripe";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { createMemoryMailer } from "../../lib/mailer.js";
import { signedInAgent } from "../helpers/auth.js";
import { createMemoryLogger } from "../../lib/logger.js";

const WEBHOOK_SECRET = "whsec_test_secret";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-webhook-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "https://promptsmith.test",
  MAIL_FROM: "promptsmith@promptsmith.test",
  MAIL_ENABLED: "true",
  STRIPE_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
});

let server;
let baseUrl;
let db;
let context;
let agent;
let mailer;

let subscriberId = 0;

const realStripe = new Stripe("sk_test_x");

const stripeStub = {
  webhooks: {
    constructEvent: (...args) => realStripe.webhooks.constructEvent(...args),
  },
  subscriptions: {
    retrieve: async () => ({
      id: "sub_1",
      status: "active",
      current_period_end: 1_790_000_000,
      customer: "cus_1",
      items: { data: [{ price: { recurring: { interval: "month" } } }] },
      metadata: {
        user_id: String(subscriberId),
        plan_id: "pro",
        credits: "200",
      },
    }),
  },
};

before(async () => {
  db = openDatabase(testConfig.db.file);
  mailer = createMemoryMailer();
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    mailer,
    stripeClient: stripeStub,
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  agent = await signedInAgent(baseUrl, context);
  subscriberId = agent.user.id;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function sign(payload, secret = WEBHOOK_SECRET) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

function invoicePaid(overrides = {}, eventId = "evt_invoice_1") {
  return JSON.stringify({
    id: eventId,
    type: "invoice.paid",
    data: {
      object: {
        id: "in_1",
        billing_reason: "subscription_create",
        amount_paid: 1900,
        payment_intent: "pi_1",
        subscription: "sub_1",
        ...overrides,
      },
    },
  });
}

function deliver(body, signature) {
  return fetch(`${baseUrl}/stripe/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(signature ? { "Stripe-Signature": signature } : {}),
    },
    body,
  });
}

test("an unsigned delivery is refused", async () => {
  const body = invoicePaid({}, "evt_unsigned");
  const response = await deliver(body, null);
  await response.body?.cancel();

  assert.equal(response.status, 400);
  assert.equal(context.credits.balance(agent.user.id), 0);
});

test("a wrongly signed delivery is refused", async () => {
  const body = invoicePaid({}, "evt_wrong");
  const response = await deliver(body, sign(body, "whsec_not_the_secret"));
  await response.body?.cancel();

  assert.equal(response.status, 400);
  assert.equal(context.credits.balance(agent.user.id), 0);
});

test("a signed first invoice grants the plan allowance", async () => {
  const body = invoicePaid();
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), 200);
});

test("the subscription and the payment are both recorded", () => {
  const subscription = context.billing.subscriptionFor(agent.user.id);
  assert.equal(subscription.plan_id, "pro");
  assert.equal(subscription.credits, 200);

  const [payment] = context.billing.paymentsFor(agent.user.id);
  assert.equal(payment.cents, 1900);
  assert.equal(payment.kind, "subscription");
  assert.equal(payment.stripe_invoice_id, "in_1");
});

test("the account is linked to its stripe customer", () => {
  assert.equal(
    context.users.findById(agent.user.id).stripe_customer_id,
    "cus_1",
  );
});

test("a receipt goes out saying what was charged and what it bought", () => {
  const receipt = mailer.sent.at(-1);

  assert.equal(receipt.to, agent.user.email);
  assert.match(receipt.text, /\$19/);
  assert.match(receipt.text, /200 credits/);
});

test("the same event delivered twice grants nothing the second time", async () => {
  const body = invoicePaid();
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), 200);
  assert.equal(context.billing.paymentsFor(agent.user.id).length, 1);
  assert.equal(mailer.sent.length, 1);
});

test("an unhandled event type is accepted and does nothing", async () => {
  const body = JSON.stringify({
    id: "evt_other",
    type: "customer.created",
    data: { object: { id: "cus_1" } },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), 200);
});

test("a renewal still settles while payments are switched off", async () => {
  context.settings.set("payments_live", false, null);

  const body = JSON.stringify({
    id: "evt_renewal_while_off",
    type: "invoice.paid",
    data: {
      object: {
        id: "in_2",
        billing_reason: "subscription_cycle",
        subscription: "sub_1",
        amount_paid: 1900,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), 400);
});

test("a cancellation is mirrored onto the subscription", async () => {
  const body = JSON.stringify({
    id: "evt_updated",
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_1",
        status: "active",
        cancel_at_period_end: true,
        current_period_end: 1_790_000_000,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(
    context.billing.subscriptionFor(agent.user.id).cancel_at_period_end,
    1,
  );
});

test("a deletion cancels the subscription without touching the credits", async () => {
  const body = JSON.stringify({
    id: "evt_deleted",
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: "sub_1",
        status: "active",
        current_period_end: 1_790_000_000,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(
    context.billing.subscriptionFor(agent.user.id).status,
    "canceled",
  );
  assert.equal(context.credits.balance(agent.user.id), 400);
});

test("an event about a subscription this deployment never sold is ignored", async () => {
  const body = JSON.stringify({
    id: "evt_stranger",
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_not_ours",
        status: "active",
        cancel_at_period_end: true,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(
    context.billing.subscriptionFor(agent.user.id).stripe_subscription_id,
    "sub_1",
  );
});

function topUpCompleted(eventId = "evt_topup") {
  return JSON.stringify({
    id: eventId,
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_topup",
        mode: "payment",
        payment_intent: "pi_topup",
        invoice: "in_topup",
        amount_total: 1200,
        customer: "cus_1",
        metadata: {
          user_id: String(agent.user.id),
          kind: "top_up",
          credits: "100",
        },
      },
    },
  });
}

test("a completed one-time payment grants the credits it bought", async () => {
  const before = context.credits.balance(agent.user.id);
  const body = topUpCompleted();
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), before + 100);

  const [payment] = context.billing.paymentsFor(agent.user.id);
  assert.equal(payment.kind, "top_up");
  assert.equal(payment.cents, 1200);
  assert.equal(payment.credits, 100);
  assert.equal(
    payment.subscription_id,
    null,
    "a top-up settles no subscription",
  );
});

test("a redelivered top-up grants nothing the second time", async () => {
  const before = context.credits.balance(agent.user.id);
  const count = context.billing.paymentsFor(agent.user.id).length;
  const body = topUpCompleted();
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), before);
  assert.equal(context.billing.paymentsFor(agent.user.id).length, count);
});

test("a completed subscription checkout is recorded and left to the invoice", async () => {
  const before = context.credits.balance(agent.user.id);
  const body = JSON.stringify({
    id: "evt_session_sub",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_sub",
        mode: "subscription",
        subscription: "sub_1",
        customer: "cus_1",
        amount_total: 1900,
        metadata: {
          user_id: String(agent.user.id),
          kind: "top_up",
          credits: "200",
        },
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.credits.balance(agent.user.id), before);
});

test("a renewal on the pending plan clears the pending plan", async () => {
  const current = context.billing.subscriptionFor(agent.user.id);
  context.billing.upsertSubscription({
    ...current,
    plan_id: "team",
    pending_plan_id: "pro",
  });

  const body = JSON.stringify({
    id: "evt_roll",
    type: "invoice.paid",
    data: {
      object: {
        id: "in_roll",
        billing_reason: "subscription_cycle",
        subscription: "sub_1",
        amount_paid: 1900,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  const after = context.billing.subscriptionFor(agent.user.id);
  assert.equal(after.plan_id, "pro", "the pending plan is now the plan");
  assert.equal(after.pending_plan_id, null, "and is no longer pending");
});

test("a refund made in the Stripe dashboard is recorded here", async () => {
  const payment = context.billing
    .paymentsFor(agent.user.id)
    .find((row) => row.stripe_payment_intent_id);
  const before = context.credits.balance(agent.user.id);

  const body = JSON.stringify({
    id: "evt_charge_refunded",
    type: "charge.refunded",
    data: {
      object: {
        id: "ch_1",
        payment_intent: payment.stripe_payment_intent_id,
        amount_refunded: 500,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.equal(context.billing.paymentById(payment.id).refunded_cents, 500);
  assert.equal(context.credits.balance(agent.user.id), before);
});

test("a refund against an intent we never charged is ignored", async () => {
  const body = JSON.stringify({
    id: "evt_charge_stranger",
    type: "charge.refunded",
    data: {
      object: {
        id: "ch_2",
        payment_intent: "pi_not_ours",
        amount_refunded: 900,
      },
    },
  });
  const response = await deliver(body, sign(body));
  await response.body?.cancel();

  assert.equal(
    response.status,
    200,
    "somebody else sharing the account, not an error",
  );
});
