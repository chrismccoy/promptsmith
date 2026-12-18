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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-refunds-"));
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
let mailer;
let paymentId;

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

  paymentId = context.billing.recordPayment({
    user_id: agent.user.id,
    kind: "subscription",
    stripe_invoice_id: "in_seed",
    stripe_payment_intent_id: "pi_seed",
    cents: 1900,
    credits: 200,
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

test("a payment carries a way to ask for it back", async () => {
  const { html } = await page("/account/billing", agent);

  assert.match(html, new RegExp(`href="/account/billing/refund/${paymentId}"`));
});

test("the confirmation page says what is being refunded and asks why", async () => {
  const { status, html } = await page(
    `/account/billing/refund/${paymentId}`,
    agent,
  );

  assert.equal(status, 200);
  assert.match(html, /\$19/);
  assert.match(html, /name="reason"/);
  assert.match(html, /200 credits/, "and what will be taken back");
});

test("a reason is required, because a queue of blank requests is not a queue", async () => {
  const response = await fetch(
    `${baseUrl}/account/billing/refund/${paymentId}`,
    {
      method: "POST",
      redirect: "manual",
      headers: {
        Cookie: agent.cookie,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ reason: "   " }).toString(),
    },
  );
  const html = await response.text();

  assert.equal(
    response.status,
    200,
    "the page comes back with the refusal on it",
  );
  assert.match(html, /say why/i);
  assert.equal(
    context.refunds.forUser(agent.user.id).length,
    0,
    "and nothing was written",
  );
});

test("asking for one records it and tells the operator", async () => {
  const response = await fetch(
    `${baseUrl}/account/billing/refund/${paymentId}`,
    {
      method: "POST",
      redirect: "manual",
      headers: {
        Cookie: agent.cookie,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        reason: "Bought the wrong plan.",
      }).toString(),
    },
  );
  await response.body?.cancel();

  assert.equal(response.status, 303);
  const [request] = context.refunds.forUser(agent.user.id);
  assert.equal(request.reason, "Bought the wrong plan.");
  assert.equal(request.status, "pending");

  const sent = mailer.sent.at(-1);
  assert.equal(
    sent.to,
    "ops@promptsmith.test",
    "to the operator, not to the member",
  );
  assert.match(sent.text, /Bought the wrong plan\./);
});

test("a payment already waiting on a decision cannot be asked for twice", async () => {
  const { html } = await page("/account/billing", agent);

  assert.doesNotMatch(
    html,
    new RegExp(`href="/account/billing/refund/${paymentId}"`),
  );
  assert.match(html, /Refund requested/);
});

test("asking twice writes one request", async () => {
  const before = context.refunds.forUser(agent.user.id).length;
  const response = await fetch(
    `${baseUrl}/account/billing/refund/${paymentId}`,
    {
      method: "POST",
      redirect: "manual",
      headers: {
        Cookie: agent.cookie,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ reason: "Again." }).toString(),
    },
  );
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(context.refunds.forUser(agent.user.id).length, before);
});

test("somebody else's payment cannot be refunded, and looks like one that does not exist", async () => {
  const theirs = await fetch(`${baseUrl}/account/billing/refund/${paymentId}`, {
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });
  const absent = await fetch(`${baseUrl}/account/billing/refund/999999`, {
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });

  assert.equal(theirs.status, 404);
  assert.equal(absent.status, 404);
  assert.equal(await theirs.text(), await absent.text());
});

test("refunds can still be asked for while payments are switched off", async () => {
  const second = context.billing.recordPayment({
    user_id: agent.user.id,
    kind: "top_up",
    stripe_invoice_id: "in_two",
    stripe_payment_intent_id: "pi_two",
    cents: 1200,
    credits: 100,
  });

  await whileNotSelling(async () => {
    const { status } = await page(`/account/billing/refund/${second}`, agent);
    assert.equal(status, 200);
  });
});
