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

const at = (id) => context.repository.publicIdOf(id);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-ownership-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let alice;
let bob;
let admin;
let aliceEvaluation;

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

  alice = await signedInAgent(baseUrl, context);
  bob = await signedInAgent(baseUrl, context);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });

  aliceEvaluation = context.repository.insertEvaluation(
    "alice's prompt",
    makeStoredRecord(),
    alice.user.id,
  );
  context.repository.insertEvaluation(
    "bob's prompt",
    makeStoredRecord(),
    bob.user.id,
  );
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function read(route, agent) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { Cookie: agent.cookie },
  });
  return { status: response.status, body: await response.json() };
}

test("the listing shows you your own work and nobody else’s", async () => {
  const { status, body } = await read("/api/evaluations", alice);

  assert.equal(status, 200);
  assert.ok(body.evaluations.length > 0, "alice has submissions");
  const previews = body.evaluations.map((row) => row.prompt_preview);
  assert.ok(
    previews.every((preview) => preview.startsWith("alice's")),
    `alice must not see bob's work: ${previews.join(" | ")}`,
  );
});

test("an admin sees every owner", async () => {
  const { body } = await read("/api/evaluations", admin);
  const previews = body.evaluations.map((row) => row.prompt_preview);

  assert.ok(previews.some((p) => p.startsWith("alice's")));
  assert.ok(previews.some((p) => p.startsWith("bob's")));
});

test("reading one that is not yours is a 404, not a 403", async () => {
  const { status } = await read(`/api/evaluations/${at(aliceEvaluation)}`, bob);
  assert.equal(status, 404, "a 403 would confirm the analysis exists");
});

test("an unknown id and someone else’s id answer identically", async () => {
  const missing = await read("/api/evaluations/999999", bob);
  const forbidden = await read(`/api/evaluations/${at(aliceEvaluation)}`, bob);

  assert.equal(missing.status, forbidden.status);
  assert.deepEqual(
    missing.body,
    forbidden.body,
    "the two must not be distinguishable",
  );
});

test("you can still read your own", async () => {
  const { status, body } = await read(
    `/api/evaluations/${at(aliceEvaluation)}`,
    alice,
  );
  assert.equal(status, 200);
  assert.equal(body.prompt, "alice's prompt");
});

test("an admin can read anyone’s", async () => {
  const { status } = await read(
    `/api/evaluations/${at(aliceEvaluation)}`,
    admin,
  );
  assert.equal(status, 200);
});
