import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext, prepareStorage } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { signedInAgent } from "../helpers/auth.js";
import {
  makeStubClient,
  okResponse,
  makeModelOutput,
} from "../helpers/fixtures.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-submissions-routes-"),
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
let member;
let other;
let admin;

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: makeStubClient(() => okResponse(makeModelOutput())),
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  member = await signedInAgent(baseUrl, context);
  other = await signedInAgent(baseUrl, context);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  context.credits.grant(member.user.id, 20, "admin_grant");
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: who.cookie },
  });
  return { status: response.status, html: await response.text() };
}

function post(route, fields, who) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

test("submitting redirects to a status page whose id is not the row id", async () => {
  const response = await post("/submit", { prompt: "write a haiku" }, member);
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.match(
    response.headers.get("location"),
    /^\/submissions\/[A-Za-z0-9_-]{12}$/,
  );
});

test("the page comes back on its own while working, and stops when it is not", async () => {
  const { publicId } = context.submissionService.submit({
    userId: member.user.id,
    prompt: "a waiting prompt",
  });

  const working = await page(`/submissions/${publicId}`, member);
  assert.equal(working.status, 200);
  assert.match(
    working.html,
    /http-equiv="refresh"/,
    "it asks for itself again",
  );

  await context.submissionService.run();

  const finished = await page(`/submissions/${publicId}`, member);
  assert.doesNotMatch(
    finished.html,
    /http-equiv="refresh"/,
    "and stops reloading under a reader",
  );
  assert.match(
    finished.html,
    /\/e\/[A-Za-z0-9_-]{12}/,
    "carrying the result link",
  );
});

test("every other page carries no refresh at all", async () => {
  for (const route of ["/history", "/prompts", "/submissions", "/submit"]) {
    const { html } = await page(route, member);
    assert.doesNotMatch(html, /http-equiv="refresh"/, route);
  }
});

test("another account gets the same answer as an unknown id, and so does an admin", async () => {
  const { publicId } = context.submissionService.submit({
    userId: member.user.id,
    prompt: "private",
  });

  const mine = await page(`/submissions/${publicId}`, member);
  const theirs = await page(`/submissions/${publicId}`, other);
  const unknown = await page("/submissions/aaaaaaaaaaaa", other);
  const asAdmin = await page(`/submissions/${publicId}`, admin);

  assert.equal(mine.status, 200);
  assert.equal(theirs.status, 404);
  assert.equal(
    asAdmin.status,
    404,
    "reading a member’s drafts is not auditing",
  );
  assert.equal(
    theirs.html,
    unknown.html,
    "not-yours and not-there are one answer",
  );
});

test("a submission with no credits is refused, and writes nothing", async () => {
  const broke = await signedInAgent(baseUrl, context);
  const response = await post("/submit", { prompt: "p" }, broke);
  const html = await response.text();

  assert.equal(context.submissions.countForUser(broke.user.id), 0);
  assert.match(html, /credit/i);
});

test("the library select works without JavaScript", async () => {
  const publicId = context.prompts.create(member.user.id, {
    name: "saved",
    body: "a saved prompt body",
  });

  await (await post("/submit", { prompt_id: publicId }, member)).body?.cancel();

  const row = context.submissions.listForUser(member.user.id, {
    limit: 1,
    offset: 0,
  })[0];
  assert.equal(
    row.prompt,
    "a saved prompt body",
    "the server read the body, not the browser",
  );
  assert.ok(row.prompt_id, "and recorded which entry it came from");
});

test("a submission cannot both revise and come from the library", async () => {
  const response = await post(
    "/submit",
    { prompt: "p", prompt_id: "aaaaaaaaaaaa", parent_id: "bbbbbbbbbbbb" },
    member,
  );
  assert.match(await response.text(), /not both/i);
});

test("somebody else’s saved prompt is a 404, not a submission", async () => {
  const theirs = context.prompts.create(other.user.id, {
    name: "theirs",
    body: "private text",
  });

  const response = await post("/submit", { prompt_id: theirs }, member);
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("the listing shows this account’s submissions and nobody else’s", async () => {
  context.submissionService.submit({
    userId: other.user.id,
    prompt: "a stranger’s prompt",
  });

  const { html } = await page("/submissions", member);
  assert.doesNotMatch(html, /a stranger’s prompt/);
});

test("starting up fails and refunds anything a stopped process left running", async () => {
  const { publicId } = context.submissionService.submit({
    userId: member.user.id,
    prompt: "interrupted by a restart",
  });
  context.submissions.claimNext(1);
  const before = context.credits.balance(member.user.id);

  assert.equal(
    prepareStorage(
      createAppContext({
        config: testConfig,
        db,
        client: {},
        logger: createMemoryLogger(),
      }),
    ),
    1,
  );

  assert.equal(context.submissions.findByPublicId(publicId).state, "failed");
  assert.equal(
    context.credits.balance(member.user.id),
    before + 1,
    "the credit came back",
  );

  assert.equal(
    prepareStorage(
      createAppContext({
        config: testConfig,
        db,
        client: {},
        logger: createMemoryLogger(),
      }),
    ),
    0,
  );
  assert.equal(context.credits.balance(member.user.id), before + 1);
});

test("building a context on its own writes nothing", async () => {
  const { publicId } = context.submissionService.submit({
    userId: member.user.id,
    prompt: "left running",
  });
  context.submissions.claimNext(1);
  const before = context.credits.balance(member.user.id);

  createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });

  assert.equal(context.submissions.findByPublicId(publicId).state, "running");
  assert.equal(
    context.credits.balance(member.user.id),
    before,
    "nothing was refunded",
  );

  prepareStorage(context);
});

test("the console is not a way around the analysis ceiling", async () => {
  const spender = await signedInAgent(baseUrl, context);
  context.credits.grant(spender.user.id, 100, "admin_grant");
  context.settings.set("rate_limit_max", 3);

  const statuses = [];
  for (let n = 0; n < 5; n += 1) {
    const response = await post(
      "/submit",
      { prompt: `submission ${n}` },
      spender,
    );
    await response.body?.cancel();
    statuses.push(response.status);
  }
  context.settings.set("rate_limit_max", 10);

  assert.ok(
    statuses.filter((status) => status === 302).length <= 3,
    `three got through, saw ${statuses.join(", ")}`,
  );
  assert.ok(
    statuses.includes(429) || statuses.includes(200),
    "and the rest were refused",
  );
});

test("two accounts from one address do not spend each other’s budget", async () => {
  const first = await signedInAgent(baseUrl, context);
  const second = await signedInAgent(baseUrl, context);
  context.credits.grant(first.user.id, 50, "admin_grant");
  context.credits.grant(second.user.id, 50, "admin_grant");
  context.settings.set("rate_limit_max", 2);

  try {
    for (let n = 0; n < 2; n += 1) {
      await (
        await post("/submit", { prompt: `first ${n}` }, first)
      ).body?.cancel();
    }
    const exhausted = await post("/submit", { prompt: "one too many" }, first);
    await exhausted.body?.cancel();
    assert.equal(exhausted.status, 429, "the first account is now capped");

    const neighbour = await post(
      "/submit",
      { prompt: "a different account" },
      second,
    );
    await neighbour.body?.cancel();
    assert.equal(neighbour.status, 302, "and the second account is unaffected");
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("the dashboard and the API no longer share one counter", async () => {
  const spender = await signedInAgent(baseUrl, context);
  context.credits.grant(spender.user.id, 50, "admin_grant");
  context.settings.set("rate_limit_max", 1);

  try {
    await (
      await post("/submit", { prompt: "the one dashboard submission" }, spender)
    ).body?.cancel();
    const capped = await post("/submit", { prompt: "blocked" }, spender);
    await capped.body?.cancel();
    assert.equal(capped.status, 429, "the console budget is spent");

    const api = await fetch(`${baseUrl}/api/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: spender.cookie },
      body: JSON.stringify({ prompt: "an api call" }),
    });
    await api.body?.cancel();
    assert.notEqual(api.status, 429, "and the API budget is not");
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("one number still governs both routes", async () => {
  const who = await signedInAgent(baseUrl, context);
  context.credits.grant(who.user.id, 50, "admin_grant");
  context.settings.set("rate_limit_max", 1);

  try {
    await (await post("/submit", { prompt: "first" }, who)).body?.cancel();
    const second = await post("/submit", { prompt: "second" }, who);
    await second.body?.cancel();
    assert.equal(second.status, 429, "capped at one");
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("a refused submission writes no row and spends no credit", async () => {
  const who = await signedInAgent(baseUrl, context);
  context.credits.grant(who.user.id, 50, "admin_grant");
  context.settings.set("rate_limit_max", 1);

  try {
    await (
      await post("/submit", { prompt: "the one that lands" }, who)
    ).body?.cancel();
    const balance = context.credits.balance(who.user.id);
    const rows = context.submissions.countForUser(who.user.id);

    await (
      await post("/submit", { prompt: "the one that does not" }, who)
    ).body?.cancel();

    assert.equal(context.credits.balance(who.user.id), balance);
    assert.equal(context.submissions.countForUser(who.user.id), rows);
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("a refusal about waiting says how long, and does not remove itself", async () => {
  const who = await signedInAgent(baseUrl, context);
  context.credits.grant(who.user.id, 50, "admin_grant");
  context.settings.set("rate_limit_max", 1);

  try {
    await (
      await post("/submit", { prompt: "the one that lands" }, who)
    ).body?.cancel();
    const refused = await post("/submit", { prompt: "kept in the box" }, who);
    const html = await refused.text();

    assert.match(html, /try again in \d+ seconds?/i, "it names a number");
    assert.doesNotMatch(
      html,
      /from this address/i,
      "and no longer blames the address",
    );
    assert.match(
      html,
      /kept in the box/,
      "the typed prompt survives a refusal",
    );

    const start = html.indexOf("notice notice-error");
    const notice = html.slice(start, html.indexOf("</div>", start));
    assert.doesNotMatch(
      notice,
      /data-dismiss-after/,
      "a wait must not vanish while you wait",
    );
  } finally {
    context.settings.set("rate_limit_max", 10);
  }
});

test("a refusal about something you typed still fades", async () => {
  const broke = await signedInAgent(baseUrl, context);
  const response = await post(
    "/submit",
    { prompt: "no credits for this" },
    broke,
  );
  const html = await response.text();

  const start = html.indexOf("notice notice-error");
  const notice = html.slice(start, html.indexOf("</div>", start));

  assert.match(notice, /credit/i);
  assert.match(notice, /data-dismiss-after/, "this one goes away on its own");
});
