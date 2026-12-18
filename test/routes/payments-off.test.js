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
  path.join(os.tmpdir(), "promptsmith-payments-off-"),
);
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let agent;

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  agent = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("no stripe client is built", () => {
  assert.equal(context.stripe, null);
  assert.equal(context.checkout, null);
});

test("the webhook is not there at all", async () => {
  const response = await fetch(`${baseUrl}/stripe/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  await response.body?.cancel();

  assert.equal(response.status, 404, "an unmounted route, not an unsigned one");
});

test("every page still renders", async () => {
  for (const route of ["/", "/pricing", "/help", "/questions"]) {
    const response = await fetch(`${baseUrl}${route}`);
    await response.body?.cancel();
    assert.equal(response.status, 200, route);
  }
});

test("a signed-in account is unaffected", async () => {
  for (const route of ["/dashboard", "/review", "/account/password"]) {
    const response = await fetch(`${baseUrl}${route}`, {
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();
    assert.equal(response.status, 200, route);
  }
});

test("the payment settings exist even with nothing to configure", () => {
  assert.equal(context.settings.get("checkout_mode"), "hosted");
  assert.equal(context.settings.get("payments_live"), false);
});

test("the billing tables are there whether or not anything writes to them", () => {
  assert.equal(context.billing.subscriptionFor(agent.user.id), undefined);
  assert.deepEqual(context.billing.paymentsFor(agent.user.id), []);
});

test("no keys beats the selling switch", async () => {
  context.settings.set("payments_live", true, null);
  try {
    const response = await fetch(`${baseUrl}/pricing`, {
      headers: { Cookie: agent.cookie },
    });
    const body = await response.text();

    assert.doesNotMatch(body, /\/billing\/subscribe/);
  } finally {
    context.settings.set("payments_live", false, null);
  }
});

test("the pricing page offers a signed-out visitor an account", async () => {
  const response = await fetch(`${baseUrl}/pricing`);
  const body = await response.text();

  assert.match(body, /href="\/signup"/);
});

test("the billing routes are not there", async () => {
  for (const [method, url] of [
    ["POST", "/billing/subscribe/pro"],
    ["GET", "/billing/portal"],
    ["GET", "/account/billing"],
    ["GET", "/account/billing/invoice/1"],
  ]) {
    const response = await fetch(`${baseUrl}${url}`, {
      method,
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404, `${method} ${url}`);
  }
});

test("the pricing page offers a signed-in visitor no checkout either", async () => {
  const response = await fetch(`${baseUrl}/pricing`, {
    headers: { Cookie: agent.cookie },
  });
  const body = await response.text();

  assert.doesNotMatch(body, /\/billing\/subscribe/);
});

test("the account page has no billing tab to follow", async () => {
  const response = await fetch(`${baseUrl}/account/password`, {
    headers: { Cookie: agent.cookie },
  });
  const body = await response.text();

  assert.doesNotMatch(
    body,
    /href="\/account\/billing"/,
    "a tab leading to a 404 is not a tab",
  );
});

test("the rail has no billing link either", async () => {
  const response = await fetch(`${baseUrl}/dashboard`, {
    headers: { Cookie: agent.cookie },
  });
  const body = await response.text();

  assert.doesNotMatch(body, /href="\/account\/billing"/);
});

test("credits cannot be bought on a deployment with no keys", async () => {
  const response = await fetch(`${baseUrl}/billing/top-up`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  await response.body?.cancel();

  assert.equal(response.status, 404, "an unmounted route, not a refused one");
});

test("and the pricing page does not offer them", async () => {
  const response = await fetch(`${baseUrl}/pricing`, {
    headers: { Cookie: agent.cookie },
  });
  const body = await response.text();

  assert.doesNotMatch(body, /\/billing\/top-up/);
});

test("the change-plan routes are not there either", async () => {
  for (const [method, url] of [
    ["GET", "/billing/change"],
    ["POST", "/billing/change/pro"],
  ]) {
    const response = await fetch(`${baseUrl}${url}`, {
      method,
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404, `${method} ${url}`);
  }
});

test("the refund routes are not there on a deployment with no keys", async () => {
  for (const [method, url] of [
    ["GET", "/account/billing/refund/1"],
    ["POST", "/account/billing/refund/1"],
    ["GET", "/admin/refunds"],
    ["POST", "/admin/refunds/1/approve"],
  ]) {
    const response = await fetch(`${baseUrl}${url}`, {
      method,
      redirect: "manual",
      headers: { Cookie: agent.cookie },
    });
    await response.body?.cancel();

    assert.equal(response.status, 404, `${method} ${url}`);
  }
});

test("and the rail offers an administrator no refunds page", async () => {
  const boss = await signedInAgent(baseUrl, context, { role: "admin" });
  const response = await fetch(`${baseUrl}/dashboard`, {
    headers: { Cookie: boss.cookie },
  });
  const body = await response.text();

  assert.doesNotMatch(
    body,
    /href="\/admin\/refunds"/,
    "a link to an unmounted router",
  );
});
