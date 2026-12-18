import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { createMemoryMailer } from "../../lib/mailer.js";
import { MAX_MESSAGE } from "../../domain/contact.js";
import { contentDefaults } from "../../domain/content/index.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-contact-"));
const env = {
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  MAIL_ENABLED: "true",
  MAIL_FROM: "promptsmith@example.test",
  MAIL_OPERATOR: "operator@example.test",
};
const testConfig = createConfig(env);

let server;
let baseUrl;
let db;
let context;
let mailer;

before(async () => {
  db = openDatabase(testConfig.db.file);
  mailer = createMemoryMailer();
  context = createAppContext({ config: testConfig, db, client: {}, mailer });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function send(fields) {
  const response = await fetch(`${baseUrl}/contact`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: response.status, html: await response.text() };
}

const good = {
  email: "stranger@example.com",
  subject: "Hello",
  message: "A question.",
};

test("the page is reachable without an account, and asks to be indexed", async () => {
  const response = await fetch(`${baseUrl}/contact`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /<form/);
  assert.doesNotMatch(html, /noindex/);
});

test("a sent message says so, and reaches the operator", async () => {
  const { html } = await send(good);

  assert.match(html, /sent/i);
  const last = mailer.sent.at(-1);
  assert.equal(last.to, testConfig.mail.operator);
});

test("the visitor's address goes in the body, never in a header", async () => {
  await send({ ...good, email: "stranger@example.com" });

  const last = mailer.sent.at(-1);
  assert.match(
    last.text,
    /stranger@example\.com/,
    "their address is in the body",
  );
  assert.equal(
    last.replyTo,
    undefined,
    "and never in a header a stranger controls",
  );
  for (const [field, value] of Object.entries(last)) {
    if (field === "text" || field === "html") continue;
    assert.doesNotMatch(
      String(value),
      /stranger@example\.com/,
      `it reached ${field}`,
    );
  }
});

test("a header injection attempt is inert", async () => {
  await send({
    ...good,
    email: "a@b.co\nBcc: victim@example.com",
    subject: "x\r\nBcc: victim@example.com",
  });

  const last = mailer.sent.at(-1);
  assert.doesNotMatch(JSON.stringify(last), /Bcc:/i);
});

test("an oversized field sends nothing, and says which field", async () => {
  const before = mailer.sent.length;

  const { html } = await send({
    ...good,
    message: "x".repeat(MAX_MESSAGE + 1),
  });

  assert.match(html, /too long/i);
  assert.equal(mailer.sent.length, before, "nothing was sent");
});

test("a refused message comes back as it was typed", async () => {
  const { html } = await send({
    ...good,
    email: "not an address",
    message: "Worth keeping.",
  });

  assert.match(html, /Worth keeping\./, "the message survives the refusal");
  assert.match(html, /Hello/, "and so does the subject");
});

test("the form is rate limited, and the page says how long", async () => {
  context.settings.set("contact_rate_max", 2, null);
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) await send(good);

    const { status, html } = await send(good);

    assert.equal(status, 429);
    assert.match(html, /too many/i);
    assert.match(html, /\d+ seconds?/i);
  } finally {
    context.settings.set("contact_rate_max", 5, null);
  }
});

test("with no operator address there is no form at all", async () => {
  const silentDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-contact-off-"),
  );
  const silentConfig = createConfig({
    ...env,
    DATABASE_PATH: path.join(silentDir, "test.sqlite"),
    MAIL_OPERATOR: "",
  });
  const silentDb = openDatabase(silentConfig.db.file);
  const silent = createAppContext({
    config: silentConfig,
    db: silentDb,
    client: {},
    mailer: createMemoryMailer(),
  });
  const listener = createApp(silent).listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));

  try {
    const url = `http://127.0.0.1:${listener.address().port}/contact`;
    const html = await (await fetch(url)).text();

    assert.doesNotMatch(html, /<form/);

    const posted = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(good).toString(),
    });
    assert.equal(
      posted.status,
      404,
      "and the route is not there to be posted to",
    );
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    silentDb.close();
    fs.rmSync(silentDir, { recursive: true, force: true });
  }
});

test("a send that fails still tells the visitor what happened", async () => {
  const failing = {
    send: async () => ({ ok: false, error: "connection refused" }),
    describe: () => "failing",
  };
  const failDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-contact-fail-"),
  );
  const failConfig = createConfig({
    ...env,
    DATABASE_PATH: path.join(failDir, "test.sqlite"),
  });
  const failDb = openDatabase(failConfig.db.file);
  const listener = createApp(
    createAppContext({
      config: failConfig,
      db: failDb,
      client: {},
      mailer: failing,
    }),
  ).listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));

  try {
    const response = await fetch(
      `http://127.0.0.1:${listener.address().port}/contact`,
      {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(good).toString(),
      },
    );
    const html = await response.text();

    assert.doesNotMatch(
      html,
      /Message sent/i,
      "it must not claim a message went",
    );
    assert.match(html, /could not be sent/i);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    failDb.close();
    fs.rmSync(failDir, { recursive: true, force: true });
  }
});

test("the page is clay, and borrows nothing from the dashboard", async () => {
  const clay = fs.readFileSync(
    path.resolve(root, "public/css/app.css"),
    "utf8",
  );
  const dashboard = fs.readFileSync(
    path.resolve(root, "public/css/dashboard.css"),
    "utf8",
  );

  const defines = (sheet, token) =>
    new RegExp(
      `\\.${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`,
    ).test(sheet.replaceAll("\\", ""));

  const html = await (await fetch(`${baseUrl}/contact`)).text();
  const used = new Set(
    [...html.matchAll(/class="([^"]*)"/g)]
      .flatMap((match) => match[1].split(/\s+/))
      .filter(Boolean),
  );

  const wrong = [...used].filter(
    (token) => !defines(clay, token) && defines(dashboard, token),
  );
  assert.deepEqual(
    wrong,
    [],
    `dashboard classes on a clay page: ${wrong.join(", ")}`,
  );

  const sheets = [...html.matchAll(/href="(\/css\/[\w.]+)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(sheets, ["/css/app.css"]);
});

test("the contact page renders stored copy, including the panel beside the form", async () => {
  const document = {
    ...contentDefaults().contact,
    aside: {
      heading: "Before you write",
      body: "A body the operator changed.",
    },
    cta: "Send it",
  };
  context.content.write("contact", document, { by: null });

  const html = await (await fetch(`${baseUrl}/contact`)).text();

  assert.match(html, /A body the operator changed\./);
  assert.match(html, /Send it/);
  assert.match(html, /<form/, "and the form is still there");
});

test("the operator address can be changed from the settings page, without a restart", async () => {
  const before = await fetch(`${baseUrl}/contact`);
  assert.equal(before.status, 200);

  context.settings.set("mail_operator", "");
  try {
    const closed = await fetch(`${baseUrl}/contact`);
    assert.equal(closed.status, 404, "the same process, a different answer");
    assert.doesNotMatch(await closed.text(), /<form/);

    const posted = await fetch(`${baseUrl}/contact`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(good).toString(),
    });
    assert.equal(posted.status, 404, "and there is nothing to post to either");
  } finally {
    context.settings.set("mail_operator", "operator@example.test");
  }

  const after = await fetch(`${baseUrl}/contact`);
  assert.equal(after.status, 200, "and setting it again brings the page back");
});

test("the master switch closes the contact page too, from the same page", async () => {
  context.settings.set("mail_enabled", false);
  try {
    const response = await fetch(`${baseUrl}/contact`);
    assert.equal(response.status, 404);
  } finally {
    context.settings.set("mail_enabled", true);
  }
});
