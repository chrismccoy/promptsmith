import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { contentDefaults } from "../../domain/content/index.js";
import { createContentRepository } from "../../db/content.repository.js";
import { openDatabase } from "../../db/database.js";
import { signedInAgent } from "../helpers/auth.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

import { fileURLToPath } from "node:url";
import { createMemoryLogger } from "../../lib/logger.js";

const at = (id) => context.repository.publicIdOf(id);

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-pages-"));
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

function get(route, cookie = agent.cookie) {
  return fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });
}

test("the submit page requires a signed-in user", async () => {
  const response = await fetch(`${baseUrl}/review`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/login?next=%2Freview");
});

test("and the front page does not", async () => {
  const response = await fetch(`${baseUrl}/`, { redirect: "manual" });
  await response.body?.cancel();
  assert.equal(response.status, 200);
});

test("the submit page carries the editor and the app shell", async () => {
  const html = await (await get("/review")).text();

  assert.match(html, /id="prompt-input"/, "the editor");
  assert.match(html, /id="score-card"/, "the sidebar score card");
  assert.match(html, /id="nav"/, "the section navigation");
  assert.match(html, /id="dimension-cards"/, "the what-gets-scored list");
});

test("the submit page loads the client as one module", async () => {
  const html = await (await get("/review")).text();
  const scripts = [...html.matchAll(/<script([^>]*)src="\/js\/([\w-]+)\.js"/g)];

  const modules = scripts.filter((script) => /type="module"/.test(script[1]));

  assert.equal(
    modules.length,
    1,
    "the browser resolves the imports; the markup lists one file",
  );
  assert.equal(modules[0][2], "app");
  assert.deepEqual(
    scripts.map((script) => script[2]).sort(),
    ["app", "page"],
    "and the enhancement",
  );
});

test("every element the client demands exists on every page that loads it", async () => {
  const source = fs.readFileSync(
    path.join(root, "public/js/elements.js"),
    "utf8",
  );
  const required = [...source.matchAll(/mustGet\('([\w-]+)'\)/g)].map(
    (m) => m[1],
  );
  assert.ok(required.length > 10, "the registry should have been found");

  const id = context.repository.insertEvaluation(
    "a prompt to render",
    makeStoredRecord(),
    agent.user.id,
  );
  const token = context.repository.shareEvaluation(id);

  const pages = [
    ["/", await (await get("/review")).text()],
    [`/e/${at(id)}`, await (await get(`/e/${at(id)}`)).text()],
    [`/s/${token}`, await (await fetch(`${baseUrl}/s/${token}`)).text()],
  ];

  for (const [route, html] of pages) {
    if (!html.includes("/js/app.js")) continue;
    for (const elementId of required) {
      assert.ok(
        html.includes(`id="${elementId}"`),
        `${route} loads app.js but has no #${elementId}, so the client throws at load`,
      );
    }
  }
});

test("a shared page does not rewrite its visitor’s address bar", () => {
  const source = fs.readFileSync(
    path.join(root, "public/js/editor.js"),
    "utf8",
  );
  const calls = [...source.matchAll(/renderResults\(([^;]*?)\);/g)].map(
    (m) => m[1],
  );

  assert.equal(
    calls.length,
    2,
    "a live analysis, and an embedded record at boot",
  );
  assert.equal(
    calls.filter((call) => call.includes("adoptUrl: true")).length,
    1,
    "exactly one call adopts the URL, and it is the one that just produced the record",
  );
});

test("every script the page references is actually served", async () => {
  const html = await (await get("/review")).text();

  for (const [, src] of html.matchAll(/<script[^>]*src="([^"]+)"/g)) {
    assert.equal(
      (await fetch(`${baseUrl}${src}`)).status,
      200,
      `${src} is referenced but missing`,
    );
  }
});

test("the signed-in user is named on the page", async () => {
  const html = await (await get("/review")).text();
  assert.match(
    html,
    new RegExp(agent.user.email),
    "you should be able to see who you are",
  );
  assert.match(html, /action="\/logout"/, "and how to leave");
});

test("a result page renders the stored evaluation, embedded for the client", async () => {
  const id = context.repository.insertEvaluation(
    "a stored prompt",
    makeStoredRecord(),
    agent.user.id,
  );

  const html = await (await get(`/e/${at(id)}`)).text();

  assert.match(html, /id="evaluation"/, "the embedded record");
  assert.match(html, /application\/json/);
  assert.match(html, /a stored prompt/, "the prompt it was made from");
  assert.match(
    html,
    /id="results-state"/,
    "the containers the client renders into",
  );
});

test("a result page refuses someone else, as a 404", async () => {
  const id = context.repository.insertEvaluation(
    "private",
    makeStoredRecord(),
    agent.user.id,
  );
  const other = await signedInAgent(baseUrl, context);

  const response = await get(`/e/${at(id)}`, other.cookie);
  assert.equal(response.status, 404, "a 403 would confirm the analysis exists");
});

test("an admin may read anyone", async () => {
  const id = context.repository.insertEvaluation(
    "private",
    makeStoredRecord(),
    agent.user.id,
  );
  const admin = await signedInAgent(baseUrl, context, { role: "admin" });

  assert.equal((await get(`/e/${at(id)}`, admin.cookie)).status, 200);
});

test("an unknown or malformed id is a 404", async () => {
  for (const bad of ["9999999", "abc", "-1"]) {
    assert.equal((await get(`/e/${bad}`)).status, 404, `id "${bad}"`);
  }
});

test("a result page requires a signed-in user", async () => {
  const id = context.repository.insertEvaluation(
    "private",
    makeStoredRecord(),
    agent.user.id,
  );
  const response = await fetch(`${baseUrl}/e/${at(id)}`, {
    redirect: "manual",
  });
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /^\/login\?next=/);
});

test("a prompt containing a closing script tag does not break the page", async () => {
  const hostile = "before </script><script>window.pwned=1</script> after";
  const id = context.repository.insertEvaluation(
    hostile,
    makeStoredRecord(),
    agent.user.id,
  );

  const html = await (await get(`/e/${at(id)}`)).text();

  assert.ok(
    !html.includes("</script><script>window.pwned"),
    "the tag must not close the block",
  );
  assert.match(html, /\\u003c\/script>/, "it is escaped instead");
});

test("the sidebar shows what you have left", async () => {
  context.credits.grant(agent.user.id, 7, "admin_grant");
  const html = await (await get("/review")).text();

  assert.match(
    html,
    /id="credit-balance"[^>]*>\s*7\s*</,
    "the balance is on the page",
  );
});

test("an empty balance says so, and the button says why", async () => {
  const broke = await signedInAgent(baseUrl, context);
  const html = await (await get("/review", broke.cookie)).text();

  assert.match(html, /id="credit-balance"[^>]*>\s*0\s*</);
  assert.match(
    html,
    /id="analyze-btn"[^>]*\bdisabled\b/,
    "no point letting them write a prompt",
  );
  assert.match(html, /out of credits/i);
});

test("the balance is not dressed as a verdict", async () => {
  const html = await (await get("/review")).text();
  const badge = html.match(/<[^>]*id="credit-balance"[^>]*>/)[0];

  assert.ok(
    !/fam-green|fam-coral/.test(badge),
    `balance badge must be neutral: ${badge}`,
  );
});

test("the history page carries the balance too", async () => {
  const html = await (await get("/history")).text();
  assert.match(
    html,
    /id="credit-balance"/,
    "every shell shows it, or it is not a shell feature",
  );
});

test("a result page offers the ways out", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const html = await (await get(`/e/${at(id)}`)).text();

  assert.match(html, /id="share-card"/, "somewhere to share from");
  assert.match(html, /id="download-json"/);
  assert.match(html, /id="download-md"/);
  assert.match(html, /id="print-btn"/);
});

test("the share control warns that the prompt goes with it", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const html = await (await get(`/e/${at(id)}`)).text();

  assert.match(
    html,
    /anyone who has it[\s\S]{0,240}prompt/i,
    "sharing a scorecard shares the prompt that earned it, and the page must say so",
  );
});

test("a shared page offers no way to share it further", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const token = context.repository.shareEvaluation(id);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.ok(!/id="share-card"/.test(html), "a recipient is not the owner");
});

test("a result page offers a way to delete it", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const html = await (await get(`/e/${at(id)}`)).text();

  assert.match(html, /id="delete-form"/);
  assert.match(html, /id="delete-btn"/);
});

test("a shared page offers no way to delete it", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const token = context.repository.shareEvaluation(id);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.ok(!/id="delete-form"/.test(html), "a recipient is not the owner");
});

test("revising your own review prefills the editor with its prompt", async () => {
  const id = context.repository.insertEvaluation(
    "a distinctive prompt to revise",
    makeStoredRecord(),
    agent.user.id,
  );

  const html = await (await get(`/review?revise=${at(id)}`)).text();
  assert.match(
    html,
    /a distinctive prompt to revise/,
    "the prompt is in the editor",
  );
});

test("a revise parameter aimed at the front page does not reach the editor", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt that should not survive the redirect",
    makeStoredRecord(),
    agent.user.id,
  );

  const bounced = await get(`/?revise=${at(id)}`);
  await bounced.body?.cancel();

  assert.equal(bounced.status, 302);
  assert.equal(
    bounced.headers.get("location"),
    "/review",
    "the parameter is gone by here",
  );
});

test("revising something that is not yours is a 404, exactly like a missing id", async () => {
  const stranger = await signedInAgent(baseUrl, context);
  const theirs = context.repository.insertEvaluation(
    "theirs",
    makeStoredRecord(),
    stranger.user.id,
  );

  const notYours = await get(`/review?revise=${theirs}`);
  const missing = await get("/review?revise=999999");
  const nonsense = await get("/review?revise=banana");

  assert.equal(notYours.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(nonsense.status, 404);
  assert.equal(
    await notYours.text(),
    await missing.text(),
    "the two answers must be indistinguishable, or the parameter reports what exists",
  );
});

test("an admin may read a member’s review and still may not chain onto it", async () => {
  const boss = await signedInAgent(baseUrl, context, { role: "admin" });
  const theirs = context.repository.insertEvaluation(
    "theirs",
    makeStoredRecord(),
    agent.user.id,
  );

  assert.equal(
    (await get(`/e/${at(theirs)}`, boss.cookie)).status,
    200,
    "an admin can read it",
  );
  assert.equal(
    (await get(`/review?revise=${theirs}`, boss.cookie)).status,
    404,
    "and cannot start a chain on it",
  );
});

test("a trashed review cannot be revised", async () => {
  const id = context.repository.insertEvaluation(
    "to be trashed",
    makeStoredRecord(),
    agent.user.id,
  );
  context.repository.trashEvaluation(id);

  assert.equal((await get(`/review?revise=${id}`)).status, 404);
});

test("a result page offers to revise the review it is showing", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const html = await (await get(`/e/${at(id)}`)).text();

  assert.match(html, /id="revise-btn"/, "the control is in the actions row");
});

test("a shared page offers no way to revise", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const token = context.repository.shareEvaluation(id);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.ok(
    !html.includes('id="revise-btn"'),
    "revising is an owner’s act, and the chain is theirs",
  );
});

function seedReview(prompt, score, parent = null) {
  const base = makeStoredRecord();
  return context.repository.insertEvaluation(
    prompt,
    { ...base, overall: { ...base.overall, score } },
    agent.user.id,
    null,
    parent,
  );
}

test("a lone review shows no panel at all", async () => {
  const id = seedReview("alone", 8);
  const html = await (await get(`/e/${at(id)}`)).text();

  assert.ok(!html.includes('id="revisions"'), "silence, not an empty state");
});

test("a revision states the movement since the version before it", async () => {
  const v1 = seedReview("v1", 8.4);
  const v2 = seedReview("v2", 9.1, v1);

  const html = await (await get(`/e/${at(v2)}`)).text();
  assert.match(html, /id="revisions"/);
  assert.match(html, /\+0\.7/, "the difference is stated as a number");
  assert.match(
    html,
    /better/i,
    "and in a word, because colour alone is not a verdict",
  );
});

test("a regression says worse, not a smaller improvement", async () => {
  const v1 = seedReview("v1", 9);
  const v2 = seedReview("v2", 7.5, v1);

  const html = await (await get(`/e/${at(v2)}`)).text();
  assert.match(html, /worse/i);
  assert.match(html, /-1\.5/);
});

test("the version line runs oldest first and marks where you are", async () => {
  const v1 = seedReview("v1", 7);
  const v2 = seedReview("v2", 8, v1);
  const v3 = seedReview("v3", 9, v2);

  const html = await (await get(`/e/${at(v3)}`)).text();
  const order = [`/e/${at(v1)}`, `/e/${at(v2)}`].map((href) =>
    html.indexOf(href),
  );

  assert.ok(order[0] > -1 && order[1] > order[0], "v1 appears before v2");
  assert.ok(
    !html.includes(`href="/e/${at(v3)}"`),
    "the version you are on is marked, not linked",
  );
});

test("a trashed version stays in the line, unlinked and named as deleted", async () => {
  const v1 = seedReview("v1", 7);
  const v2 = seedReview("v2", 8, v1);
  context.repository.trashEvaluation(v1);

  const html = await (await get(`/e/${at(v2)}`)).text();
  assert.match(
    html,
    /deleted/i,
    "the line says what happened rather than renumbering",
  );
  assert.ok(
    !html.includes(`href="/e/${at(v1)}"`),
    "and does not offer a door that answers 404",
  );
});

test("purging a version leaves its child an ordinary review, with no chain", async () => {
  const v1 = seedReview("v1", 7);
  const v2 = seedReview("v2", 8, v1);
  context.repository.trashEvaluation(v1);
  context.repository.purgeEvaluation(v1);

  const html = await (await get(`/e/${at(v2)}`)).text();
  assert.ok(!html.includes('id="revisions"'), "no chain, and so no panel");
});

test("a review with two revisions names both", async () => {
  const v1 = seedReview("v1", 7);
  const a = seedReview("branch a", 8, v1);
  const b = seedReview("branch b", 6, v1);

  const html = await (await get(`/e/${at(v1)}`)).text();
  assert.match(html, new RegExp(`/e/${at(a)}`));
  assert.match(html, new RegExp(`/e/${at(b)}`));
});

test("a shared page shows no chain, whatever the review is part of", async () => {
  const v1 = seedReview("v1", 7);
  const v2 = seedReview("v2", 8, v1);
  const token = context.repository.shareEvaluation(v2);

  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();
  assert.ok(
    !html.includes('id="revisions"'),
    "one link must not expose the whole thread",
  );
});

test("a review is reachable by its slug, and not by its integer id", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const { public_id: slug } = context.repository.findEvaluation(id);

  assert.ok(
    slug && slug.length >= 8,
    `a slug should have been minted; got ${slug}`,
  );
  assert.equal((await get(`/e/${slug}`)).status, 200);
  assert.equal(
    (await get(`/e/${id}`)).status,
    404,
    "the integer key is internal; a URL carrying one names nothing",
  );
});

test("two reviews never share a slug", () => {
  const first = context.repository.insertEvaluation(
    "one",
    makeStoredRecord(),
    agent.user.id,
  );
  const second = context.repository.insertEvaluation(
    "two",
    makeStoredRecord(),
    agent.user.id,
  );

  assert.notEqual(
    context.repository.findEvaluation(first).public_id,
    context.repository.findEvaluation(second).public_id,
  );
});

test("an unknown slug and someone else’s answer identically", async () => {
  const stranger = await signedInAgent(baseUrl, context);
  const theirs = context.repository.insertEvaluation(
    "theirs",
    makeStoredRecord(),
    stranger.user.id,
  );
  const theirSlug = context.repository.findEvaluation(theirs).public_id;

  const notYours = await get(`/e/${theirSlug}`);
  const missing = await get("/e/aaaaaaaaaaaa");

  assert.equal(notYours.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(await notYours.text(), await missing.text());
});

test("the submit page offers your saved prompts, by name and never by body", async () => {
  context.prompts.create(agent.user.id, {
    name: "Support agent",
    body: "a secret body",
  });
  const html = await (await get("/review")).text();

  assert.match(html, /id="saved-prompts"/);
  assert.match(html, /Support agent/, "the name is in the select");
  assert.ok(
    !html.includes("a secret body"),
    "the bodies are fetched, not embedded",
  );
});

test("an account with nothing saved sees no select at all", async () => {
  const fresh = await signedInAgent(baseUrl, context);
  const html = await (await get("/review", fresh.cookie)).text();

  assert.ok(
    !html.includes('id="saved-prompts"'),
    "an empty select is worse than none",
  );
});

test("a saved prompt’s body is fetchable by its owner and nobody else", async () => {
  const slug = context.prompts.create(agent.user.id, {
    name: "Mine",
    body: "the body",
  });
  const stranger = await signedInAgent(baseUrl, context);

  const mine = await fetch(`${baseUrl}/api/prompts/${slug}`, {
    headers: { Cookie: agent.cookie },
  });
  assert.equal(mine.status, 200);
  assert.equal((await mine.json()).body, "the body");

  const theirs = await fetch(`${baseUrl}/api/prompts/${slug}`, {
    headers: { Cookie: stranger.cookie },
  });
  assert.equal(theirs.status, 404);

  const unknown = await fetch(`${baseUrl}/api/prompts/aaaaaaaaaaaa`, {
    headers: { Cookie: agent.cookie },
  });
  assert.equal(unknown.status, 404);
  assert.deepEqual(
    await theirs.json(),
    await unknown.json(),
    "and identically",
  );
});

test("the note about pasted text appears only where a prompt is pasted", async () => {
  const id = context.repository.insertEvaluation(
    "a prompt",
    makeStoredRecord(),
    agent.user.id,
  );
  const token = context.repository.shareEvaluation(id);

  for (const route of ["/review", "/submit"]) {
    assert.match(
      await (await get(route)).text(),
      /inert data/,
      `${route} says it`,
    );
  }

  for (const route of [`/e/${at(id)}`, `/s/${token}`]) {
    const html = await (await get(route)).text();
    assert.ok(!html.includes("read as inert data"), `${route} should not`);
  }

  for (const route of ["/", "/pricing", "/help", "/questions", "/start"]) {
    const html = await (await get(route)).text();
    assert.ok(
      !/[Rr]ead as inert data/.test(html),
      `${route} should not carry the note`,
    );
  }
});

test("the 404 page says what the operator wrote, from every call site", async () => {
  context.content.write(
    "notFound",
    {
      heading: "Nothing here",
      body: "Try the front page.",
      cta: "Front page",
      signedIn: "your work",
    },
    { by: agent.user.id },
  );

  try {
    for (const route of ["/no/such/page", "/e/notarealid", "/admin"]) {
      const html = await (await get(route)).text();
      assert.match(html, /Nothing here/, route);
    }
  } finally {
    context.content.write("notFound", contentDefaults().notFound, {
      by: agent.user.id,
    });
  }
});

test("a corrupt notFound row still leaves a usable 404", async () => {
  for (const bad of ["'{not json'", `'{"heading":"only this"}'`]) {
    context.db
      .prepare(
        `UPDATE content_blocks SET value = ${bad} WHERE key = 'notFound'`,
      )
      .run();
    const fresh = createContentRepository(context.db, {
      logger: { error() {}, warn() {}, info() {} },
    });
    assert.deepEqual(fresh.read("notFound"), contentDefaults().notFound, bad);
  }

  context.db
    .prepare("UPDATE content_blocks SET value = ? WHERE key = ?")
    .run(JSON.stringify(contentDefaults().notFound), "notFound");

  const response = await get("/no/such/page");
  assert.equal(response.status, 404);
  assert.match(await response.text(), /Page not found/, "the shipped default");
});

test("the review flow can reach the pages that explain it", async () => {
  const html = await (await get("/review")).text();

  for (const route of ["/pricing", "/help", "/questions", "/contact"]) {
    assert.match(html, new RegExp(`href="${route}"`), route);
  }
});
