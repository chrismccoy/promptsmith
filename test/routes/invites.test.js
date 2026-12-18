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
import { createMemoryMailer } from "../../lib/mailer.js";
import express from "express";
import { sessionMiddleware } from "../../routes/guards.js";
import { createAdminCredentialsRouter } from "../../routes/pages/admin-credentials.js";
import ejs from "ejs";
import { ROOT_DIR } from "../../lib/root.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-invites-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "https://p.example.test",
  MAIL_FROM: "promptsmith@p.example.test",
  MAIL_ENABLED: "true",
});

let server;
let baseUrl;
let db;
let context;
let admin;
let member;

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    mailer: createMemoryMailer(),
    logger: createMemoryLogger(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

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

async function linkFor(email) {
  const html = await (
    await fetch(`${baseUrl}/admin/users`, { headers: { Cookie: admin.cookie } })
  ).text();
  const row = html.slice(html.indexOf(email));
  return row.match(/\/set-password\/([A-Za-z0-9_-]{43})/)?.[1] ?? null;
}

test("an admin creates an account without typing a password", async () => {
  const response = await post(
    "/admin/users",
    { email: "new-hire@example.com", role: "user" },
    admin,
  );
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.ok(
    context.users.findByEmail("new-hire@example.com"),
    "the account exists",
  );
});

test("an invited account cannot sign in until the link is used", async () => {
  await (
    await post(
      "/admin/users",
      { email: "waiting@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();

  assert.ok(!(await canSignIn("waiting@example.com", "a good password")));
  assert.ok(!(await canSignIn("waiting@example.com", "")));
});

test("the invite link names the account, and setting a password signs them in", async () => {
  await (
    await post(
      "/admin/users",
      { email: "invitee@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("invitee@example.com");
  assert.ok(token, "the link is shown to the admin who made it");

  const page = await fetch(`${baseUrl}/set-password/${token}`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /invitee@example\.com/, "so a wrong link can be spotted");

  const set = await fetch(`${baseUrl}/set-password/${token}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "a password of my own" }).toString(),
  });
  await set.body?.cancel();

  assert.equal(set.status, 302);
  assert.match(
    set.headers.get("set-cookie"),
    /^sid=/,
    "setting it signs them in",
  );
  assert.ok(await canSignIn("invitee@example.com", "a password of my own"));
});

test("a used link stops working, and reads the same as an invented one", async () => {
  await (
    await post(
      "/admin/users",
      { email: "once@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("once@example.com");

  const first = await fetch(`${baseUrl}/set-password/${token}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "a password of my own" }).toString(),
  });
  await first.body?.cancel();

  const reused = await fetch(`${baseUrl}/set-password/${token}`);
  await reused.body?.cancel();
  const invented = await fetch(`${baseUrl}/set-password/${"a".repeat(43)}`);
  await invented.body?.cancel();

  assert.equal(reused.status, 404);
  assert.equal(
    invented.status,
    reused.status,
    "used and unknown are indistinguishable",
  );
});

test("opening the link does not spend it", async () => {
  await (
    await post(
      "/admin/users",
      { email: "refresh@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("refresh@example.com");

  for (let i = 0; i < 3; i += 1) {
    const page = await fetch(`${baseUrl}/set-password/${token}`);
    await page.body?.cancel();
    assert.equal(
      page.status,
      200,
      "a refreshed browser must not lock someone out",
    );
  }
});

test("a second invite revokes the first", async () => {
  await (
    await post(
      "/admin/users",
      { email: "twice@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const first = await linkFor("twice@example.com");

  const account = context.users.findByEmail("twice@example.com");
  await (
    await post(`/admin/users/${account.id}/invite`, {}, admin)
  ).body?.cancel();
  const second = await linkFor("twice@example.com");

  assert.notEqual(second, first, "a new link");
  const old = await fetch(`${baseUrl}/set-password/${first}`);
  await old.body?.cancel();
  assert.equal(old.status, 404, "and the old one is dead, so only one is live");
});

test("a duplicate address is refused without disturbing the existing account", async () => {
  const response = await post(
    "/admin/users",
    { email: member.user.email, role: "user" },
    admin,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /already/i);
  assert.equal(
    context.users.findByEmail(member.user.email).id,
    member.user.id,
    "untouched",
  );
});

test("a member cannot invite anybody", async () => {
  const response = await post(
    "/admin/users",
    { email: "sneaky@example.com", role: "admin" },
    member,
  );
  await response.body?.cancel();

  assert.equal(response.status, 404);
  assert.ok(!context.users.findByEmail("sneaky@example.com"));
});

test("an admin can issue a reset for an existing account", async () => {
  const who = await signedInAgent(baseUrl, context);
  await (
    await post(`/admin/users/${who.user.id}/reset`, {}, admin)
  ).body?.cancel();

  const token = await linkFor(who.user.email);
  assert.ok(token, "the link is shown to the admin who made it");

  const set = await fetch(`${baseUrl}/set-password/${token}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "a brand new password" }).toString(),
  });
  await set.body?.cancel();

  assert.ok(await canSignIn(who.user.email, "a brand new password"));
  assert.ok(
    !(await canSignIn(who.user.email, "a good password")),
    "the old one is dead",
  );
});

test("a reset revokes every session that account had", async () => {
  const who = await signedInAgent(baseUrl, context);
  await (
    await post(`/admin/users/${who.user.id}/reset`, {}, admin)
  ).body?.cancel();
  const token = await linkFor(who.user.email);

  const set = await fetch(`${baseUrl}/set-password/${token}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "a brand new password" }).toString(),
  });
  await set.body?.cancel();

  const stale = await fetch(`${baseUrl}/history`, {
    redirect: "manual",
    headers: { Cookie: who.cookie },
  });
  await stale.body?.cancel();
  assert.equal(
    stale.status,
    302,
    "a reset is what happens when somebody lost control of a session",
  );
});

test("a reset revokes an outstanding invite, so only one link is live", async () => {
  await (
    await post(
      "/admin/users",
      { email: "both@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const invite = await linkFor("both@example.com");

  const account = context.users.findByEmail("both@example.com");
  await (
    await post(`/admin/users/${account.id}/reset`, {}, admin)
  ).body?.cancel();

  const old = await fetch(`${baseUrl}/set-password/${invite}`);
  await old.body?.cancel();
  assert.equal(
    old.status,
    404,
    "both do the same job; two live links is one too many",
  );
});

test("a member cannot issue a reset for anybody, themselves included", async () => {
  for (const target of [member.user.id, admin.user.id]) {
    const response = await post(`/admin/users/${target}/reset`, {}, member);
    await response.body?.cancel();
    assert.equal(response.status, 404, `target ${target}`);
  }
});

test("creating an account sends the invite it used to make an admin copy", async () => {
  await (
    await post(
      "/admin/users",
      { email: "mailed@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();

  const sent = context.mailer.sent.at(-1);
  assert.equal(sent.to, "mailed@example.com");
  assert.match(sent.subject, /account/i);

  const token = sent.text.match(/\/set-password\/([A-Za-z0-9_-]+)/)[1];
  const response = await fetch(`${baseUrl}/set-password/${token}`);
  await response.body?.cancel();
  assert.equal(response.status, 200);
});

test("the link stays on the page as well, so a bounce is recoverable", async () => {
  await (
    await post(
      "/admin/users",
      { email: "bounced@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();

  assert.ok(
    await linkFor("bounced@example.com"),
    "the users table still shows it",
  );
});

test("issuing a reset sends the reset message, not the invite one", async () => {
  await (
    await post(`/admin/users/${member.user.id}/reset`, {}, admin)
  ).body?.cancel();

  const sent = context.mailer.sent.at(-1);
  assert.match(sent.subject, /reset/i);
  assert.equal(sent.to, member.user.email);
});

test("a relay that refuses does not stop the account being created", async () => {
  const failing = createAppContext({
    config: testConfig,
    db,
    client: {},
    mailer: {
      send: async () => {
        throw new Error("relay refused");
      },
      describe: () => "a relay that is down",
    },
    logger: createMemoryLogger(),
  });
  const other = createApp(failing).listen(0);
  await new Promise((resolve) => other.once("listening", resolve));
  const url = `http://127.0.0.1:${other.address().port}`;

  try {
    const response = await fetch(`${url}/admin/users`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
      },
      body: new URLSearchParams({
        email: "refused@example.com",
        role: "user",
      }).toString(),
    });
    await response.body?.cancel();

    assert.equal(response.status, 302, "the admin is redirected as always");
    assert.ok(
      context.users.findByEmail("refused@example.com"),
      "and the account exists",
    );
    assert.ok(
      await linkFor("refused@example.com"),
      "with its link still on the page",
    );
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
});

test("an invite link is copyable even when PUBLIC_URL is unset", async () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-invite-origin-"),
  );
  const config = createConfig({
    DATABASE_PATH: path.join(dir, "test.sqlite"),
    OPENAI_API_KEY: "test-key-not-used",
    COOKIE_SECURE: "false",
  });
  const database = openDatabase(config.db.file);
  const local = createAppContext({
    config,
    db: database,
    client: {},
    mailer: createMemoryMailer(),
    logger: createMemoryLogger(),
  });
  const listener = createApp(local).listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const origin = `http://127.0.0.1:${listener.address().port}`;

  try {
    assert.equal(
      config.publicUrl,
      null,
      "this instance has no configured origin",
    );
    const operator = await signedInAgent(origin, local, { role: "admin" });

    await fetch(`${origin}/admin/users`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: operator.cookie,
      },
      body: new URLSearchParams({
        email: "invited@example.com",
        credits: "0",
      }).toString(),
    });

    const html = await (
      await fetch(`${origin}/admin/users`, {
        headers: { Cookie: operator.cookie },
      })
    ).text();

    assert.match(
      html,
      /value="http:\/\/127\.0\.0\.1:\d+\/set-password\//,
      "the link carries an origin",
    );
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("behind a trusted proxy the link carries the public domain", async () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-invite-proxy-"),
  );
  const config = createConfig({
    DATABASE_PATH: path.join(dir, "test.sqlite"),
    OPENAI_API_KEY: "test-key-not-used",
    COOKIE_SECURE: "false",
    TRUST_PROXY: "1",
  });
  const database = openDatabase(config.db.file);
  const local = createAppContext({
    config,
    db: database,
    client: {},
    mailer: createMemoryMailer(),
    logger: createMemoryLogger(),
  });
  const listener = createApp(local).listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const origin = `http://127.0.0.1:${listener.address().port}`;

  try {
    const operator = await signedInAgent(origin, local, { role: "admin" });
    const forwarded = {
      Cookie: operator.cookie,
      "X-Forwarded-Proto": "https",
      "X-Forwarded-Host": "promptsmith.example",
    };

    await fetch(`${origin}/admin/users`, {
      method: "POST",
      redirect: "manual",
      headers: {
        ...forwarded,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        email: "proxied@example.com",
        credits: "0",
      }).toString(),
    });

    const html = await (
      await fetch(`${origin}/admin/users`, { headers: forwarded })
    ).text();

    assert.match(html, /value="https:\/\/promptsmith\.example\/set-password\//);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the credentials router carries its own guard, not a neighbour's", async () => {
  const alone = express();
  alone.engine("ejs", ejs.renderFile);
  alone.set("view engine", "ejs");
  alone.set("views", path.join(ROOT_DIR, "views"));
  alone.use(express.urlencoded({ extended: false }));
  alone.use(sessionMiddleware(context.auth));
  alone.use(createAdminCredentialsRouter(context));

  const listener = alone.listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${listener.address().port}/admin/users/${admin.user.id}/reset`;
    const response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: member.cookie },
    });
    await response.body?.cancel();

    assert.equal(
      response.status,
      404,
      "a member cannot mint a reset link for an admin",
    );
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("the invite page closes every element it opens", async () => {
  await (
    await post(
      "/admin/users",
      { email: "balanced@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("balanced@example.com");
  const html = await (await fetch(`${baseUrl}/set-password/${token}`)).text();

  const opened = html.match(/<div\b/g)?.length ?? 0;
  const closed = html.match(/<\/div>/g)?.length ?? 0;
  assert.equal(closed, opened, `${opened} divs opened, ${closed} closed`);
});

test("the form sits inside the card, as it does on every other form in the app", async () => {
  await (
    await post(
      "/admin/users",
      { email: "carded@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("carded@example.com");
  const html = await (await fetch(`${baseUrl}/set-password/${token}`)).text();

  const card = html.indexOf('<div class="card">');
  const form = html.indexOf('<form method="post"');
  assert.ok(card !== -1 && form !== -1, "both are on the page");
  assert.ok(card < form, "the card opens before the form");

  let depth = 0;
  let cardCloses = -1;
  for (const tag of html.slice(card).matchAll(/<div\b|<\/div>/g)) {
    depth += tag[0] === "</div>" ? -1 : 1;
    if (depth === 0) {
      cardCloses = card + tag.index;
      break;
    }
  }

  assert.ok(cardCloses !== -1, "the card is closed at all");
  assert.ok(
    cardCloses > html.indexOf("</form>"),
    "and closes after the form, so the form is on card ground rather than bare page",
  );
});

test("the address is a field a password manager can read, not a line of prose", async () => {
  await (
    await post(
      "/admin/users",
      { email: "manager@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("manager@example.com");
  const html = await (await fetch(`${baseUrl}/set-password/${token}`)).text();

  const field = /<input[^>]*id="email"[^>]*>/.exec(html)?.[0];
  assert.ok(field, "the address is an input");
  assert.match(field, /name="email"/);
  assert.match(field, /type="email"/);
  assert.match(field, /autocomplete="username"/);
  assert.match(field, /readonly/);
  assert.match(field, /value="manager@example\.com"/);
  assert.doesNotMatch(
    field,
    /disabled/,
    "a disabled field is skipped by the managers",
  );

  assert.match(
    html,
    /autocomplete="new-password"/,
    "and the other half of the pair is still declared",
  );
});

test("the posted address is ignored, because the token says whose account this is", async () => {
  await (
    await post(
      "/admin/users",
      { email: "owner@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  await (
    await post(
      "/admin/users",
      { email: "bystander@example.com", role: "user" },
      admin,
    )
  ).body?.cancel();
  const token = await linkFor("owner@example.com");

  const set = await fetch(`${baseUrl}/set-password/${token}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      password: "a password of my own",
      email: "bystander@example.com",
    }).toString(),
  });
  await set.body?.cancel();

  assert.equal(set.status, 302);
  assert.ok(
    await canSignIn("owner@example.com", "a password of my own"),
    "the token won",
  );
  assert.ok(
    !(await canSignIn("bystander@example.com", "a password of my own")),
    "and the address in the body reached nobody",
  );
});
