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
  path.join(os.tmpdir(), "promptsmith-gift-routes-"),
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

function seedCode(overrides = {}) {
  return context.giftCodes.create(
    {
      code: "LAUNCH50",
      grant_kind: "credits",
      grant_amount: 50,
      max_redemptions: null,
      expires_at: null,
      disabled_at: null,
      ...overrides,
    },
    agent.user.id,
  );
}

async function redeem(code, who = agent) {
  const response = await fetch(`${baseUrl}/redeem`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams({ code }).toString(),
  });
  return { status: response.status, html: await response.text() };
}

test("both pages require a session", async () => {
  for (const route of ["/redeem", "/account/credits"]) {
    const response = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
    await response.body?.cancel();
    assert.equal(response.status, 302, route);
    assert.match(response.headers.get("location"), /^\/login\?next=/);
  }
});

test("the redeem page carries nothing that belongs to the editor", async () => {
  const response = await fetch(`${baseUrl}/redeem`, {
    headers: { Cookie: agent.cookie },
  });
  const html = await response.text();

  assert.ok(
    !html.includes("/js/app.js"),
    "app.js demands elements this page has no reason to carry",
  );
  assert.ok(
    html.includes("/js/score-rail.js"),
    "and the rail is filled by its own",
  );
  assert.ok(
    !html.includes("read as inert data"),
    "and the note about pasted text is about a prompt nobody is pasting here",
  );
});

test("redeeming grants the credits and says so", async () => {
  seedCode();
  const before = context.credits.balance(agent.user.id);

  const { status, html } = await redeem("LAUNCH50");

  assert.equal(status, 200);
  assert.match(html, /50/, "the amount granted");
  assert.equal(context.credits.balance(agent.user.id), before + 50);
});

test("a code is matched however it was typed", async () => {
  seedCode({ code: "CASEFOLD" });
  const before = context.credits.balance(agent.user.id);

  await redeem("  casefold ");
  assert.equal(context.credits.balance(agent.user.id), before + 50);
});

test("unknown, expired, disabled and exhausted read identically", async () => {
  seedCode({ code: "PASTIT", expires_at: "2000-01-01 00:00:00" });
  seedCode({ code: "SWITCHEDOFF", disabled_at: "2000-01-01 00:00:00" });
  seedCode({ code: "ALLGONE", max_redemptions: 1 });
  const other = await signedInAgent(baseUrl, context);
  await redeem("ALLGONE", other);

  const answers = [];
  for (const code of ["NOSUCHTHING", "PASTIT", "SWITCHEDOFF", "ALLGONE"]) {
    answers.push(await redeem(code));
  }

  for (const answer of answers) assert.equal(answer.status, 200);
  assert.equal(
    new Set(answers.map((a) => a.html)).size,
    1,
    "four reasons, one answer - anything else tells a guesser which codes are real",
  );
});

test("redeeming twice tells you it was you", async () => {
  seedCode({ code: "ONLYONCE" });
  await redeem("ONLYONCE");
  const { html } = await redeem("ONLYONCE");

  assert.match(
    html,
    /already/i,
    "a fact about your own history, so it is safe to say",
  );
});

test("guesses are rate limited", async () => {
  const fresh = await signedInAgent(baseUrl, context);
  let refused = 0;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const { status } = await redeem(`GUESS${attempt}`, fresh);
    if (status === 429) refused += 1;
  }
  assert.ok(refused > 0, "a code you can say out loud can be guessed");
});

test("the credits page shows the balance and where it went", async () => {
  seedCode({ code: "SHOWME" });
  await redeem("SHOWME");

  const response = await fetch(`${baseUrl}/account/credits`, {
    headers: { Cookie: agent.cookie },
  });
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /gift/i, "the ledger entry is shown, not just the total");
  assert.match(html, /name="code"/, "and the form is here too");
});

test("both account pages link to each other", async () => {
  for (const route of ["/account/password", "/account/credits"]) {
    const html = await (
      await fetch(`${baseUrl}${route}`, { headers: { Cookie: agent.cookie } })
    ).text();
    assert.match(
      html,
      /href="\/account\/password"/,
      `${route} links to password`,
    );
    assert.match(
      html,
      /href="\/account\/credits"/,
      `${route} links to credits`,
    );
  }
});

test("a refusal takes itself away; a success stays put", async () => {
  seedCode({ code: "STAYSPUT" });
  const who = await signedInAgent(baseUrl, context);

  const refused = await redeem("NOSUCHCODE", who);
  assert.match(
    refused.html,
    /data-dismiss-after="\d+"/,
    "the warning asks to be dismissed",
  );
  assert.match(
    refused.html,
    /\/js\/notices\.js/,
    "and the page loads what dismisses it",
  );

  const accepted = await redeem("STAYSPUT", who);
  const noticeLine = accepted.html
    .split("\n")
    .find((line) => /fam-green|notice-ok/.test(line));
  assert.ok(noticeLine, "the success is shown");
  assert.ok(
    !noticeLine.includes("data-dismiss-after"),
    "and is not on a timer",
  );
});

test("the dashboard credits page dismisses its warnings too", async () => {
  const response = await fetch(`${baseUrl}/redeem`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: agent.cookie,
    },
    body: new URLSearchParams({
      code: "NOSUCHCODE",
      from: "dashboard",
    }).toString(),
  });
  const html = await response.text();

  assert.match(html, /data-dismiss-after="\d+"/);
  assert.match(html, /\/js\/notices\.js/);
});

test("the redeem page carries the same rail figures", async () => {
  const response = await fetch(`${baseUrl}/redeem`, {
    headers: { Cookie: agent.cookie },
  });
  const html = await response.text();

  assert.match(html, /data-rail-count="\d+"/);
});
