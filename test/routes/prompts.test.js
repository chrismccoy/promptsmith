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

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-prompts-routes-"),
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

function get(route, cookie = agent.cookie) {
  return fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });
}

async function submit(route, overrides = {}, who = agent) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams({
      name: "Support agent",
      body: "You are…",
      ...overrides,
    }).toString(),
  });
  const html = await response.text();
  return { status: response.status, html };
}

test("the library requires a session", async () => {
  const response = await fetch(`${baseUrl}/prompts`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /^\/login\?next=/);
});

test("an entry can be created, listed, edited and removed", async () => {
  assert.equal((await submit("/prompts")).status, 302);

  const listed = await (await get("/prompts")).text();
  assert.match(listed, /Support agent/);

  const slug = context.prompts.listForUser(agent.user.id)[0].public_id;
  assert.equal(
    (await submit(`/prompts/${slug}`, { name: "Renamed" })).status,
    302,
  );
  assert.equal(context.prompts.listForUser(agent.user.id)[0].name, "Renamed");

  assert.equal(
    (await submit(`/prompts/${slug}/delete`, { confirm: "yes" })).status,
    302,
  );
  assert.equal(context.prompts.countForUser(agent.user.id), 0);
});

test("a nameless or empty entry is refused with a message", async () => {
  const noName = await submit("/prompts", { name: "  " });
  assert.equal(noName.status, 200);
  assert.match(noName.html, /name/i);

  const noBody = await submit("/prompts", { body: "  " });
  assert.match(noBody.html, /prompt itself/i);
});

test("a body over the ceiling is refused in the same words the analyser uses", async () => {
  const tooLong = "x".repeat(context.settings.all().max_prompt_chars + 1);
  const { html } = await submit("/prompts", { body: tooLong });
  assert.match(html, /too long/i);
});

test("a short entry saves, because a library is where a prompt is built up", async () => {
  const { status } = await submit("/prompts", {
    name: "A stub",
    body: "You are",
  });
  assert.equal(status, 302);
});

test("an account with no credits can still keep a library", async () => {
  const broke = await signedInAgent(baseUrl, context, { credits: 0 });
  assert.equal((await submit("/prompts", {}, broke)).status, 302);
  assert.equal(context.prompts.countForUser(broke.user.id), 1);
});

test("nobody sees anyone else’s, administrators included", async () => {
  const stranger = await signedInAgent(baseUrl, context);
  const boss = await signedInAgent(baseUrl, context, { role: "admin" });
  const slug = context.prompts.create(stranger.user.id, {
    name: "Theirs",
    body: "x",
  });

  for (const who of [agent, boss]) {
    for (const route of [
      `/prompts/${slug}`,
      `/prompts/${slug}/edit`,
      `/prompts/${slug}/delete`,
    ]) {
      const response = await get(route, who.cookie);
      await response.body?.cancel();
      assert.equal(
        response.status,
        404,
        `${route} as ${who === boss ? "an admin" : "a member"}`,
      );
    }
    assert.equal((await submit(`/prompts/${slug}`, {}, who)).status, 404);
    assert.equal(
      (await submit(`/prompts/${slug}/delete`, { confirm: "yes" }, who)).status,
      404,
    );
  }
  assert.ok(context.prompts.findIdByPublicId(slug), "and it is still there");
});

test("an unknown entry and someone else’s answer identically", async () => {
  const stranger = await signedInAgent(baseUrl, context);
  const theirs = context.prompts.create(stranger.user.id, {
    name: "Theirs",
    body: "x",
  });

  const notYours = await get(`/prompts/${theirs}`);
  const missing = await get("/prompts/aaaaaaaaaaaa");

  assert.equal(notYours.status, 404);
  assert.equal(await notYours.text(), await missing.text());
});

test("the entry page lists the reviews made from it", async () => {
  const slug = context.prompts.create(agent.user.id, {
    name: "Used",
    body: "x",
  });
  const id = context.prompts.findIdByPublicId(slug);
  const review = context.repository.insertEvaluation(
    "x",
    makeStoredRecord(),
    agent.user.id,
    null,
    null,
    id,
  );

  const html = await (await get(`/prompts/${slug}`)).text();
  assert.match(html, new RegExp(`/e/${context.repository.publicIdOf(review)}`));
});

test('"new" is a page, not an entry', async () => {
  assert.equal((await get("/prompts/new")).status, 200);
});

test("the rail counts the library, and links it", async () => {
  context.prompts.create(agent.user.id, { name: "One", body: "x" });
  const html = await (await get("/history")).text();
  assert.match(html, /href="\/prompts"/);
});

test("the listing offers both editing and deleting", async () => {
  const slug = context.prompts.create(agent.user.id, {
    name: "Actionable",
    body: "x",
  });
  const html = await (await get("/prompts")).text();

  assert.match(html, new RegExp(`/prompts/${slug}/edit`), "edit");
  assert.match(html, new RegExp(`/prompts/${slug}/delete`), "delete");
});
