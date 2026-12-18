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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-account-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;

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
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function change(fields, cookie) {
  return fetch(`${baseUrl}/account/password`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

async function canSignIn(email, password) {
  const response = await fetch(`${baseUrl}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, password }).toString(),
  });
  const ok = Boolean(response.headers.get("set-cookie"));
  await response.body?.cancel();
  return ok;
}

test("the page requires a signed-in user", async () => {
  const response = await fetch(`${baseUrl}/account/password`, {
    redirect: "manual",
  });
  await response.body?.cancel();
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /^\/login\?next=/);
});

test("a wrong current password changes nothing", async () => {
  const who = await signedInAgent(baseUrl, context);
  const response = await change(
    { current: "not the password", next: "a much better password" },
    who.cookie,
  );
  await response.body?.cancel();

  assert.equal(response.status, 200, "re-rendered, not redirected");
  assert.ok(
    await canSignIn(who.user.email, "a good password"),
    "the old password still works",
  );
});

test("a new password shorter than the minimum is refused", async () => {
  const who = await signedInAgent(baseUrl, context);
  const response = await change(
    { current: "a good password", next: "short" },
    who.cookie,
  );
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.ok(
    await canSignIn(who.user.email, "a good password"),
    "nothing changed",
  );
});

test("the new password works and the old one stops", async () => {
  const who = await signedInAgent(baseUrl, context);
  const response = await change(
    { current: "a good password", next: "a much better password" },
    who.cookie,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  assert.ok(await canSignIn(who.user.email, "a much better password"));
  assert.ok(
    !(await canSignIn(who.user.email, "a good password")),
    "the old one is dead",
  );
});

test("changing a password revokes every other session", async () => {
  const who = await signedInAgent(baseUrl, context);
  const elsewhere = await fetch(`${baseUrl}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      email: who.user.email,
      password: "a good password",
    }).toString(),
  });
  const otherCookie = elsewhere.headers.get("set-cookie").split(";")[0];
  await elsewhere.body?.cancel();

  const response = await change(
    { current: "a good password", next: "a much better password" },
    who.cookie,
  );
  await response.body?.cancel();

  const still = await fetch(`${baseUrl}/history`, {
    redirect: "manual",
    headers: { Cookie: otherCookie },
  });
  await still.body?.cancel();
  assert.equal(
    still.status,
    302,
    "someone changing a password may think a session is not theirs",
  );
});

test("the session doing the changing survives", async () => {
  const who = await signedInAgent(baseUrl, context);
  const response = await change(
    { current: "a good password", next: "a much better password" },
    who.cookie,
  );
  const cookie =
    response.headers.get("set-cookie")?.split(";")[0] ?? who.cookie;
  await response.body?.cancel();

  const after = await fetch(`${baseUrl}/history`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });
  await after.body?.cancel();
  assert.equal(
    after.status,
    200,
    "being signed out of the page you just used reads as a failure",
  );
});
