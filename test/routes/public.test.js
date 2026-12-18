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
import { QUESTIONS, HELP_TOPICS } from "../../domain/content/defaults.js";
import {
  contentDefaults,
  validateContent,
} from "../../domain/content/index.js";
import { createContentRepository } from "../../db/content.repository.js";
import { formFromDocument } from "../../domain/content/form.js";
import {
  withRowAdded,
  withRowRemoved,
  withRowMoved,
} from "../../domain/content/rows.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-public-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "https://p.example.test",
});

let server;
let baseUrl;
let db;
let context;
let member;
let admin;

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    mailer: createMemoryMailer(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  member = await signedInAgent(baseUrl, context);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function post(route, fields) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: who ? { Cookie: who.cookie } : {},
  });
  return {
    status: response.status,
    html: await response.text(),
    location: response.headers.get("location"),
  };
}

test("a page is private unless it says otherwise", async () => {
  for (const route of ["/history", "/prompts", "/account/password", "/admin"]) {
    const { html } = await page(route, admin);
    assert.match(html, /name="robots" content="noindex"/, route);
  }
});

test("a stranger can reach the front page, and it can be found", async () => {
  const { status, html } = await page("/");

  assert.equal(status, 200);
  assert.doesNotMatch(html, /name="robots" content="noindex"/);
});

test("a signed-in visitor is sent to the app", async () => {
  const { status, location } = await page("/", member);

  assert.equal(status, 302);
  assert.equal(location, "/review");
});

test("the app still refuses a stranger", async () => {
  const { status } = await page("/review");
  assert.notEqual(status, 200);
});

test("the app is unchanged for somebody signed in", async () => {
  const { status, html } = await page("/review", member);

  assert.equal(status, 200);
  assert.match(html, /Evaluate a prompt/);
  assert.match(html, /name="robots" content="noindex"/, "still private");
});

test("the landing page takes a prompt from somebody with no account", async () => {
  const { html } = await page("/");

  assert.match(
    html,
    /<form[^>]*method="post"[^>]*action="\/review"/,
    "a real form",
  );
  assert.match(html, /<textarea[^>]*name="prompt"/, "a real field");
  assert.doesNotMatch(html, /readonly/, "and nothing readonly about it");
});

test("a pasted prompt is held, and never put in the URL", async () => {
  const response = await post("/review", {
    prompt: "a prompt from a stranger",
  });
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.equal(
    response.headers.get("location"),
    "/start",
    "nothing of the prompt in it",
  );
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /held=/,
    "held under an opaque token",
  );
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /HttpOnly/,
    "that a script cannot read",
  );
  assert.doesNotMatch(
    response.headers.get("set-cookie") ?? "",
    /a prompt from a stranger/,
  );
});

test("the start page shows what is being held, and leads with registering", async () => {
  const posted = await post("/review", { prompt: "held for the start page" });
  await posted.body?.cancel();
  const cookie = (posted.headers.get("set-cookie") ?? "").split(";")[0];

  const response = await fetch(`${baseUrl}/start`, {
    headers: { Cookie: cookie },
  });
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /held for the start page/, "their own words, shown back");
  assert.match(html, /href="\/signup"/, "registering is offered");
  assert.match(html, /href="\/login"/, "and signing in, quietly");
  assert.match(
    html,
    /name="robots" content="noindex"/,
    "nothing here for a crawler",
  );
});

test("the start page without a held prompt explains rather than erroring", async () => {
  const { status, html } = await page("/start");

  assert.equal(status, 200);
  assert.doesNotMatch(html, /What you pasted/, "nothing is claimed to be held");
  assert.match(html, /href="\/signup"/, "and the way in is still offered");
});

test("a prompt too long to review is refused before anything is held", async () => {
  const response = await post("/review", { prompt: "x".repeat(50_000) });
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /too long/i);
  assert.doesNotMatch(
    response.headers.get("set-cookie") ?? "",
    /held=/,
    "nothing was held",
  );
  assert.match(html, /<textarea/, "and they are back on the form");
});

test("a signed-in visitor posting from the front page goes to the editor", async () => {
  const response = await fetch(`${baseUrl}/review`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: member.cookie,
    },
    body: new URLSearchParams({ prompt: "signed in already" }).toString(),
  });
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/review");
});

test("nothing points at / for a signed-in action", async () => {
  for (const route of ["/review", "/history", "/prompts"]) {
    const { html } = await page(route, member);
    const body = html.slice(html.indexOf("<body"));
    assert.doesNotMatch(
      body,
      /href="\/"[^>]*>\s*(Evaluate a prompt|Evaluate another)/i,
      route,
    );
  }
});

test("the pricing page shows money, not cents", async () => {
  const { status, html } = await page("/pricing");

  assert.equal(status, 200);
  assert.match(html, /\$19/);
  assert.doesNotMatch(html, /1900/, "a raw cent value never reaches the page");
  assert.doesNotMatch(html, /name="robots" content="noindex"/);
});

test("nothing on the pricing page charges anything", async () => {
  const { html } = await page("/pricing");

  assert.doesNotMatch(html, /<form/, "no form, so nothing to post");
  assert.match(html, /href="\/signup"/, "every button leads to signing up");
});

test("the not-found page offers your own work only if you have some", async () => {
  const { cta, signedIn: ownWork } = contentDefaults().notFound;
  const stranger = await page("/no/such/page");
  const withSession = await page("/no/such/page", member);

  assert.equal(stranger.status, 404);
  assert.ok(!stranger.html.includes(ownWork), "not offered to a stranger");
  assert.match(
    stranger.html,
    new RegExp(cta),
    "but the way out is still there",
  );

  assert.ok(
    withSession.html.includes(ownWork),
    "offered to somebody with a session",
  );
});

test("the held prompt is waiting in the editor after signing in", async () => {
  const posted = await post("/review", {
    prompt: "the words they pasted before registering",
  });
  await posted.body?.cancel();
  const held = (posted.headers.get("set-cookie") ?? "").split(";")[0];

  const { status, html } = await (async () => {
    const response = await fetch(`${baseUrl}/review`, {
      redirect: "manual",
      headers: { Cookie: `${member.cookie}; ${held}` },
    });
    return { status: response.status, html: await response.text() };
  })();

  assert.equal(status, 200);
  assert.match(
    html,
    /the words they pasted before registering/,
    "in the editor",
  );
});

test("a held prompt is spent once, so a later visit is not refilled", async () => {
  const posted = await post("/review", { prompt: "spent on first arrival" });
  await posted.body?.cancel();
  const held = (posted.headers.get("set-cookie") ?? "").split(";")[0];
  const headers = { Cookie: `${member.cookie}; ${held}` };

  await (await fetch(`${baseUrl}/review`, { headers })).text();
  const second = await (await fetch(`${baseUrl}/review`, { headers })).text();

  assert.doesNotMatch(
    second,
    /spent on first arrival/,
    "an emptied editor stays empty",
  );
});

test("somebody else’s cookie does not fill your editor", async () => {
  const { status, html } = await page("/review", member);

  assert.equal(status, 200);
  assert.doesNotMatch(html, /the words they pasted before registering/);
});

test("the questions page answers in the open, not behind a control", async () => {
  const { status, html } = await page("/questions");

  assert.equal(status, 200);
  assert.doesNotMatch(html, /<details/, "nothing is collapsed");
  assert.doesNotMatch(
    html,
    /name="robots" content="noindex"/,
    "and it can be found",
  );

  for (const entry of QUESTIONS) {
    assert.ok(html.includes(entry.answer), `${entry.id} is not on the page`);
    assert.match(
      html,
      new RegExp(`id="${entry.id}"`),
      `${entry.id} has no anchor`,
    );
  }
});

test("the help page carries every topic, and a way to reach each", async () => {
  const { status, html } = await page("/help");

  assert.equal(status, 200);
  for (const topic of HELP_TOPICS) {
    assert.ok(html.includes(topic.body), `${topic.id} is not on the page`);
    assert.match(
      html,
      new RegExp(`href="#${topic.id}"`),
      `${topic.id} is not in the contents`,
    );
  }
});

test("both pages are reachable without a session", async () => {
  for (const route of ["/questions", "/help"]) {
    const { status } = await page(route);
    assert.equal(status, 200, route);
  }
});

test("the pricing page renders what is in the store", async () => {
  const document = {
    ...contentDefaults().pricing,
    heading: "A different heading",
  };
  context.content.write("pricing", document, { by: admin.user.id });

  const html = await (await fetch(`${baseUrl}/pricing`)).text();

  assert.match(html, /A different heading/);
});

test("a saved price appears as money, and never as cents", async () => {
  const document = structuredClone(contentDefaults().pricing);
  document.plans[1].cents = 2900;
  context.content.write("pricing", document, { by: admin.user.id });

  const html = await (await fetch(`${baseUrl}/pricing`)).text();

  assert.match(html, /\$29/);
  assert.doesNotMatch(html, /2900/);
});

test("a feature line containing markup is escaped", async () => {
  const document = structuredClone(contentDefaults().pricing);
  document.plans[0].features = ["<script>alert(1)</script>"];
  context.content.write("pricing", document, { by: admin.user.id });

  const html = await (await fetch(`${baseUrl}/pricing`)).text();

  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test("a corrupt row still renders a priced page", async () => {
  db.prepare(
    "UPDATE content_blocks SET value = '{not json' WHERE key = 'pricing'",
  ).run();
  const fresh = createContentRepository(db, {
    logger: { error() {}, warn() {}, info() {} },
  });

  assert.deepEqual(fresh.read("pricing"), contentDefaults().pricing);
});

test("the questions page renders what is in the store, in the operator order", async () => {
  const document = structuredClone(contentDefaults().questions);
  document.entries = document.entries.slice(0, 3);
  document.entries[0].question = "Zebra, and it was moved to the top";
  document.entries[1].question = "Middle question";
  document.entries[2].question = "Apple, and it belongs last";
  context.content.write("questions", document, { by: admin.user.id });

  const { html } = await page("/questions");

  const positions = document.entries.map((entry) =>
    html.indexOf(entry.question),
  );
  assert.ok(
    positions.every((where) => where > 0),
    "every question is on the page",
  );
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions,
    "in the saved order",
  );
});

test("a question containing markup is escaped", async () => {
  const document = structuredClone(contentDefaults().questions);
  document.entries[0].answer = "<script>alert(1)</script>";
  context.content.write("questions", document, { by: admin.user.id });

  const { html } = await page("/questions");

  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test("a corrupt questions row still renders the shipped questions", async () => {
  db.prepare(
    "UPDATE content_blocks SET value = '{not json' WHERE key = 'questions'",
  ).run();
  const fresh = createContentRepository(db, {
    logger: { error() {}, warn() {}, info() {} },
  });

  assert.deepEqual(fresh.read("questions"), contentDefaults().questions);
});

test("the scored list is the operator's, and the levels are not", async () => {
  const more = structuredClone(contentDefaults().landing);
  more.scored.items.push({
    name: "A ninth thing",
    body: "Added by the operator.",
  });
  assert.equal(
    validateContent("landing", more).ok,
    true,
    "nine scored items is fine",
  );

  const levels = structuredClone(contentDefaults().landing);
  levels.levels.items.push({
    band: "11",
    name: "Beyond",
    fam: "green",
    body: "Not a level.",
  });
  const refused = validateContent("landing", levels);

  assert.equal(refused.ok, false, "a fifth level is not");
  assert.match(refused.error, /four/i);
});

test("a fixed list refuses every row operation, while its neighbour moves", () => {
  const landing = formFromDocument("landing", contentDefaults().landing);

  assert.equal(withRowAdded("landing", landing, "levels.items"), null);
  assert.equal(withRowRemoved("landing", landing, "levels.items", 0), null);
  assert.equal(
    withRowMoved("landing", landing, "levels.items", 0, "down"),
    null,
  );

  assert.notEqual(
    withRowMoved("landing", landing, "scored.items", 0, "down"),
    null,
  );
});

test("the front page renders stored copy throughout", async () => {
  const document = structuredClone(contentDefaults().landing);
  document.heading = "A heading the operator wrote";
  document.gate.note = "A promise the operator wrote";
  document.scored.items[0].name = "The first thing scored";
  document.levels.items[0].name = "A renamed level";
  context.content.write("landing", document, { by: admin.user.id });

  const { html } = await page("/");

  for (const text of [
    "A heading the operator wrote",
    "A promise the operator wrote",
    "The first thing scored",
    "A renamed level",
  ]) {
    assert.match(html, new RegExp(text));
  }
});

test("the help page renders stored topics, in the stored order", async () => {
  const document = structuredClone(contentDefaults().help);
  document.topics = document.topics.slice(0, 3);
  document.topics[0].title = "Zebra topic";
  document.topics[2].title = "Apple topic";
  context.content.write("help", document, { by: admin.user.id });

  const { html } = await page("/help");

  const positions = document.topics.map((topic) => html.indexOf(topic.title));
  assert.ok(positions.every((where) => where > 0));
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions,
    "in the saved order",
  );
});

test("the public pages load one script, and the review flow keeps its own", async () => {
  for (const route of ["/", "/pricing", "/help", "/questions"]) {
    const { html } = await page(route);
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(
      (match) => match[1],
    );

    assert.deepEqual(scripts, ["/js/page.js"], route);
    assert.match(
      html,
      /id="to-top"[^>]*hidden/,
      `${route} hides the button until the script runs`,
    );
  }
});

test("the help and questions anchors survive with no script at all", async () => {
  const help = await page("/help");
  const ids = [
    ...help.html.matchAll(/id="([a-z0-9-]+)" ?class="[^"]*scroll-target/g),
  ].map((m) => m[1]);
  const links = [...help.html.matchAll(/href="#([a-z0-9-]+)"/g)].map(
    (m) => m[1],
  );

  assert.ok(links.length > 0, "the page offers in-page links");
  for (const link of links) {
    assert.ok(
      help.html.includes(`id="${link}"`),
      `#${link} points at something`,
    );
  }
});

test("the public nav offers evaluating only to somebody who can", async () => {
  const stranger = await page("/pricing");
  assert.ok(
    !stranger.html.includes('href="/review"'),
    "not offered to a stranger",
  );
  assert.match(stranger.html, /href="\/"/, "and the way back is still there");

  const signedIn = await page("/pricing", member);
  assert.match(
    signedIn.html,
    /href="\/review"/,
    "offered to somebody with a session",
  );
});

test("a signed-in visitor is offered their dashboard, not the editor", async () => {
  const { html } = await page("/pricing", member);
  const strong = html.slice(html.indexOf("page-pill-strong"));
  const label = strong
    .slice(strong.indexOf(">") + 1, strong.indexOf("</a>"))
    .trim();

  assert.match(
    strong,
    /^[^<]*href="\/dashboard"|href="\/dashboard"/,
    "it goes to the dashboard",
  );
  assert.equal(label, "Dashboard");

  const stranger = await page("/pricing");
  assert.match(
    stranger.html,
    /page-pill-strong" href="\/login">Log in/,
    "and a stranger is offered sign-in",
  );
});

test("the signed-out pages offer a way back to the site", async () => {
  for (const route of ["/login", "/signup", "/no/such/page"]) {
    const { html } = await page(route);

    for (const link of ["/", "/pricing", "/help", "/questions"]) {
      assert.match(
        html,
        new RegExp(`href="${link}"`),
        `${route} offers ${link}`,
      );
    }
  }
});

test("the signed-out pages wear the same shell as the rest of the site", async () => {
  for (const route of ["/login", "/signup", "/no/such/page"]) {
    const { html } = await page(route);

    assert.match(html, /class="page-head"/, `${route} has the site header`);
    assert.match(html, /class="page-foot"/, `${route} has the site footer`);
    assert.deepEqual(
      [...html.matchAll(/href="(\/css\/[\w.]+)"/g)].map((match) => match[1]),
      ["/css/app.css"],
      `${route} is clay, and nothing else`,
    );
  }

  const login = await page("/login");
  assert.ok(
    !login.html.includes("page-pill-strong"),
    "and sign-in does not offer itself",
  );
});

test("a signed-out visitor is offered an account, not a checkout", async () => {
  const response = await fetch(`${baseUrl}/pricing`);
  const body = await response.text();

  assert.match(body, /href="\/signup"/);
  assert.doesNotMatch(body, /\/billing\/subscribe/);
});
