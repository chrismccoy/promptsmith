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
import { makeStoredRecord } from "../helpers/fixtures.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-shell-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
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

  member = await signedInAgent(baseUrl, context, { credits: 42 });

  for (let n = 0; n < 3; n += 1) {
    context.repository.insertEvaluation(
      `kept ${n}`,
      makeStoredRecord(),
      member.user.id,
    );
  }
  for (let n = 0; n < 2; n += 1) {
    const id = context.repository.insertEvaluation(
      `binned ${n}`,
      makeStoredRecord(),
      member.user.id,
    );
    context.repository.trashEvaluation(id);
  }
  context.prompts.create(member.user.id, { name: "only one", body: "a body" });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function page(route) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { Cookie: member.cookie },
  });
  return response.text();
}

function badgeFor(html, href) {
  const link = new RegExp(
    `<a class="rail-item[^"]*" href="${href}"[\\s\\S]{0,400}?</a>`,
  ).exec(html);
  assert.ok(link, `no rail link for ${href}`);
  const badge = /tabular-nums">(\d+)</.exec(link[0]);
  return badge ? badge[1] : null;
}

test("the rail badges what the account actually holds", async () => {
  const html = await page("/dashboard");

  assert.equal(badgeFor(html, "/history"), "3");
  assert.equal(badgeFor(html, "/trash"), "2");
  assert.equal(badgeFor(html, "/prompts"), "1");
});

test("the balance the rail shows is the ledger balance", async () => {
  const html = await page("/dashboard");

  assert.match(html, /42/, "the granted balance appears on the page");
  assert.equal(context.credits.balance(member.user.id), 42);
});

test("every dashboard page renders the same rail", async () => {
  const routes = [
    "/dashboard",
    "/history",
    "/trash",
    "/prompts",
    "/submit",
    "/account/password",
  ];

  const badges = await Promise.all(
    routes.map(async (route) => {
      const html = await page(route);
      return [route, badgeFor(html, "/history"), badgeFor(html, "/trash")];
    }),
  );

  for (const [route, history, trash] of badges) {
    assert.equal(history, "3", route);
    assert.equal(trash, "2", route);
  }
});

test("a search does not make the badge disagree with the page it is on", async () => {
  const html = await page("/history/search/kept%202");

  assert.equal(
    badgeFor(html, "/history"),
    "3",
    "the rail still counts everything",
  );
  assert.doesNotMatch(html, /binned/, "while the page shows only what matched");
});

test("a zero count shows the link without a number", async () => {
  const fresh = await signedInAgent(baseUrl, context);
  const response = await fetch(`${baseUrl}/dashboard`, {
    headers: { Cookie: fresh.cookie },
  });
  const html = await response.text();

  assert.equal(badgeFor(html, "/history"), null, "nobody wants a zero badge");
  assert.match(html, /href="\/history"/, "but the link is still there");
});
