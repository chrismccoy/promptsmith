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
import {
  makeModelOutput,
  makeStubClient,
  makeUsage,
  okResponse,
} from "../helpers/fixtures.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-settings-effect-"),
);
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  MAX_PROMPT_CHARS: "5000",
  OPENAI_MODEL: "gpt-6.1-terra",
  RATE_LIMIT_MAX: "10000",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let agent;
let lastRequest = null;

const stubClient = makeStubClient(async (request) => {
  lastRequest = request;
  return okResponse(makeModelOutput(), makeUsage());
});

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: stubClient,
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  agent = await signedInAgent(baseUrl, context, { credits: 1000 });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  for (const key of ["max_prompt_chars", "openai_model", "rate_limit_max"]) {
    db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }
  lastRequest = null;
});

async function submit(length) {
  const response = await fetch(`${baseUrl}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: agent.cookie },
    body: JSON.stringify({ prompt: "x".repeat(length) }),
  });
  return { status: response.status, body: await response.json() };
}

test("the environment seeds the prompt limit", async () => {
  assert.equal((await submit(4000)).status, 200);
  assert.equal(
    (await submit(6000)).status,
    400,
    "5000 is the configured ceiling",
  );
});

test("a stored setting overrides the environment", async () => {
  context.settings.set("max_prompt_chars", 100, null);

  const { status, body } = await submit(500);
  assert.equal(status, 400, "the database row wins over MAX_PROMPT_CHARS");
  assert.match(
    body.error,
    /100/,
    "and the message quotes the limit actually in force",
  );
});

test("raising the limit takes effect without a restart", async () => {
  context.settings.set("max_prompt_chars", 20000, null);
  assert.equal((await submit(9000)).status, 200);
});

test("the published limit is the one being enforced", async () => {
  context.settings.set("max_prompt_chars", 321, null);

  const published = await (await fetch(`${baseUrl}/api/config`)).json();
  assert.equal(
    published.maxPromptChars,
    321,
    "the browser must not advertise a stale ceiling",
  );
  assert.equal(
    (await submit(400)).status,
    400,
    "and the server enforces the same number",
  );
});

test("the model is taken from settings, not from the environment", async () => {
  context.settings.set("openai_model", "gpt-6.2-astra", null);
  await submit(50);

  assert.equal(lastRequest.model, "gpt-6.2-astra");
});

test("with no stored model the environment still decides", async () => {
  await submit(50);
  assert.equal(lastRequest.model, "gpt-6.1-terra");
});

test("the model id never reaches the anonymous config endpoint", async () => {
  context.settings.set("openai_model", "gpt-6.1-terra", null);
  const published = await (await fetch(`${baseUrl}/api/config`)).text();

  assert.ok(
    !published.includes("gpt-6.1-terra"),
    "the model id stays off the public wire",
  );
  assert.ok(
    !published.includes("openai"),
    "and so does anything naming the provider",
  );
});

test("the analysis ceiling is read from settings", async () => {
  context.settings.set("rate_limit_max", 2, null);

  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await submit(50)).status);

  assert.ok(
    statuses.includes(429),
    `expected a 429 among ${statuses.join(",")}`,
  );
});

test("every request carries the configured reasoning effort", async () => {
  await submit(50);

  assert.deepEqual(lastRequest.reasoning, {
    effort: testConfig.openai.reasoningEffort,
  });
  assert.equal(testConfig.openai.reasoningEffort, "medium");
});
