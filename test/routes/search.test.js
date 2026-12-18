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
import { gradeEvaluation } from "../../domain/grading.js";
import { createMemoryLogger } from "../../lib/logger.js";

const at = (id) => context.repository.publicIdOf(id);

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-search-routes-"),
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
let owner;
let stranger;
let pager;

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
  pager = await signedInAgent(baseUrl, context);

  seed(owner, "You are a support agent handling refunds", 9.2);
  seed(owner, "You are a triage bot for incident reports", 7.4);
  seed(owner, "Summarise the contract", 4.1);
  seed(owner, "Another prompt about coverage", 8.0);
  seed(stranger, "A stranger triage prompt", 9.0);

  for (let i = 1; i <= 7; i += 1)
    seed(owner, `A paginated marker prompt ${i}`, 8.0);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function seed(who, prompt, score = 8.4) {
  const base = makeStoredRecord();
  return context.repository.insertEvaluation(
    prompt,
    { ...base, overall: gradeEvaluation({ ...base.overall, score }) },
    who.user.id,
  );
}

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "follow",
    headers: { Cookie: who.cookie },
  });
  return {
    status: response.status,
    url: response.url,
    html: await response.text(),
  };
}

async function act(route, who, fields = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
  await response.body?.cancel();
  return response;
}

test("searching narrows the listing", async () => {
  const { html } = await page("/history?q=triage", owner);

  assert.match(html, /triage/, "the match");
  assert.ok(!html.includes("Summarise the contract"), "and nothing else");
});

test("the box keeps what was typed", async () => {
  const { html } = await page("/history?q=triage", owner);
  assert.match(html, /name="q"[^>]*value="triage"/);
});

test("a search that matches nothing says so, and offers a way back", async () => {
  const { html } = await page("/history?q=zzzznothing", owner);

  assert.match(
    html,
    /No evaluations match/i,
    'not the blank "nothing evaluated yet"',
  );
  assert.match(html, /Clear the search/i, "a way to clear it");
});

test("an empty search is not a search", async () => {
  const all = await page("/history", owner);
  const blank = await page("/history?q=", owner);

  assert.equal(
    [...blank.html.matchAll(/href="\/e\/[\w-]+"/g)].length,
    [...all.html.matchAll(/href="\/e\/[\w-]+"/g)].length,
    "an empty box shows everything, not nothing",
  );
});

test("a search survives paging", async () => {
  context.settings.set("items_per_page", 5, null);
  try {
    const { html } = await page("/history?q=marker", owner);
    const next = html.match(/href="(\/history\/[^"]*page\/2)"/)?.[1];

    assert.ok(next, "there is a next link");
    assert.match(next, /search\/marker/, "and it still carries the search");
  } finally {
    context.settings.set("items_per_page", 20, null);
  }
});

test("page two of a search holds only matches, and counts only matches", async () => {
  context.settings.set("items_per_page", 5, null);
  try {
    const second = await page("/history?q=marker&page=2", owner);

    assert.ok(
      !second.html.includes("Summarise the contract"),
      "still filtered",
    );
    assert.match(second.html, /Page 2 of 2/);
    assert.equal(
      [...second.html.matchAll(/href="\/e\/[\w-]+"/g)].length,
      2,
      "the remaining two",
    );
  } finally {
    context.settings.set("items_per_page", 20, null);
  }
});

test("a grade filter narrows, and composes with a level", async () => {
  const graded = await page("/history?grade=A", owner);
  assert.match(graded.html, /support agent/, "the 9.2");
  assert.ok(!graded.html.includes("Summarise"), "and nothing else");

  const both = await page("/history?tier=Expert&grade=C", owner);
  assert.match(
    both.html,
    /No evaluations match/i,
    "nothing is both, and the page says so",
  );
});

test("a level filter cuts differently from a grade", async () => {
  const advanced = await page("/history?tier=Advanced", owner);

  assert.match(advanced.html, /triage/);
  assert.match(advanced.html, /coverage/);
  assert.ok(
    !advanced.html.includes("support agent"),
    "the 9.2 is Expert, not Advanced",
  );
});

test("a filter outside its scale is ignored rather than refused", async () => {
  for (const query of ["grade=Z", "tier=Wizard", "grade=Z&tier=Wizard"]) {
    const { status, html } = await page(`/history?${query}`, owner);

    assert.equal(status, 200, query);
    assert.match(
      html,
      /triage/,
      `${query}: a nonsense filter shows everything, not nothing`,
    );
  }
});

test("a level is matched however it was capitalised", async () => {
  const { html } = await page("/history?tier=advanced", owner);
  assert.ok(
    !/No evaluations match/i.test(html),
    "a hand-typed URL should still work",
  );
});

test("the trash searches its own contents", async () => {
  const id = seed(owner, "a deleted triage prompt");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  assert.match(
    (await page("/trash?q=triage", owner)).html,
    /a deleted triage prompt/,
  );
  assert.ok(
    !(await page("/history?q=triage", owner)).html.includes(
      "a deleted triage prompt",
    ),
  );
});

test("a search does not let you see anyone else’s", async () => {
  const { html } = await page("/history?q=triage", owner);
  assert.ok(!html.includes("A stranger triage prompt"));
});

test("a search that finds nothing in an empty trash still says which empty", async () => {
  const empty = await page("/trash", pager);
  assert.match(
    empty.html,
    /Nothing deleted/i,
    "a new account is told there is nothing",
  );

  const searched = await page("/trash?q=zzzz", owner);
  assert.match(
    searched.html,
    /No deleted evaluations match/i,
    "a typo is told it is a typo",
  );
});

test("a search has an address of its own, and a nonsense one is refused", async () => {
  const asked = await fetch(`${baseUrl}/history?q=marker&grade=B&page=2`, {
    redirect: "manual",
    headers: { Cookie: owner.cookie },
  });
  await asked.body?.cancel();

  assert.equal(asked.status, 302);
  assert.equal(
    asked.headers.get("location"),
    "/history/search/marker/grade/B/page/2",
  );

  const landed = await page("/history/search/marker", owner);
  assert.equal(landed.status, 200);
  assert.match(landed.html, /marker/);

  for (const bad of [
    "/history/nonsense/1",
    "/history/search",
    "/history/grade/B/grade/C",
  ]) {
    assert.equal((await page(bad, owner)).status, 404, bad);
  }
});
