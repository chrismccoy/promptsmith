import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { signedInAgent } from "../helpers/auth.js";
import { createMemoryMailer } from "../../lib/mailer.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-admin-refunds-"),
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
const stripeStub = {
  checkout: {
    sessions: {
      create: async (params) => {
        calls.push(params);
        return { id: "cs_1", url: "https://checkout.stripe.test/cs_1" };
      },
    },
  },
  billingPortal: {
    sessions: {
      create: async (params) => {
        calls.push(params);
        return { url: "https://portal.stripe.test/bps_1" };
      },
    },
  },
  customers: {
    create: async () => ({ id: "cus_1" }),
  },
  invoices: {
    retrieve: async (id) => ({
      id,
      invoice_pdf: `https://files.stripe.test/${id}.pdf`,
    }),
  },
  refunds: {
    create: async (params) => {
      calls.push({ method: "refunds.create", params });
      return { id: "re_1", status: "succeeded" };
    },
  },
  webhooks: {
    constructEvent: () => {
      throw new Error("not used here");
    },
  },
  subscriptions: { retrieve: async () => ({}) },
};

let server;
let baseUrl;
let db;
let context;
let agent;
let other;
let admin;
let member;
let mailer;
let paymentId;
let secondPaymentId;
let requestId;

before(async () => {
  db = openDatabase(testConfig.db.file);
  mailer = createMemoryMailer();
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    mailer,
    stripeClient: stripeStub,
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  agent = await signedInAgent(baseUrl, context);
  other = await signedInAgent(baseUrl, context);
  context.settings.set("payments_live", true, null);

  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = agent;

  paymentId = context.billing.recordPayment({
    user_id: member.user.id,
    kind: "subscription",
    stripe_invoice_id: "in_seed",
    stripe_payment_intent_id: "pi_seed",
    cents: 1900,
    credits: 200,
  });
  secondPaymentId = context.billing.recordPayment({
    user_id: member.user.id,
    kind: "top_up",
    stripe_invoice_id: "in_seed_two",
    stripe_payment_intent_id: "pi_seed_two",
    cents: 1200,
    credits: 100,
  });
  context.credits.grant(member.user.id, 200, "subscription");

  requestId = context.refunds.create({
    userId: member.user.id,
    paymentId,
    reason: "Bought the wrong plan.",
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function whileNotSelling(body) {
  context.settings.set("payments_live", false, null);
  try {
    await body();
  } finally {
    context.settings.set("payments_live", true, null);
  }
}

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { Cookie: who.cookie },
  });
  return { status: response.status, html: await response.text() };
}

test("a member cannot see the queue", async () => {
  const response = await fetch(`${baseUrl}/admin/refunds`, {
    redirect: "manual",
    headers: { Cookie: member.cookie },
  });
  await response.body?.cancel();

  assert.equal(
    response.status,
    404,
    "telling them it exists tells them what to attack",
  );
});

test("the queue shows the payment, the account and the reason", async () => {
  const { status, html } = await page("/admin/refunds", admin);

  assert.equal(status, 200);
  assert.match(html, new RegExp(member.user.email));
  assert.match(html, /\$19/);
  assert.match(html, /Bought the wrong plan/);
});

test("approving refunds at Stripe, takes the credits back and records the refund id", async () => {
  const before = context.credits.balance(member.user.id);
  const response = await fetch(
    `${baseUrl}/admin/refunds/${requestId}/approve`,
    {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: admin.cookie },
    },
  );
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.ok(
    calls.find((call) => call.method === "refunds.create"),
    "Stripe was asked",
  );

  const decided = context.refunds.byId(requestId);
  assert.equal(decided.status, "approved");
  assert.equal(decided.decided_by, admin.user.id);
  assert.equal(decided.stripe_refund_id, "re_1");

  assert.equal(context.credits.balance(member.user.id), before - 200);
  assert.equal(context.billing.paymentById(paymentId).refunded_cents, 1900);
});

test("the member is told what was decided", async () => {
  const sent = mailer.sent.at(-1);

  assert.equal(sent.to, member.user.email);
  assert.match(sent.subject, /refund/i);
  assert.match(sent.text, /approved/i);
});

test("approving it twice refunds once", async () => {
  const before = calls.filter(
    (call) => call.method === "refunds.create",
  ).length;
  const response = await fetch(
    `${baseUrl}/admin/refunds/${requestId}/approve`,
    {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: admin.cookie },
    },
  );
  await response.body?.cancel();

  assert.equal(
    calls.filter((call) => call.method === "refunds.create").length,
    before,
  );
  assert.equal(context.billing.paymentById(paymentId).refunded_cents, 1900);
});

test("declining records the note and refunds nothing", async () => {
  const second = context.refunds.create({
    userId: member.user.id,
    paymentId: secondPaymentId,
    reason: "Please.",
  });
  const before = calls.filter(
    (call) => call.method === "refunds.create",
  ).length;

  const response = await fetch(`${baseUrl}/admin/refunds/${second}/decline`, {
    method: "POST",
    redirect: "manual",
    headers: {
      Cookie: admin.cookie,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ note: "Outside the window." }).toString(),
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  const decided = context.refunds.byId(second);
  assert.equal(decided.status, "declined");
  assert.equal(decided.decision_note, "Outside the window.");
  assert.equal(
    calls.filter((call) => call.method === "refunds.create").length,
    before,
  );
  assert.match(mailer.sent.at(-1).text, /Outside the window\./);
});

test("a clawback may take the balance below zero", async () => {
  const spender = await signedInAgent(baseUrl, context);
  const payment = context.billing.recordPayment({
    user_id: spender.user.id,
    kind: "top_up",
    stripe_invoice_id: "in_spent",
    stripe_payment_intent_id: "pi_spent",
    cents: 1200,
    credits: 100,
  });
  context.credits.grant(spender.user.id, 100, "top_up");
  context.credits.reserve(spender.user.id, { cost: 100 });
  const request = context.refunds.create({
    userId: spender.user.id,
    paymentId: payment,
    reason: "Spent them, still want the money.",
  });

  const response = await fetch(`${baseUrl}/admin/refunds/${request}/approve`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: admin.cookie },
  });
  await response.body?.cancel();

  assert.equal(context.credits.balance(spender.user.id), -100);
});

test("the rail offers the queue to an administrator and not to a member", async () => {
  const forAdmin = await page("/dashboard", admin);
  const forMember = await page("/dashboard", member);

  assert.match(forAdmin.html, /href="\/admin\/refunds"/);
  assert.ok(
    !/href="\/admin\/refunds"/.test(forMember.html),
    "no door they cannot open",
  );
});

test("a member is never counted for a badge they cannot see", async () => {
  const real = context.refunds.countPending;
  let asked = 0;
  context.refunds.countPending = (...args) => {
    asked += 1;
    return real.apply(context.refunds, args);
  };

  try {
    await page("/dashboard", member);
    assert.equal(asked, 0, "nothing was counted for a member");

    await page("/dashboard", admin);
    assert.equal(asked, 1, "and it was for an administrator");
  } finally {
    context.refunds.countPending = real;
  }
});
