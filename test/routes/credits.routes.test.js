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
  path.join(os.tmpdir(), "promptsmith-credits-routes-"),
);
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  RATE_LIMIT_MAX: "10000",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let agent;
let nextResult = () => okResponse(makeModelOutput(), makeUsage());

const stubClient = makeStubClient(async () => nextResult());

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
  agent = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  nextResult = () => okResponse(makeModelOutput(), makeUsage());
});

async function analyze(who = agent) {
  const response = await fetch(`${baseUrl}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: who.cookie },
    body: JSON.stringify({ prompt: "a prompt worth reviewing" }),
  });
  return { status: response.status, body: await response.json() };
}

test("an analysis with no credits is refused with 402", async () => {
  assert.equal(context.credits.balance(agent.user.id), 0);

  const { status, body } = await analyze();
  assert.equal(status, 402, "not 403 - this is a balance, not a permission");
  assert.match(body.error, /credits/i);
});

test("a refused analysis never reaches the provider", async () => {
  let called = false;
  nextResult = () => {
    called = true;
    return okResponse(makeModelOutput(), makeUsage());
  };

  await analyze();
  assert.ok(
    !called,
    "refusing after paying the provider is the expensive way to say no",
  );
});

test("a successful analysis spends exactly one credit", async () => {
  context.credits.grant(agent.user.id, 5, "admin_grant");

  const { status } = await analyze();
  assert.equal(status, 200);
  assert.equal(context.credits.balance(agent.user.id), 4);
});

test("the spent credit records what it bought", async () => {
  context.credits.grant(agent.user.id, 1, "admin_grant");
  const { body } = await analyze();

  const debit = context.credits
    .listEntries(agent.user.id)
    .filter((entry) => entry.reason === "analysis")
    .at(-1);
  assert.equal(
    debit.evaluation_id,
    context.repository.findIdByPublicId(body.public_id),
  );
});

test("a provider failure gives the credit back", async () => {
  context.credits.grant(agent.user.id, 1, "admin_grant");
  const before = context.credits.balance(agent.user.id);

  nextResult = () => {
    throw new Error("the provider fell over");
  };
  const { status } = await analyze();

  assert.ok(status >= 500, `the failure is still reported, got ${status}`);
  assert.equal(
    context.credits.balance(agent.user.id),
    before,
    "you are not charged for nothing",
  );
});

test("a refunded failure leaves the debit in the ledger", async () => {
  context.credits.grant(agent.user.id, 1, "admin_grant");
  nextResult = () => {
    throw new Error("the provider fell over");
  };
  await analyze();

  const reasons = context.credits
    .listEntries(agent.user.id)
    .map((entry) => entry.reason);
  assert.ok(
    reasons.includes("analysis"),
    "the attempt happened and stays on the record",
  );
  assert.ok(reasons.includes("refund"), "and so does its reversal");
});

test("an admin pays like everyone else", async () => {
  const admin = await signedInAgent(baseUrl, context, { role: "admin" });

  assert.equal((await analyze(admin)).status, 402, "no exemption branch");

  context.credits.grant(admin.user.id, 1, "admin_grant");
  assert.equal((await analyze(admin)).status, 200);
});

test("a rejected prompt is not charged for", async () => {
  context.credits.grant(agent.user.id, 1, "admin_grant");
  const before = context.credits.balance(agent.user.id);

  const response = await fetch(`${baseUrl}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: agent.cookie },
    body: JSON.stringify({ prompt: "" }),
  });
  await response.body?.cancel();

  assert.equal(response.status, 400);
  assert.equal(
    context.credits.balance(agent.user.id),
    before,
    "validation comes before the till",
  );
});

test("a routine refusal is logged as a line, not a stack trace", async () => {
  const broke = await signedInAgent(baseUrl, context);
  const before = context.logger.lines.length;

  await analyze(broke);

  const written = context.logger.lines.slice(before);
  const errors = written.filter((line) => line.level === "error");
  const warnings = written.filter((line) => line.level === "warn");

  assert.deepEqual(errors, [], "an exhausted balance is not a server fault");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /refused with 402/);
});
