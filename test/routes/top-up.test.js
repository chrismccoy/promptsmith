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
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-top-up-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "https://promptsmith.test",
  STRIPE_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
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

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    stripeClient: stripeStub,
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  agent = await signedInAgent(baseUrl, context);
  other = await signedInAgent(baseUrl, context);
  context.settings.set("payments_live", true, null);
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

test("buying credits without a session goes to the login page", async () => {
  const response = await fetch(`${baseUrl}/billing/top-up`, {
    method: "POST",
    redirect: "manual",
  });
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /\/login/);
});

test("buying credits redirects to Stripe", async () => {
  const response = await fetch(`${baseUrl}/billing/top-up`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("location"),
    "https://checkout.stripe.test/cs_1",
  );
});

test("the session was built from the stored top-up block", () => {
  const params = calls.at(-1);

  assert.equal(params.mode, "payment");
  assert.equal(params.line_items[0].price_data.unit_amount, 1200);
  assert.equal(params.metadata.credits, "100");
});

test("an account with no plan can still buy credits", async () => {
  const response = await fetch(`${baseUrl}/billing/top-up`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
});

test("credits cannot be bought while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const response = await fetch(`${baseUrl}/billing/top-up`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404);
  });
});

test("a top-up the operator has priced at nothing is not for sale", async () => {
  const pricing = context.content.read("pricing");
  context.content.write(
    "pricing",
    { ...pricing, topUp: { ...pricing.topUp, cents: 0 } },
    { note: "test", by: null },
  );
  try {
    const response = await fetch(`${baseUrl}/billing/top-up`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404);
  } finally {
    context.content.write("pricing", pricing, { note: "test", by: null });
  }
});

test("the billing page offers credits to buy", async () => {
  const { html } = await page("/account/billing", agent);

  assert.match(html, /action="\/billing\/top-up"/);
});

test("the pricing page offers credits to a signed-in visitor", async () => {
  const { html } = await page("/pricing", agent);

  assert.match(html, /action="\/billing\/top-up"/);
});
