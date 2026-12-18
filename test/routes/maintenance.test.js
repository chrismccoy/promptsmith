import test, { before, after, beforeEach } from "node:test";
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
  path.join(os.tmpdir(), "promptsmith-maintenance-"),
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
let admin;
let member;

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

  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  context.settings.set("maintenance_mode", false);
  context.settings.set(
    "maintenance_message",
    "We are making a short change. Nothing of yours has been lost.",
  );
});

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: who ? { Cookie: who.cookie } : {},
  });
  return {
    status: response.status,
    html: await response.text(),
    headers: response.headers,
  };
}

test("with maintenance on, a visitor gets 503 and a page that says why", async () => {
  context.settings.set("maintenance_mode", true);
  context.settings.set("maintenance_message", "Upgrading the database.");

  const { status, html, headers } = await page("/");

  assert.equal(status, 503);
  assert.equal(headers.get("retry-after"), "600");
  assert.match(html, /Upgrading the database/);
  assert.match(html, /name="robots" content="noindex"/);
});

test("every route is covered, not a sample", async () => {
  context.settings.set("maintenance_mode", true);

  for (const route of [
    "/",
    "/pricing",
    "/help",
    "/questions",
    "/start",
    "/review",
    "/history",
    "/prompts",
    "/e/aaaaaaaaaaaa",
    "/s/aaaaaaaaaaaa",
  ]) {
    const { status } = await page(route);
    assert.equal(status, 503, route);
  }
});

test("the API answers as an API", async () => {
  context.settings.set("maintenance_mode", true);

  const response = await fetch(`${baseUrl}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: member.cookie },
    body: JSON.stringify({ prompt: "anything at all" }),
  });
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.match(
    response.headers.get("content-type") ?? "",
    /json/,
    "not an HTML page",
  );
  assert.ok(body.error, "and an error a client can read");
});

test("the things that must keep working, keep working", async () => {
  context.settings.set("maintenance_mode", true);

  const health = await fetch(`${baseUrl}/api/health`);
  const reported = await health.json();
  assert.equal(health.status, 200);
  assert.equal(reported.maintenance, true, "and says why it is quiet");

  for (const route of ["/login", "/css/app.css"]) {
    const response = await fetch(`${baseUrl}${route}`);
    await response.body?.cancel();
    assert.equal(response.status, 200, route);
  }
});

test("the screenshot gallery stays up, because it is what there is left to show", async () => {
  context.settings.set("maintenance_mode", true);

  for (const route of [
    "/screenshots",
    "/screenshots/",
    "/screenshots/css/gallery.css",
    "/screenshots/images/public-01-landing.png",
  ]) {
    const response = await fetch(`${baseUrl}${route}`);
    await response.body?.cancel();
    assert.ok(response.status < 400, `${route} answered ${response.status}`);
    assert.notEqual(response.status, 503, route);
  }

  const { status } = await page("/pricing");
  assert.equal(status, 503, "the rest of the site is still down");
});

test("an administrator is not stopped, and is told it is on", async () => {
  context.settings.set("maintenance_mode", true);

  const { status, html } = await page("/review", admin);

  assert.equal(status, 200, "the person who switched it on can still work");
  assert.match(html, /Maintenance mode is on/i);
});

test("a member is stopped, including on the admin pages", async () => {
  context.settings.set("maintenance_mode", true);

  for (const route of ["/review", "/admin", "/history"]) {
    const { status } = await page(route, member);
    assert.equal(status, 503, route);
  }
});

test("a member who signs in during maintenance is told they are signed in", async () => {
  context.settings.set("maintenance_mode", true);

  const { status, html } = await page("/review", member);

  assert.equal(status, 503);
  assert.match(html, /signed in/i);
  assert.match(html, new RegExp(member.user.email), "and as whom");
});

test("a stranger is not told anything about an account", async () => {
  context.settings.set("maintenance_mode", true);

  const { html } = await page("/");
  assert.doesNotMatch(html, /signed in/i);
});

test("turning it off restores everything, with no restart", async () => {
  context.settings.set("maintenance_mode", true);
  assert.equal((await page("/")).status, 503);

  context.settings.set("maintenance_mode", false);
  assert.equal((await page("/")).status, 200);
});

test("a message containing markup is escaped", async () => {
  context.settings.set("maintenance_mode", true);
  context.settings.set(
    "maintenance_message",
    "<script>alert(1)</script> and text",
  );

  const { html } = await page("/");

  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test("the banner follows an administrator everywhere, and vanishes when it is off", async () => {
  context.settings.set("maintenance_mode", true);

  for (const route of ["/review", "/history", "/admin"]) {
    const { html } = await page(route, admin);
    assert.match(html, /Maintenance mode is on/i, route);
  }

  context.settings.set("maintenance_mode", false);
  const { html } = await page("/review", admin);
  assert.doesNotMatch(html, /Maintenance mode is on/i);
});

test("the banner carries the switch, not a link to a form", async () => {
  context.settings.set("maintenance_mode", true);
  const { html } = await page("/admin", admin);

  assert.match(html, /action="\/admin\/maintenance"/);
});

test("only an administrator can turn it on or off", async () => {
  const response = await fetch(`${baseUrl}/admin/maintenance`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: member.cookie,
    },
    body: new URLSearchParams({ on: "true" }).toString(),
  });
  await response.body?.cancel();

  assert.equal(response.status, 404);
  assert.equal(
    context.settings.get("maintenance_mode"),
    false,
    "and nothing changed",
  );
});

test("the page asks for nothing that is down", async () => {
  context.settings.set("maintenance_mode", true);

  const { html } = await page("/");
  const assets = [
    ...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:css|js))"/g),
  ].map((match) => match[1]);

  assert.ok(
    assets.length > 0,
    "the page does load something, or this proves nothing",
  );
  for (const asset of assets) {
    const response = await fetch(`${baseUrl}${asset}`);
    await response.body?.cancel();
    assert.notEqual(
      response.status,
      503,
      `${asset} is refused by the outage it is part of`,
    );
    assert.equal(response.status, 200, asset);
  }
});

test("the footer line is centred once its navigation is gone", async () => {
  context.settings.set("maintenance_mode", true);

  const { html } = await page("/");
  assert.match(html, /class="page-foot page-foot-bare"/);

  context.settings.set("maintenance_mode", false);

  const open = await page("/");
  assert.match(
    open.html,
    /class="page-foot"/,
    "and the ordinary footer is untouched",
  );
  assert.doesNotMatch(open.html, /page-foot-bare/);
});

test("the page offers no doors that are locked", async () => {
  context.settings.set("maintenance_mode", true);

  const { html } = await page("/");

  assert.doesNotMatch(
    html,
    /href="\/pricing"/,
    "no nav to a page that is down",
  );
  assert.doesNotMatch(html, /href="\/questions"/);
  assert.match(html, /href="\/login"/, "only the one door that works");
});
