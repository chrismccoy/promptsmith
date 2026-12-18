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
  path.join(os.tmpdir(), "promptsmith-admin-gift-"),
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

async function submit(route, overrides = {}, who = admin) {
  const fields = {
    code: "LAUNCH50",
    grant_kind: "credits",
    grant_amount: "50",
    max_redemptions: "",
    expires_at: "",
    enabled: "on",
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) delete fields[key];
  }

  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: response.status, html: await response.text() };
}

function get(route, who = admin) {
  return fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: who.cookie },
  });
}

test("an ordinary member gets a 404, not a refusal", async () => {
  for (const route of ["/admin/gift-codes", "/admin/gift-codes/new"]) {
    const response = await get(route, member);
    await response.body?.cancel();
    assert.equal(response.status, 404, route);
  }
  assert.equal((await submit("/admin/gift-codes", {}, member)).status, 404);
});

test("creating a code stores it, normalised", async () => {
  const { status } = await submit("/admin/gift-codes", { code: " launch-x " });
  assert.equal(status, 302);
  assert.ok(context.giftCodes.findByCode("LAUNCH-X"));
});

test("a duplicate code is refused with a message, not a stack trace", async () => {
  await submit("/admin/gift-codes", { code: "TWICE" });
  const { status, html } = await submit("/admin/gift-codes", { code: "TWICE" });

  assert.equal(status, 200);
  assert.match(html, /already/i);
});

test("the list shows each code and how many accounts used it", async () => {
  await submit("/admin/gift-codes", { code: "LISTED", grant_amount: "7" });
  const id = context.giftCodes.findByCode("LISTED").id;
  context.giftCodes.recordRedemption(id, member.user.id, null);

  const html = await (await get("/admin/gift-codes")).text();

  assert.match(html, /LISTED/);
  assert.match(html, /7 credits/);
});

test("a code page names who redeemed it", async () => {
  await submit("/admin/gift-codes", { code: "WHOUSED" });
  const id = context.giftCodes.findByCode("WHOUSED").id;
  context.giftCodes.recordRedemption(id, member.user.id, null);

  const html = await (await get("/admin/gift-codes/WHOUSED")).text();
  assert.match(html, new RegExp(member.user.email));
});

test("editing changes the terms and never the code", async () => {
  await submit("/admin/gift-codes", { code: "EDITME", grant_amount: "5" });
  await submit("/admin/gift-codes/EDITME", {
    code: "IGNORED",
    grant_amount: "99",
  });

  assert.equal(context.giftCodes.findByCode("EDITME").grant_amount, 99);
  assert.equal(
    context.giftCodes.findByCode("IGNORED"),
    null,
    "the code text is not editable",
  );
});

test("an unchecked toggle switches a code off", async () => {
  await submit("/admin/gift-codes", { code: "TOGGLED" });
  await submit("/admin/gift-codes/TOGGLED", { enabled: undefined });

  assert.ok(context.giftCodes.findByCode("TOGGLED").disabled_at);
});

test("a used code cannot be deleted; an unused one can", async () => {
  await submit("/admin/gift-codes", { code: "UNUSED" });
  await submit("/admin/gift-codes/UNUSED/delete", { confirm: "yes" });
  assert.equal(context.giftCodes.findByCode("UNUSED"), null);

  await submit("/admin/gift-codes", { code: "WASUSED" });
  const id = context.giftCodes.findByCode("WASUSED").id;
  context.giftCodes.recordRedemption(id, member.user.id, null);
  const { html } = await submit("/admin/gift-codes/WASUSED/delete", {
    confirm: "yes",
  });

  assert.ok(
    context.giftCodes.findByCode("WASUSED"),
    "who used it is worth more than tidiness",
  );
  assert.match(html, /switch it off/i, "and it says what to do instead");
});

test("an unknown code answers 404 wherever it is asked for", async () => {
  for (const route of [
    "/admin/gift-codes/NOSUCHCODE",
    "/admin/gift-codes/NOSUCHCODE/edit",
    "/admin/gift-codes/NOSUCHCODE/delete",
  ]) {
    const response = await get(route);
    await response.body?.cancel();
    assert.equal(response.status, 404, route);
  }
});
