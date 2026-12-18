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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-history-"));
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
let stranger;
let newcomer;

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
  stranger = await signedInAgent(baseUrl, context);
  newcomer = await signedInAgent(baseUrl, context);

  for (let i = 1; i <= 25; i += 1) {
    context.repository.insertEvaluation(
      `prompt number ${i}`,
      makeStoredRecord(),
      owner.user.id,
    );
  }
  context.repository.insertEvaluation(
    "a stranger prompt",
    makeStoredRecord(),
    stranger.user.id,
  );
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function history(query, agent) {
  const response = await fetch(`${baseUrl}/history${query}`, {
    redirect: "follow",
    headers: { Cookie: agent.cookie },
  });
  return { status: response.status, html: await response.text() };
}

test("history requires a signed-in user", async () => {
  const response = await fetch(`${baseUrl}/history`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/login?next=%2Fhistory");
});

test("history lists your submissions, newest first, and links each one", async () => {
  const { status, html } = await history("", owner);

  assert.equal(status, 200);
  assert.match(html, /prompt number 25/, "the newest");
  assert.match(html, /href="\/e\/[\w-]+"/, "each row reaches its permalink");

  const first = html.indexOf("prompt number 25");
  const second = html.indexOf("prompt number 24");
  assert.ok(first < second && second !== -1, "newest first");
});

test("history shows nobody else’s work", async () => {
  const { html } = await history("", owner);
  assert.ok(!html.includes("a stranger prompt"), "history is per-owner");
});

test("history pages, and the second page holds the older rows", async () => {
  const firstPage = await history("", owner);
  const secondPage = await history("?page=2", owner);

  assert.ok(
    !/prompt number 1</.test(firstPage.html),
    "the oldest is not on page one",
  );
  assert.match(secondPage.html, /prompt number 1</, "it is on page two");
  assert.match(
    firstPage.html,
    /href="\/history\/page\/2"/,
    "with a way to get there",
  );
});

test("a page beyond the end is empty rather than broken", async () => {
  const { status, html } = await history("?page=99", owner);
  assert.equal(status, 200);
  assert.match(html, /class="[^"]*\bempty\b/);
});

test("a malformed page number falls back to the first page", async () => {
  for (const bad of ["0", "-3", "abc", ""]) {
    const { status, html } = await history(`?page=${bad}`, owner);
    assert.equal(status, 200, `page=${bad}`);
    assert.match(
      html,
      /prompt number 25/,
      `page=${bad} should show the first page`,
    );
  }
});

test("someone with no submissions is told so, not shown a broken list", async () => {
  const { status, html } = await history("", newcomer);
  assert.equal(status, 200);
  assert.match(html, /class="[^"]*\bempty\b/);
  assert.ok(
    !/href="\/history\?page=/.test(html),
    "one empty page needs no pager",
  );
});

test("the history page loads no client modules", async () => {
  const { html } = await history("", owner);
  assert.ok(
    !/<script src="\/js\//.test(html),
    "app.js resolves the review page ids at load and would throw here",
  );
});

async function fetchPage(route, agent) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: agent.cookie },
  });
  return {
    status: response.status,
    location: response.headers.get("location"),
    html: await response.text(),
  };
}

test("the review flow has its own history, in clay", async () => {
  const { status, html } = await fetchPage("/review/history", owner);

  assert.equal(status, 200);
  assert.match(html, /\/css\/app\.css/, "clay, not the dashboard sheet");
  assert.ok(!/rail-item/.test(html), "and it wears the clay rail");
  assert.match(html, /Your evaluations/);
});

test("the clay rail points at the clay history", async () => {
  const { html } = await fetchPage("/review", owner);

  assert.match(html, /class="nav-item" href="\/review\/history"/);
  assert.ok(
    !/class="nav-item" href="\/history"/.test(html),
    "not the dashboard one",
  );
});

test("the clay history lists your own work and nobody else's", async () => {
  const { html } = await fetchPage("/review/history", owner);

  assert.match(html, /prompt number 25/, "the newest is on the first page");
  assert.ok(!html.includes("a stranger prompt"), "and a stranger's is not");
});

test("deleting from the clay history comes back to it", async () => {
  const listed = await fetchPage("/review/history", owner);
  const id = listed.html.match(/href="\/e\/([A-Za-z0-9_-]{12})"/)?.[1];
  assert.ok(id, "a row to delete");

  const response = await fetch(`${baseUrl}/e/${id}/delete`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: owner.cookie,
    },
    body: new URLSearchParams({ from: "review", confirm: "yes" }).toString(),
  });
  assert.equal(response.headers.get("location"), "/review/history");

  const other = listed.html
    .match(/href="\/e\/([A-Za-z0-9_-]{12})"/g)?.[1]
    ?.match(/([A-Za-z0-9_-]{12})/)?.[1];
  if (other) {
    const back = await fetch(`${baseUrl}/e/${other}/delete`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: owner.cookie,
      },
      body: new URLSearchParams({ confirm: "yes" }).toString(),
    });
    assert.equal(back.headers.get("location"), "/history");
  }
});

test("the clay rail offers a dashboard to everyone, and the right one", async () => {
  const labelFor = (html, href) => {
    const at = html.indexOf(`href="${href}"`);
    const opened = html.indexOf(">", at) + 1;
    return html
      .slice(opened, html.indexOf("</a>", opened))
      .replace(/<[^>]*>/g, "")
      .trim();
  };

  const member = await fetchPage("/review", owner);
  assert.equal(labelFor(member.html, "/dashboard"), "Dashboard");
  assert.ok(
    !member.html.includes('href="/admin"'),
    "and no door a member cannot open",
  );

  const operator = await signedInAgent(baseUrl, context, { role: "admin" });
  const boss = await fetchPage("/review", operator);
  assert.equal(labelFor(boss.html, "/dashboard"), "Dashboard");
});

test("a report opens in its own tab from the dashboard listings", async () => {
  for (const route of ["/history", "/dashboard"]) {
    const { html } = await fetchPage(route, owner);
    const links = [
      ...html.matchAll(/<a[^>]*href="\/e\/[A-Za-z0-9_-]+"[^>]*>/g),
    ].map((m) => m[0]);

    assert.ok(links.length > 0, `${route} lists reports`);
    for (const link of links) {
      assert.match(link, /target="_blank"/, `${route}: ${link}`);
      assert.match(link, /rel="noopener"/, `${route}: ${link}`);
    }
  }
});

test("the clay history keeps its links in the same tab", async () => {
  const { html } = await fetchPage("/review/history", owner);
  const links = [
    ...html.matchAll(/<a[^>]*href="\/e\/[A-Za-z0-9_-]+"[^>]*>/g),
  ].map((m) => m[0]);

  assert.ok(links.length > 0);
  for (const link of links) assert.ok(!link.includes("target="), link);
});

test("the clay history page carries the account average for its rail", async () => {
  const { status, html } = await fetchPage("/review/history", owner);

  assert.equal(status, 200);
  assert.match(html, /data-rail-count="\d+"/);
  assert.match(
    html,
    /data-rail-score="\d/,
    "a score, because this account has evaluations",
  );
  assert.match(html, /data-rail-tier="[A-Za-z]+"/);
  assert.match(html, /data-rail-grade="[A-F]"/);
});

test("an account with nothing evaluated carries a count of zero and no score", async () => {
  const { html } = await fetchPage("/review/history", newcomer);

  assert.match(html, /data-rail-count="0"/);
  assert.match(html, /data-rail-score=""/);
});

test("the clay history page loads the rail script and not the editor", async () => {
  const { html } = await fetchPage("/review/history", owner);

  assert.match(html, /<script type="module" src="\/js\/score-rail\.js">/);
  assert.ok(
    !/src="\/js\/app\.js"/.test(html),
    "app.js resolves editor ids and would throw here",
  );
});

test("the editor gets the editor client, and not the rail one", async () => {
  const { html } = await fetchPage("/review", owner);

  assert.match(html, /src="\/js\/app\.js"/);
  assert.ok(
    !/score-rail\.js/.test(html),
    "app.js already owns the same card here",
  );
});
