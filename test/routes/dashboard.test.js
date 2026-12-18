import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { ROOT_DIR } from "../../lib/root.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { signedInAgent } from "../helpers/auth.js";
import { fileURLToPath } from "node:url";
import { makeStoredRecord } from "../helpers/fixtures.js";
import { createMemoryLogger } from "../../lib/logger.js";

const at = (id) => context.repository.publicIdOf(id);

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-dashboard-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let owner;
let admin;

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

  owner = await signedInAgent(baseUrl, context);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: who ? { Cookie: who.cookie } : {},
  });
  return { status: response.status, html: await response.text() };
}

test("history renders in the dashboard, not in clay", async () => {
  const { html } = await page("/history", owner);

  assert.match(html, /class="[^"]*\brail-item\b/, "the dashboard rail");
  assert.match(html, /\/css\/dashboard\.css/, "and the dashboard stylesheet");
  assert.ok(!/class="[^"]*\brow-well\b/.test(html), "with no clay left on it");
});

test("the review flow is still clay", async () => {
  const { html } = await page("/review", owner);

  assert.match(html, /id="score-card"/, "the clay score card");
  assert.match(html, /\/css\/app\.css/, "and the clay stylesheet");
  assert.ok(!/class="[^"]*\brail-item\b/.test(html), "with no dashboard rail");
});

test("no page uses a class that belongs to the other system", async () => {
  const clay = fs.readFileSync(
    path.join(ROOT_DIR, "public/css/app.css"),
    "utf8",
  );
  const console_ = fs.readFileSync(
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

  const consoleRoutes = [
    "/history",
    "/trash",
    "/prompts",
    "/account/password",
    "/account/credits",
  ];
  const clayRoutes = [
    "/",
    "/review",
    "/redeem",
    "/pricing",
    "/help",
    "/questions",
  ];

  for (const [routes, own, other, name] of [
    [consoleRoutes, console_, clay, "console"],
    [clayRoutes, clay, console_, "clay"],
  ]) {
    for (const route of routes) {
      const { html } = await page(route, route === "/" ? undefined : admin);
      const used = new Set(
        [...html.matchAll(/class="([^"]*)"/g)]
          .flatMap((match) => match[1].split(/\s+/))
          .filter(Boolean),
      );

      const wrong = [...used].filter(
        (token) => !defines(own, token) && defines(other, token),
      );
      assert.deepEqual(
        wrong,
        [],
        `${route} is a ${name} page using ${name === "clay" ? "console" : "clay"} classes: ${wrong.join(", ")}`,
      );
    }
  }
});

test("no page loads both stylesheets", async () => {
  for (const route of ["/", "/history", "/trash"]) {
    const { html } = await page(route, route === "/" ? undefined : admin);
    const sheets = [...html.matchAll(/href="(\/css\/[\w.]+)"/g)].map(
      (match) => match[1],
    );

    assert.equal(sheets.length, 1, `${route} loads ${sheets.join(" and ")}`);
  }
});

test("the rail names where you are", async () => {
  const { html } = await page("/history", owner);
  const item = html.slice(html.indexOf('href="/history"'));

  assert.match(
    item.slice(0, 60),
    /aria-current="page"/,
    "the current page is marked",
  );
});

test("a member is shown no admin links", async () => {
  const forMember = await page("/history", owner);
  const forAdmin = await page("/history", admin);

  assert.ok(!/href="\/admin"/.test(forMember.html), "no door they cannot open");
  assert.match(forAdmin.html, /href="\/admin"/);
});

test("the dashboard loads no client module but the notice dismisser", async () => {
  const allowed = new Set(["/js/notices.js"]);

  for (const route of [
    "/history",
    "/trash",
    "/prompts",
    "/account/password",
    "/account/credits",
    "/admin/settings",
  ]) {
    const { html } = await page(route, admin);
    const loaded = [...html.matchAll(/<script[^>]*\ssrc="(\/js\/[^"]*)"/g)].map(
      (m) => m[1],
    );
    const unexpected = loaded.filter((src) => !allowed.has(src));

    assert.deepEqual(
      unexpected,
      [],
      `${route}: app.js resolves the review page ids at load and would throw here`,
    );
  }
});

test("aria-current is a real attribute, not an escaped string", () => {
  const shells = [
    "views/partials/dashboard-open.ejs",
    "views/partials/shell-open.ejs",
  ];

  for (const shell of shells) {
    const source = fs.readFileSync(path.resolve(root, shell), "utf8");
    const escaped = [...source.matchAll(/<%=[^%]*aria-current/g)];
    assert.deepEqual(
      escaped.map((m) => m[0]),
      [],
      `${shell} escapes an attribute`,
    );
  }
});

test("the signed-out pages are one card, with nothing of the app on them", async () => {
  for (const route of ["/login", "/no/such/page"]) {
    const html = await (await fetch(`${baseUrl}${route}`)).text();

    assert.match(html, /class="[^"]*\bcard\b/, `${route} is one card`);
    assert.ok(
      !/class="[^"]*\brail-item\b/.test(html),
      `${route} has no rail to offer`,
    );
    assert.ok(!/id="credit-balance"/.test(html), `${route} names no balance`);
    assert.ok(!/action="\/logout"/.test(html), `${route} offers no sign-out`);
  }
});

test("the signed-out pages load the clay sheet and no other", async () => {
  for (const route of ["/login", "/signup", "/no/such/page"]) {
    const html = await (await fetch(`${baseUrl}${route}`)).text();
    const sheets = [...html.matchAll(/href="(\/css\/[\w.]+)"/g)].map(
      (match) => match[1],
    );

    assert.deepEqual(sheets, ["/css/app.css"], route);
  }
});

test("clay fonts are preloaded only by the pages that use them", async () => {
  const clay = await (await fetch(`${baseUrl}/login`)).text();
  assert.match(
    clay,
    /rel="preload"[^>]*nunito/,
    "a clay page still preloads them",
  );
  assert.match(clay, /rel="preload"[^>]*baloo/);

  for (const route of ["/history", "/trash", "/admin/settings"]) {
    const { html } = await page(route, admin);
    assert.ok(
      !/rel="preload"[^>]*nunito/.test(html),
      `${route} preloads a font it cannot use`,
    );
    assert.ok(
      !/rel="preload"[^>]*baloo/.test(html),
      `${route} preloads a font it cannot use`,
    );
  }
});
