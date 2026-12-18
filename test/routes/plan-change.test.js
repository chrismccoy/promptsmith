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

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-plan-change-"),
);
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
  subscriptions: {
    retrieve: async (id) => {
      calls.push({ method: "subscriptions.retrieve", id });
      return { id, items: { data: [{ id: "si_1" }] } };
    },
    update: async (id, params) => {
      calls.push({ method: "subscriptions.update", id, params });
      return { id, ...params };
    },
  },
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

  context.billing.upsertSubscription({
    user_id: agent.user.id,
    plan_id: "pro",
    cents: 1900,
    cadence: "month",
    credits: 200,
    stripe_subscription_id: "sub_change",
    status: "active",
    current_period_end: "2026-10-12 00:00:00",
    cancel_at_period_end: 0,
    pending_plan_id: null,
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

test("the change page lists the other plans and what each would do", async () => {
  const { status, html } = await page("/billing/change", agent);

  assert.equal(status, 200);
  assert.match(html, /Team/);
  assert.match(html, /action="\/billing\/change\/team"/);
  assert.doesNotMatch(
    html,
    /action="\/billing\/change\/pro"/,
    "not the plan they are on",
  );
  assert.doesNotMatch(
    html,
    /action="\/billing\/change\/free"/,
    "and not one nobody can subscribe to",
  );
});

test("the page says which way each change goes", async () => {
  const { html } = await page("/billing/change", agent);

  assert.match(html, /straight away/i);
});

test("somebody with no plan is sent to their billing page rather than an error", async () => {
  const response = await fetch(`${baseUrl}/billing/change`, {
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/account/billing");
});

test("an upgrade is applied at Stripe and takes effect at once", async () => {
  const response = await fetch(`${baseUrl}/billing/change/team`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/account/billing");

  const update = calls.find((call) => call.method === "subscriptions.update");
  assert.equal(update.params.proration_behavior, "always_invoice");
  assert.equal(context.billing.subscriptionFor(agent.user.id).plan_id, "pro");
});

test("a downgrade is recorded locally and charges nothing now", async () => {
  const current = context.billing.subscriptionFor(agent.user.id);
  context.billing.upsertSubscription({
    ...current,
    plan_id: "team",
    cents: 4900,
    credits: 1000,
  });

  const response = await fetch(`${baseUrl}/billing/change/pro`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  const after = context.billing.subscriptionFor(agent.user.id);
  assert.equal(after.plan_id, "team", "still on what they paid for");
  assert.equal(after.pending_plan_id, "pro", "and the change is written down");
});

test("an unknown plan is not found", async () => {
  const response = await fetch(`${baseUrl}/billing/change/nonesuch`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("changing to the plan you are already on is not found", async () => {
  const current = context.billing.subscriptionFor(agent.user.id);
  const response = await fetch(`${baseUrl}/billing/change/${current.plan_id}`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("no plan can be changed while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const listing = await fetch(`${baseUrl}/billing/change`, {
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await listing.body?.cancel();
    const applied = await fetch(`${baseUrl}/billing/change/pro`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await applied.body?.cancel();

    assert.equal(listing.status, 404);
    assert.equal(applied.status, 404);
  });
});

test("the billing page says what is coming, and when", async () => {
  const current = context.billing.subscriptionFor(agent.user.id);
  context.billing.upsertSubscription({
    ...current,
    plan_id: "team",
    pending_plan_id: "pro",
  });

  const { html } = await page("/account/billing", agent);

  assert.match(html, /Then Pro from 2026-10-12/);
  assert.doesNotMatch(html, /Renews on/);
});
