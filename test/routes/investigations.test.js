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
import {
  makeStubClient,
  okResponse,
  makeModelOutput,
} from "../helpers/fixtures.js";
import { investigationPill } from "../../lib/presentation.js";
import { INVESTIGATION_CATEGORIES } from "../../domain/investigations.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-investigations-routes-"),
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
let admin;
let member;
let other;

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

  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context);
  other = await signedInAgent(baseUrl, context);
  context.credits.grant(member.user.id, 20, "admin_grant");
  context.credits.grant(other.user.id, 20, "admin_grant");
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

function grant(subjectId, overrides = {}) {
  return context.investigations.open({
    subjectId,
    openedBy: admin.user.id,
    category: "reported",
    note: "a stated reason",
    hours: 24,
    ...overrides,
  });
}

test("opening one requires a category and a note, and writes nothing without them", async () => {
  const before = context.investigations.countAll();

  for (const fields of [
    { category: "reported", note: "" },
    { category: "", note: "a reason" },
    { category: "fishing", note: "a reason" },
  ]) {
    const response = await post(
      `/admin/users/${member.user.id}/investigate`,
      fields,
      admin,
    );
    await response.body?.cancel();
  }

  assert.equal(
    context.investigations.countAll(),
    before,
    "nothing was written",
  );
});

test("an administrator cannot investigate themselves", async () => {
  const response = await post(
    `/admin/users/${admin.user.id}/investigate`,
    { category: "reported", note: "curiosity" },
    admin,
  );
  const html = await response.text();

  assert.match(html, /your own/i);
});

test("an ordinary member cannot open one, and gets a 404", async () => {
  const response = await post(
    `/admin/users/${other.user.id}/investigate`,
    { category: "reported", note: "a reason" },
    member,
  );
  await response.body?.cancel();

  assert.equal(response.status, 404);
});

test("the listing is the operator’s own record, and carries the note", async () => {
  await (
    await post(
      `/admin/users/${member.user.id}/investigate`,
      { category: "legal", note: "a distinctive stated reason" },
      admin,
    )
  ).body?.cancel();

  const { html } = await page("/admin/investigations", admin);

  assert.match(html, /a distinctive stated reason/);
  assert.match(html, new RegExp(member.user.email));
});

test("the listing is admin-only", async () => {
  const { status } = await page("/admin/investigations", member);
  assert.equal(status, 404);
});

test("with no grant, an administrator sees exactly what a stranger sees", async () => {
  const { publicId } = context.submissionService.submit({
    userId: other.user.id,
    prompt: "nobody has a grant for this",
  });
  const promptId = context.prompts.create(other.user.id, {
    name: "theirs",
    body: "private text",
  });

  const submission = await page(`/submissions/${publicId}`, admin);
  const unknownSubmission = await page("/submissions/aaaaaaaaaaaa", admin);
  const prompt = await page(`/prompts/${promptId}`, admin);
  const unknownPrompt = await page("/prompts/aaaaaaaaaaaa", admin);

  assert.equal(submission.status, 404);
  assert.equal(
    submission.html,
    unknownSubmission.html,
    "not-yours and not-there are one answer",
  );
  assert.equal(prompt.status, 404);
  assert.equal(prompt.html, unknownPrompt.html);
});

test("an administrator with an open investigation can read, and is told they are", async () => {
  const { publicId } = context.submissionService.submit({
    userId: member.user.id,
    prompt: "under investigation",
  });
  grant(member.user.id, { note: "A DISTINCTIVE NOTE" });

  const { status, html } = await page(`/submissions/${publicId}`, admin);

  assert.equal(status, 200);
  assert.match(html, /under investigation/, "the work itself");
  assert.match(
    html,
    new RegExp(member.user.email),
    "and a banner naming whose it is",
  );
  assert.match(html, /will be told/i, "saying they will be told");
  assert.doesNotMatch(html, /A DISTINCTIVE NOTE/, "and never the note");
});

test("the banner does not fade, because it reports what you are doing", async () => {
  const promptId = context.prompts.create(member.user.id, {
    name: "watched",
    body: "their draft",
  });

  const { status, html } = await page(`/prompts/${promptId}`, admin);
  assert.equal(status, 200, "the same grant opens the library");

  const banner = html.slice(
    html.indexOf("investigation"),
    html.indexOf("investigation") + 400,
  );
  assert.doesNotMatch(
    banner,
    /data-dismiss-after/,
    "a condition, not a message about a keystroke",
  );
});

test("a grant on one account does not open another", async () => {
  const { publicId } = context.submissionService.submit({
    userId: other.user.id,
    prompt: "a different account",
  });

  const { status } = await page(`/submissions/${publicId}`, admin);
  assert.equal(status, 404, "a grant is not a skeleton key");
});

test("an expired grant reads exactly like no grant at all", async () => {
  const { publicId } = context.submissionService.submit({
    userId: other.user.id,
    prompt: "briefly interesting",
  });
  grant(other.user.id, { hours: -1 });

  const expired = await page(`/submissions/${publicId}`, admin);
  const unknown = await page("/submissions/aaaaaaaaaaaa", admin);

  assert.equal(expired.status, 404);
  assert.equal(expired.html, unknown.html);
});

test("a grant opens reading and nothing else", async () => {
  const promptId = context.prompts.create(member.user.id, {
    name: "not yours to delete",
    body: "t",
  });

  const response = await post(
    `/prompts/${promptId}/delete`,
    { confirm: "yes" },
    admin,
  );
  await response.body?.cancel();

  assert.equal(response.status, 404);
  assert.ok(context.prompts.findIdByPublicId(promptId), "still there");
});

test("a member with an investigation against them gains nothing", async () => {
  const promptId = context.prompts.create(other.user.id, {
    name: "still private",
    body: "t",
  });

  const { status } = await page(`/prompts/${promptId}`, member);
  assert.equal(status, 404);
});

test("an account is told, after the window closes and not before", async () => {
  const fresh = await signedInAgent(baseUrl, context);
  grant(fresh.user.id, { note: "NEVERSHOWN", hours: 24 });

  const during = await page("/account/password", fresh);
  assert.doesNotMatch(
    during.html,
    /reviewed this account/i,
    "not while it is open",
  );

  grant(fresh.user.id, {
    category: "legal",
    note: "ALSONEVERSHOWN",
    hours: -1,
  });

  const after = await page("/account/password", fresh);
  assert.match(after.html, /reviewed this account/i);
  assert.match(after.html, /legal/);
  assert.doesNotMatch(
    after.html,
    /NEVERSHOWN/,
    "the note is the operator’s, not theirs",
  );
});

test("one account is not told about another’s", async () => {
  const uninvolved = await signedInAgent(baseUrl, context);
  const { html } = await page("/account/password", uninvolved);

  assert.doesNotMatch(html, /reviewed this account/i);
});

test("reading somebody else’s library offers no door that cannot be opened", async () => {
  const subject = await signedInAgent(baseUrl, context);
  context.prompts.create(subject.user.id, {
    name: "watched draft",
    body: "their text",
  });
  grant(subject.user.id);

  const { html } = await page(`/prompts?account=${subject.user.id}`, admin);

  assert.match(html, /watched draft/, "the library is readable");
  assert.doesNotMatch(html, /\/prompts\/new/, "and offers no New prompt");
  assert.doesNotMatch(html, /\/edit/, "no Edit");
  assert.doesNotMatch(html, /\/delete/, "no Delete");
});

test("your own library still offers all of them", async () => {
  const { html } = await page("/prompts", admin);
  assert.match(html, /\/prompts\/new/);
});

test("why an account was investigated is not shown as neutral chrome", () => {
  assert.equal(investigationPill("flagged"), "pill-red");
  assert.equal(investigationPill("legal"), "pill-red");
  assert.equal(investigationPill("reported"), "pill-amber");
  assert.equal(investigationPill("support"), "pill-green");

  for (const category of INVESTIGATION_CATEGORIES) {
    assert.notEqual(
      investigationPill(category),
      "",
      `${category} has a colour`,
    );
  }
});
