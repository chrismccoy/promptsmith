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
import { makeStoredRecord } from "./helpers/fixtures.js";
import { createMemoryLogger } from "../lib/logger.js";
import { createMemoryMailer } from "../lib/mailer.js";
import { DatabaseError } from "../lib/errors.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-route-smells-"),
);
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "http://promptsmith.test",
  MIN_PROMPT_CHARS: "20",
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
    mailer: createMemoryMailer(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context, { credits: 5 });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function form(route, who, body) {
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

function page(route, who) {
  return fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: who ? { Cookie: who.cookie } : {},
  });
}

test("the submit form applies MIN_PROMPT_CHARS like the API does", async () => {
  const response = await form("/submit", member, "prompt=too+short");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /\/submissions\//, "nothing was queued");
  assert.equal(
    context.credits.balance(member.user.id),
    5,
    "no credit was reserved",
  );
});

test("a rate-limited submission is answered 429", async () => {
  context.settings.set("rate_limit_max", 1);
  try {
    const someone = await signedInAgent(baseUrl, context, { credits: 0 });
    await form("/submit", someone, "prompt=x");
    const refused = await form("/submit", someone, "prompt=x");
    assert.equal(refused.status, 429);
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("the contact form is hidden while there is no sender address", async () => {
  context.settings.set("mail_enabled", true);
  context.settings.set("mail_operator", "ops@example.com");
  context.settings.set("mail_from", "");
  assert.equal((await page("/contact")).status, 404);
  context.settings.set("mail_from", "noreply@example.com");
  assert.equal((await page("/contact")).status, 200);
});

test("the landing form never shows the JSON API wording", async () => {
  const html = await (await form("/review", null, "")).text();
  assert.doesNotMatch(
    html,
    /Field &#34;prompt&#34;|Field "prompt"|JSON object/,
  );
});

test("per-account totals match the all-accounts totals", () => {
  context.repository.insertEvaluation(
    "one",
    makeStoredRecord(),
    member.user.id,
  );
  assert.deepEqual(
    context.repository.userTotalsFor(member.user.id),
    context.repository.userTotals().get(member.user.id),
  );
  assert.deepEqual(
    context.credits.ledgerTotalsFor(member.user.id),
    context.credits.ledgerTotals().get(member.user.id),
  );
  assert.equal(context.repository.userTotalsFor(987_654), undefined);
  assert.equal(context.credits.ledgerTotalsFor(987_654), undefined);
});

test("an invite to a malformed email is refused", async () => {
  const response = await form(
    "/admin/users",
    admin,
    "email=not-an-email&role=user",
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /valid email/);
});

test("an invite whose mail did not go out says so on the account page", async () => {
  context.settings.set("mail_enabled", false);
  const response = await form(
    "/admin/users",
    admin,
    "email=quiet%40example.com&role=user",
  );
  assert.equal(response.status, 302);
  const location = response.headers.get("location");
  assert.match(location, /\/admin\/users\/\d+\?mail=unsent$/);
  assert.match(
    await (await page(location, admin)).text(),
    /email was not sent/,
  );
});

test("a balance the ledger refuses shows an admin message, not the analysis one", async () => {
  const original = context.credits.adjust;
  context.credits.adjust = () => {
    throw new DatabaseError(
      "an adjustment of -9 would take the balance below zero",
    );
  };
  try {
    const html = await (
      await form(`/admin/users/${member.user.id}/balance`, admin, "target=1")
    ).text();
    assert.doesNotMatch(html, /Could not save your analysis/);
    assert.match(html, /balance could not be set/);
  } finally {
    context.credits.adjust = original;
  }
});

test("a failed gift code edit shows the code being edited", async () => {
  context.giftCodes.create(
    {
      code: "EDITME",
      grant_kind: "credits",
      grant_amount: 5,
      max_redemptions: null,
      expires_at: null,
      disabled_at: null,
    },
    admin.user.id,
  );
  const html = await (
    await form(
      "/admin/gift-codes/EDITME",
      admin,
      "code=OTHER&grant_kind=credits&grant_amount=0",
    )
  ).text();
  assert.match(html, /EDITME/);
  assert.doesNotMatch(html, /value="OTHER"/);
});

test("the investigations list pages instead of stopping at one page", async () => {
  context.settings.set("items_per_page", 5);
  try {
    for (let n = 0; n < 6; n += 1) {
      const subject = await signedInAgent(baseUrl, context);
      context.investigations.open({
        subjectId: subject.user.id,
        openedBy: admin.user.id,
        category: "support",
        note: `note ${n}`,
        hours: 1,
      });
    }
    const first = await (await page("/admin/investigations", admin)).text();
    assert.match(first, /Page 1 of \d+/);
    const second = await page("/admin/investigations?page=2", admin);
    assert.equal(second.status, 200);
  } finally {
    context.settings.set("items_per_page", 20);
  }
});

test("an unknown saved prompt is reported as a prompt, not an analysis", async () => {
  const response = await fetch(`${baseUrl}/api/prompts/nope12345678`, {
    headers: { Cookie: member.cookie },
  });
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /saved prompt/);
});
