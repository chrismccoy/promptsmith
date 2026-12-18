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
import { ROOT_DIR } from "../../lib/root.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-billing-routes-"),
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

test("subscribing without a session goes to the login page", async () => {
  const response = await fetch(`${baseUrl}/billing/subscribe/pro`, {
    method: "POST",
    redirect: "manual",
  });
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /\/login/);
});

test("subscribing redirects to Stripe", async () => {
  const response = await fetch(`${baseUrl}/billing/subscribe/pro`, {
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

test("the checkout was built from the stored plan", () => {
  const params = calls.at(-1);

  assert.equal(params.line_items[0].price_data.unit_amount, 1900);
  assert.equal(params.success_url, "https://promptsmith.test/account/billing");
});

test("an unknown plan is not found", async () => {
  const response = await fetch(`${baseUrl}/billing/subscribe/nonesuch`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("a free plan cannot be subscribed to", async () => {
  const response = await fetch(`${baseUrl}/billing/subscribe/free`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("the billing page says there is no subscription yet", async () => {
  const { status, html } = await page("/account/billing", other);

  assert.equal(status, 200);
  assert.match(html, /No plan/i);
});

test("the billing page shows the plan once there is one", async () => {
  context.billing.upsertSubscription({
    user_id: agent.user.id,
    plan_id: "pro",
    cents: 1900,
    cadence: "month",
    credits: 200,
    stripe_subscription_id: "sub_page",
    status: "active",
    current_period_end: "2026-10-12 00:00:00",
    cancel_at_period_end: 0,
    pending_plan_id: null,
  });

  const { html } = await page("/account/billing", agent);

  assert.match(html, /Pro/);
  assert.match(html, /\$19/);
});

test("a cancelled subscription says when it ends and that nothing more is charged", async () => {
  const current = context.billing.subscriptionFor(agent.user.id);
  context.billing.upsertSubscription({ ...current, cancel_at_period_end: 1 });

  const { html } = await page("/account/billing", agent);

  assert.match(html, /No further charges/i);
});

test("an invoice redirects to the PDF Stripe currently hosts", async () => {
  const subscription = context.billing.subscriptionFor(agent.user.id);
  const paymentId = context.billing.recordPayment({
    user_id: agent.user.id,
    subscription_id: subscription.id,
    kind: "subscription",
    stripe_invoice_id: "in_page",
    stripe_payment_intent_id: "pi_page",
    cents: 1900,
    credits: 200,
  });

  const response = await fetch(
    `${baseUrl}/account/billing/invoice/${paymentId}`,
    {
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    },
  );
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("location"),
    "https://files.stripe.test/in_page.pdf",
  );
});

test("somebody else's invoice is not found, and looks exactly like one that does not exist", async () => {
  const [payment] = context.billing.paymentsFor(agent.user.id);

  const theirs = await fetch(
    `${baseUrl}/account/billing/invoice/${payment.id}`,
    {
      redirect: "manual",
      headers: { Cookie: other.cookie },
    },
  );
  const absent = await fetch(`${baseUrl}/account/billing/invoice/999999`, {
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });

  assert.equal(theirs.status, 404);
  assert.equal(absent.status, 404);
  assert.equal(await theirs.text(), await absent.text());
});

test("the portal redirects to Stripe", async () => {
  const response = await fetch(`${baseUrl}/billing/portal`, {
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("location"),
    "https://portal.stripe.test/bps_1",
  );
});

test("somebody who has never paid is sent to their billing page, not to an error", async () => {
  const response = await fetch(`${baseUrl}/billing/portal`, {
    redirect: "manual",
    headers: { Cookie: other.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/account/billing");
});

test("the rail offers billing when payments are configured", async () => {
  const { html } = await page("/dashboard", agent);

  assert.match(html, /href="\/account\/billing"/);
});

test("the account tabs lead to billing and back", async () => {
  const billing = await page("/account/billing", agent);
  const password = await page("/account/password", agent);

  assert.match(billing.html, /href="\/account\/password"/);
  assert.match(password.html, /href="\/account\/billing"/);
});

test("no plan can be subscribed to while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const response = await fetch(`${baseUrl}/billing/subscribe/pro`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404);
  });
});

test("the portal stays open while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const response = await fetch(`${baseUrl}/billing/portal`, {
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("location"),
      "https://portal.stripe.test/bps_1",
    );
  });
});

test("the billing page stays readable while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const { status, html } = await page("/account/billing", agent);

    assert.equal(status, 200);
    assert.match(html, /Pro/);
  });
});

test("a signed-in visitor is offered checkout for a paid plan", async () => {
  const { html } = await page("/pricing", agent);

  assert.match(html, /action="\/billing\/subscribe\/pro"/);
  assert.match(html, /method="post"/);
});

test("the free plan is never a checkout button", async () => {
  const { html } = await page("/pricing", agent);

  assert.doesNotMatch(html, /\/billing\/subscribe\/free/);
});

test("nothing is offered while payments are switched off", async () => {
  await whileNotSelling(async () => {
    const { html } = await page("/pricing", agent);

    assert.doesNotMatch(html, /\/billing\/subscribe/);
  });
});

test("the pricing page still wears the clay design system", async () => {
  const clay = fs.readFileSync(
    path.join(ROOT_DIR, "public/css/app.css"),
    "utf8",
  );
  const dashboard = fs.readFileSync(
    path.join(ROOT_DIR, "public/css/dashboard.css"),
    "utf8",
  );
  const defines = (sheet, token) => {
    const escaped = token.replace(
      /[.:[\]/%()#!,+*~=<>'"&|$^{}?-]/g,
      (c) => `\\\\?\\${c}`,
    );
    return new RegExp(`\\.${escaped}(?![\\w-])`).test(sheet);
  };

  const { html } = await page("/pricing", agent);
  const used = new Set(
    [...html.matchAll(/class="([^"]*)"/g)]
      .flatMap((match) => match[1].split(/\s+/))
      .filter(Boolean),
  );
  const wrong = [...used].filter(
    (token) => !defines(clay, token) && defines(dashboard, token),
  );

  assert.deepEqual(
    wrong,
    [],
    `the pricing page uses dashboard classes: ${wrong.join(", ")}`,
  );
});

test("the billing page wears the dashboard design system", () => {
  const clay = fs.readFileSync(
    path.join(ROOT_DIR, "public/css/app.css"),
    "utf8",
  );
  const dashboard = fs.readFileSync(
    path.join(ROOT_DIR, "public/css/dashboard.css"),
    "utf8",
  );

  const defines = (sheet, token) => {
    const escaped = token.replace(
      /[.:[\]/%()#!,+*~=<>'"&|$^{}?-]/g,
      (c) => `\\\\?\\${c}`,
    );
    return new RegExp(`\\.${escaped}(?![\\w-])`).test(sheet);
  };

  return page("/account/billing", agent).then(({ html }) => {
    const used = new Set(
      [...html.matchAll(/class="([^"]*)"/g)]
        .flatMap((match) => match[1].split(/\s+/))
        .filter(Boolean),
    );
    const wrong = [...used].filter(
      (token) => !defines(dashboard, token) && defines(clay, token),
    );

    assert.deepEqual(
      wrong,
      [],
      `the billing page uses clay classes: ${wrong.join(", ")}`,
    );
    assert.match(html, /href="\/css\/dashboard\.css"/);
    assert.ok(!/href="\/css\/app\.css"/.test(html), "and only that one");
  });
});

test("the billing page loads no client module", async () => {
  const { html } = await page("/account/billing", agent);

  assert.ok(!/<script src="\/js\//.test(html));
});
