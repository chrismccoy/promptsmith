import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server.js";
import { createConfig } from "../config/index.js";
import { createAppContext } from "../app/context.js";
import { openDatabase } from "../db/database.js";
import { signedInAgent } from "./helpers/auth.js";
import { createMemoryMailer } from "../lib/mailer.js";
import { createMemoryLogger } from "../lib/logger.js";
import { DatabaseError } from "../lib/errors.js";
import { hostedDriver } from "../services/checkout/hosted.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-billing-fixes-"),
);
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "https://promptsmith.test",
  STRIPE_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  MAIL_OPERATOR: "ops@promptsmith.test",
  MAIL_FROM: "promptsmith@promptsmith.test",
  MAIL_ENABLED: "true",
});

const calls = [];
const behaviour = {
  refundFails: false,
  invoicePdf: "https://files.stripe.test/in.pdf",
};
const stripeStub = {
  checkout: {
    sessions: {
      create: async (params, options) => {
        calls.push({ method: "checkout.sessions.create", params, options });
        return { id: "cs_1", url: "https://checkout.stripe.test/cs_1" };
      },
    },
  },
  billingPortal: {
    sessions: { create: async () => ({ url: "https://portal.stripe.test" }) },
  },
  customers: {
    create: async (params, options) => {
      calls.push({ method: "customers.create", params, options });
      return { id: `cus_${calls.length}` };
    },
  },
  invoices: {
    retrieve: async (id) => ({ id, invoice_pdf: behaviour.invoicePdf }),
  },
  refunds: {
    create: async (params, options) => {
      calls.push({ method: "refunds.create", params, options });
      if (behaviour.refundFails) throw new Error("card network down");
      return { id: "re_1", status: "succeeded" };
    },
  },
  webhooks: { constructEvent: (body) => JSON.parse(body.toString()) },
  subscriptions: {
    retrieve: async (id) => {
      calls.push({ method: "subscriptions.retrieve", id });
      return {
        id,
        status: "active",
        current_period_end: 1_790_000_000,
        customer: "cus_hook",
        items: { data: [{ price: { recurring: { interval: "month" } } }] },
        metadata: {
          user_id: String(webhookUserId),
          plan_id: "pro",
          credits: "200",
        },
      };
    },
  },
};

let server;
let baseUrl;
let db;
let context;
let admin;
let member;
let mailer;
let webhookUserId = 0;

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
  context.settings.set("payments_live", true, null);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context);
  webhookUserId = member.user.id;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function post(route, who, body = "") {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...(who ? { Cookie: who.cookie } : {}),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
}

function deliver(event) {
  return fetch(`${baseUrl}/stripe/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Stripe-Signature": "stubbed",
    },
    body: JSON.stringify(event),
  });
}

let paymentSeq = 0;
function payment(userId, overrides = {}) {
  paymentSeq += 1;
  return context.billing.recordPayment({
    user_id: userId,
    kind: "top_up",
    stripe_invoice_id: `in_fix_${paymentSeq}`,
    stripe_payment_intent_id: `pi_fix_${paymentSeq}`,
    cents: 1200,
    credits: 100,
    ...overrides,
  });
}

test("a credit charge is refunded at most once, and only a charge can be refunded", () => {
  const user = member.user.id;
  context.credits.grant(user, 5, "admin_grant");
  const before = context.credits.balance(user);
  const charge = context.credits.reserve(user);

  const first = context.credits.refund(user, charge);
  const second = context.credits.refund(user, charge);
  assert.equal(second, first, "the second refund returns the first one");
  assert.equal(
    context.credits.balance(user),
    before,
    "the credit came back once",
  );

  const grantId = context.credits.grant(user, 3, "admin_grant");
  assert.throws(() => context.credits.refund(user, grantId), DatabaseError);
  assert.equal(
    context.credits.balance(user),
    before + 3,
    "the grant was not taken back",
  );
});

test("an approved refund reaches Stripe with an idempotency key tied to the request", async () => {
  const id = payment(member.user.id);
  const request = context.refunds.create({
    userId: member.user.id,
    paymentId: id,
    reason: "r",
  });
  const response = await post(`/admin/refunds/${request}/approve`, admin);
  assert.equal(response.status, 303);
  const call = calls
    .filter((entry) => entry.method === "refunds.create")
    .at(-1);
  assert.equal(call.options?.idempotencyKey, `refund-request-${request}`);
});

test("a refund Stripe refuses is shown to the admin, not just logged", async () => {
  const id = payment(member.user.id);
  const request = context.refunds.create({
    userId: member.user.id,
    paymentId: id,
    reason: "r",
  });
  behaviour.refundFails = true;
  try {
    const response = await post(`/admin/refunds/${request}/approve`, admin);
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Stripe did not accept the refund/);
    assert.equal(context.refunds.byId(request).status, "pending");
  } finally {
    behaviour.refundFails = false;
  }
});

test("a plan change refuses a subscription with no item to replace", async () => {
  let updated = false;
  const driver = hostedDriver({
    stripe: {
      subscriptions: {
        retrieve: async () => ({ items: { data: [] } }),
        update: async () => {
          updated = true;
        },
      },
    },
  });
  const plan = {
    id: "pro",
    name: "Pro",
    cents: 1900,
    credits: 200,
    cadence: "month",
    enabled: true,
  };
  await assert.rejects(
    driver.changePlan({ id: 1 }, plan, {
      subscriptionId: "sub_x",
      direction: "upgrade",
    }),
    /no item/,
  );
  assert.equal(updated, false, "Stripe was not asked to add a second item");
});

test("an account with a live subscription cannot start a second one", async () => {
  const someone = await signedInAgent(baseUrl, context);
  context.billing.upsertSubscription({
    user_id: someone.user.id,
    plan_id: "pro",
    cents: 1900,
    cadence: "month",
    credits: 200,
    stripe_subscription_id: `sub_live_${someone.user.id}`,
    status: "active",
    current_period_end: null,
    cancel_at_period_end: 0,
  });
  const before = calls.filter(
    (entry) => entry.method === "checkout.sessions.create",
  ).length;
  const response = await post("/billing/subscribe/pro", someone);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/billing/change");
  const after = calls.filter(
    (entry) => entry.method === "checkout.sessions.create",
  ).length;
  assert.equal(after, before, "no checkout session was created");
});

test("two refund requests for one payment sent at once leave one pending request", async () => {
  const someone = await signedInAgent(baseUrl, context);
  const id = payment(someone.user.id);
  await Promise.all([
    post(`/account/billing/refund/${id}`, someone, "reason=first"),
    post(`/account/billing/refund/${id}`, someone, "reason=second"),
  ]);
  const pending = context.refunds
    .forUser(someone.user.id)
    .filter(
      (request) => request.payment_id === id && request.status === "pending",
    );
  assert.equal(pending.length, 1);
});

test("a paid invoice with no subscription is recorded and answered 200", async () => {
  const before = calls.filter(
    (entry) => entry.method === "subscriptions.retrieve",
  ).length;
  const response = await deliver({
    id: "evt_no_sub",
    type: "invoice.paid",
    data: { object: { id: "in_no_sub", amount_paid: 500, subscription: null } },
  });
  assert.equal(response.status, 200);
  const after = calls.filter(
    (entry) => entry.method === "subscriptions.retrieve",
  ).length;
  assert.equal(after, before, "no lookup of a null subscription");
});

test("a receipt mail that throws does not turn a settled payment into a 500", async () => {
  const original = context.notify.paymentReceived;
  context.notify.paymentReceived = async () => {
    throw new Error("smtp down");
  };
  try {
    const response = await deliver({
      id: "evt_receipt_throws",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_receipt",
          billing_reason: "subscription_create",
          amount_paid: 1900,
          payment_intent: "pi_receipt",
          subscription: "sub_receipt",
        },
      },
    });
    assert.equal(response.status, 200);
  } finally {
    context.notify.paymentReceived = original;
  }
});

test("a redelivered payment failure mails the member once", async () => {
  let sent = 0;
  const original = context.notify.paymentFailed;
  context.notify.paymentFailed = async () => {
    sent += 1;
    return true;
  };
  const event = {
    id: "evt_failed_once",
    type: "invoice.payment_failed",
    data: { object: { id: "in_failed", subscription: "sub_receipt" } },
  };
  try {
    assert.equal((await deliver(event)).status, 200);
    assert.equal((await deliver(event)).status, 200);
    assert.equal(sent, 1);
  } finally {
    context.notify.paymentFailed = original;
  }
});

test("creating a Stripe customer uses an idempotency key per account", async () => {
  const someone = await signedInAgent(baseUrl, context);
  await post("/billing/subscribe/pro", someone);
  const call = calls
    .filter((entry) => entry.method === "customers.create")
    .at(-1);
  assert.equal(
    call.options?.idempotencyKey,
    `customer-user-${someone.user.id}`,
  );
});

test("a gift code of a kind this build does not know grants nothing", () => {
  db.prepare(
    "INSERT INTO gift_codes (code, grant_kind, grant_amount) VALUES ('MONTHS3', 'plan_months', 3)",
  ).run();
  const before = context.credits.balance(member.user.id);
  const result = context.gift.redeem("MONTHS3", member.user.id);
  assert.equal(result.ok, false);
  assert.equal(context.credits.balance(member.user.id), before);
});

test("settling a missing ledger entry reports that nothing changed", () => {
  assert.equal(context.credits.settle(999_999, 1), false);
});

test("a refund decision must be approved or declined", () => {
  const id = payment(member.user.id);
  const request = context.refunds.create({
    userId: member.user.id,
    paymentId: id,
    reason: "r",
  });
  assert.throws(
    () => context.refunds.decide(request, { status: "maybe" }),
    DatabaseError,
  );
  assert.equal(context.refunds.byId(request).status, "pending");
});

test("updating a subscription without pending_plan_id keeps the stored one", () => {
  const record = {
    user_id: member.user.id,
    plan_id: "team",
    cents: 4900,
    cadence: "month",
    credits: 600,
    stripe_subscription_id: "sub_pending_kept",
    status: "active",
    current_period_end: null,
    cancel_at_period_end: 0,
  };
  context.billing.upsertSubscription({ ...record, pending_plan_id: "pro" });
  context.billing.upsertSubscription({ ...record, status: "past_due" });
  const stored = context.billing.subscriptionByStripeId("sub_pending_kept");
  assert.equal(stored.status, "past_due");
  assert.equal(stored.pending_plan_id, "pro");
});

test("a refund of a bad amount says what is wrong with it", async () => {
  const driver = hostedDriver({ stripe: stripeStub });
  const paid = {
    id: 7,
    cents: 1000,
    refunded_cents: 0,
    created_at: new Date().toISOString().replace("T", " ").slice(0, 19),
    stripe_payment_intent_id: "pi",
  };
  await assert.rejects(driver.refund(paid, 0), /positive whole number/);
  await assert.rejects(driver.refund(paid, 2000), /more than remains/);
});

test("an invoice with no PDF answers 404 instead of a broken redirect", async () => {
  const someone = await signedInAgent(baseUrl, context);
  const id = payment(someone.user.id);
  behaviour.invoicePdf = null;
  try {
    const response = await fetch(`${baseUrl}/account/billing/invoice/${id}`, {
      redirect: "manual",
      headers: { Cookie: someone.cookie },
    });
    assert.equal(response.status, 404);
  } finally {
    behaviour.invoicePdf = "https://files.stripe.test/in.pdf";
  }
});

test("refund routes accept only plain numeric ids", async () => {
  const id = payment(member.user.id);
  const request = context.refunds.create({
    userId: member.user.id,
    paymentId: id,
    reason: "r",
  });
  const hex = `0x${request.toString(16)}`;
  const response = await post(`/admin/refunds/${hex}/approve`, admin);
  assert.equal(response.status, 404);
  assert.equal(context.refunds.byId(request).status, "pending");
});

test("declining a request whose payment is gone answers 404 and mails nobody", async () => {
  const id = payment(member.user.id);
  const request = context.refunds.create({
    userId: member.user.id,
    paymentId: id,
    reason: "r",
  });
  db.pragma("foreign_keys = OFF");
  db.prepare("DELETE FROM payments WHERE id = ?").run(id);
  db.pragma("foreign_keys = ON");
  const sentBefore = mailer.sent?.length ?? mailer.messages?.length ?? 0;
  const response = await post(
    `/admin/refunds/${request}/decline`,
    admin,
    "note=no",
  );
  assert.equal(response.status, 404);
  const sentAfter = mailer.sent?.length ?? mailer.messages?.length ?? 0;
  assert.equal(sentAfter, sentBefore);
});
