import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import ejs from "ejs";
import { createApp } from "../../server.js";
import { createAdminContentRouter } from "../../routes/pages/admin-content.js";
import { createAdminContentHistoryRouter } from "../../routes/pages/admin-content-history.js";
import { sessionMiddleware } from "../../routes/guards.js";
import { shellLocals } from "../../routes/shell.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { signedInAgent } from "../helpers/auth.js";
import { CONTENT_KEYS, contentDefaults } from "../../domain/content/index.js";
import { formFromDocument } from "../../domain/content/form.js";
import {
  formSections,
  carriedFrom,
  formCounts,
} from "../../domain/content/sections.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-admin-content-"),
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

  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const form = (overrides = {}) => ({
  ...formFromDocument("pricing", contentDefaults().pricing),
  ...overrides,
});

async function post(route, fields, who = admin) {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) body.append(name, String(value));
  }
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: body.toString(),
  });
  return {
    status: response.status,
    location: response.headers.get("location"),
    html: await response.text(),
  };
}

async function page(route, who = admin) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: who ? { Cookie: who.cookie } : {},
  });
  return {
    status: response.status,
    location: response.headers.get("location"),
    html: await response.text(),
  };
}

test("every route here is admin-only, and a member gets 404 rather than 403", async () => {
  for (const route of [
    "/admin/content",
    "/admin/content/pricing",
    "/admin/content/pricing/history",
  ]) {
    const { status } = await page(route, member);
    assert.equal(status, 404, route);
  }
  assert.equal(
    (await post("/admin/content/pricing", form(), member)).status,
    404,
  );
});

test("the history router carries its own guard too", async () => {
  const alone = express();
  alone.engine("ejs", ejs.renderFile);
  alone.set("view engine", "ejs");
  alone.set("views", "views");
  alone.use(express.urlencoded({ extended: false }));
  alone.use(sessionMiddleware(context.auth));
  alone.use(shellLocals(context));
  alone.use(createAdminContentHistoryRouter(context));

  const listener = alone.listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${listener.address().port}/admin/content/pricing/history`;
    const response = await fetch(url, { headers: { Cookie: member.cookie } });
    await response.body?.cancel();

    assert.equal(response.status, 404);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("the router carries its own guard, not a neighbour's", async () => {
  const alone = express();
  alone.engine("ejs", ejs.renderFile);
  alone.set("view engine", "ejs");
  alone.set("views", "views");
  alone.use(express.urlencoded({ extended: false }));
  alone.use(sessionMiddleware(context.auth));
  alone.use(shellLocals(context));
  alone.use(createAdminContentRouter(context));

  const listener = alone.listen(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${listener.address().port}/admin/content`;
    const response = await fetch(url, { headers: { Cookie: member.cookie } });

    assert.equal(response.status, 404);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("the editor renders the stored values, in dollars", async () => {
  const { status, html } = await page("/admin/content/pricing");

  assert.equal(status, 200);
  assert.match(html, /value="19"/, "a price is shown as dollars, not cents");
  assert.match(html, /Pay for evaluations, not seats/);
});

test("a save that fails validation writes nothing, and returns what was typed", async () => {
  const before = context.content.revisions("pricing").length;

  const { html } = await post(
    "/admin/content/pricing",
    form({ "plans.1.cents": "19.999" }),
  );

  assert.match(html, /whole/i, "it says what is wrong");
  assert.match(html, /19\.999/, "and gives back what was typed");
  assert.equal(
    context.content.revisions("pricing").length,
    before,
    "nothing was written",
  );
});

test("a good save is live on the next request", async () => {
  await post("/admin/content/pricing", form({ "plans.1.cents": "29" }));

  const { html } = await page("/pricing", null);

  assert.match(html, /\$29/);
});

test("preview renders the real page from unsaved values, and saves nothing", async () => {
  const before = context.content.read("pricing");

  const { html } = await post(
    "/admin/content/pricing/preview",
    form({ heading: "Unsaved heading" }),
  );

  assert.match(html, /Unsaved heading/);
  assert.deepEqual(
    context.content.read("pricing"),
    before,
    "and changed nothing",
  );
});

test("history lists what changed, and restores behind a confirmation", async () => {
  await post("/admin/content/pricing", form({ heading: "First heading" }));
  await post("/admin/content/pricing", form({ heading: "Second heading" }));

  const history = await page("/admin/content/pricing/history");
  assert.match(
    history.html,
    /First heading/,
    "the replaced version is readable",
  );

  const [newest] = context.content.revisions("pricing");
  const confirm = await page(`/admin/content/pricing/restore/${newest.id}`);
  assert.equal(confirm.status, 200);
  assert.match(
    confirm.html,
    /restore/i,
    "a confirmation page, not a bare link",
  );

  const done = await post(`/admin/content/pricing/restore/${newest.id}`, {
    confirm: "yes",
  });
  assert.equal(done.status, 302);
  assert.equal(context.content.read("pricing").heading, newest.value.heading);
});

test("restoring a revision that is not there is a 404, not a crash", async () => {
  assert.equal(
    (await page("/admin/content/pricing/restore/98765")).status,
    404,
  );
  assert.equal(
    (await post("/admin/content/pricing/restore/98765", { confirm: "yes" }))
      .status,
    404,
  );
});

test("an unknown content key is a 404 rather than an editor for nothing", async () => {
  assert.equal((await page("/admin/content/nonsense")).status, 404);
});

test("every editable page has an editor, and it renders", async () => {
  for (const key of CONTENT_KEYS) {
    const { status, html } = await page(`/admin/content/${key}`);

    assert.equal(status, 200, key);
    assert.match(html, /<form/, key);
  }
});

test("a plan can be switched off, and then the page does not show it", async () => {
  const fields = form();
  delete fields["plans.2.enabled"];

  await post("/admin/content/pricing", fields);
  const { html } = await page("/pricing", null);

  assert.doesNotMatch(
    html,
    /One standard, many hands/,
    "the switched-off plan is gone",
  );
  assert.match(html, /Prompts every day/, "and the others are still there");
});

test("a switched-off plan is kept, not deleted", async () => {
  const fields = form();
  delete fields["plans.2.enabled"];
  await post("/admin/content/pricing", fields);

  const stored = context.content.read("pricing");

  assert.equal(stored.plans.length, 3, "it is still in the document");
  assert.equal(stored.plans[2].enabled, false);
  const { html } = await page("/admin/content/pricing");
  assert.match(html, /Team/, "and still editable");
});

test("a fourth switched-on plan is refused, saying what the limit is", async () => {
  const { html } = await post("/admin/content/pricing", {
    ...form(),
    "plans.count": "4",
    "plans.3.id": "extra",
    "plans.3.name": "Extra",
    "plans.3.blurb": "One too many",
    "plans.3.cents": "99",
    "plans.3.credits": "10",
    "plans.3.cadence": "month",
    "plans.3.features": "Something",
    "plans.3.enabled": "on",
  });

  assert.match(html, /three/i);
});

test("adding a plan from the editor stores nothing until it is saved", async () => {
  const before = context.content.read("pricing").plans.length;

  const { status, html } = await post("/admin/content/pricing/rows/add", {
    ...form(),
    row: "plans",
  });

  assert.equal(status, 200);
  assert.match(html, /value="4"/, "the form now describes four plans");
  assert.equal(
    context.content.read("pricing").plans.length,
    before,
    "and nothing was written",
  );
});

test("removing a plan asks first, and only then drops it from the form", async () => {
  const confirm = await post("/admin/content/pricing/rows/remove", {
    ...form(),
    row: "plans:2",
  });

  assert.equal(confirm.status, 200);
  assert.match(
    confirm.html,
    /Remove this plan\?/,
    "the confirmation page, not the editor",
  );
  assert.match(
    confirm.html,
    /name="plans.count" value="3"/,
    "with the plan still in the form",
  );
  assert.equal(
    context.content.read("pricing").plans.length,
    3,
    "nothing has happened yet",
  );

  const done = await post("/admin/content/pricing/rows/remove", {
    ...form(),
    row: "plans:2",
    confirm: "yes",
  });

  assert.match(
    done.html,
    /name="plans.count" value="2"/,
    "the form is down to two plans",
  );
  assert.equal(
    context.content.read("pricing").plans.length,
    3,
    "and still nothing was written",
  );
});

test("cancelling a removal keeps the edits made before it was asked", async () => {
  const { html } = await post("/admin/content/pricing/edit", {
    ...form(),
    heading: "An edit part way through",
  });

  assert.match(html, /An edit part way through/);
  assert.notEqual(
    context.content.read("pricing").heading,
    "An edit part way through",
  );
});

test("a row can be added and moved from the editor, and nothing is stored", async () => {
  const before = context.content.read("pricing").billing.entries.length;
  const revisions = context.content.revisions("pricing").length;

  const added = await post("/admin/content/pricing/rows/add", {
    ...form(),
    row: "billing.entries",
  });
  assert.match(added.html, /name="billing.entries.count" value="5"/);

  const moved = await post("/admin/content/pricing/rows/move", {
    ...form(),
    row: "billing.entries:0:down",
  });
  const first = moved.html.indexOf("Do credits expire?");
  const second = moved.html.indexOf("What counts as one evaluation?");
  assert.ok(first > 0 && first < second, "the second question is now first");

  assert.equal(
    context.content.read("pricing").billing.entries.length,
    before,
    "nothing was written",
  );
  assert.equal(
    context.content.revisions("pricing").length,
    revisions,
    "and no revision was appended",
  );
});

test("removing a row asks first, and says which row", async () => {
  const confirm = await post("/admin/content/pricing/rows/remove", {
    ...form(),
    row: "billing.entries:1",
  });

  assert.match(confirm.html, /Remove this/i);
  assert.match(
    confirm.html,
    /Do credits expire\?/,
    "the row it is about to remove",
  );
  assert.equal(
    context.content.read("pricing").billing.entries.length,
    4,
    "nothing has happened yet",
  );
});

test("a reordered list is in the new order on the public page after saving", async () => {
  const fields = form();
  const swapped = {
    ...fields,
    "billing.entries.0.question": fields["billing.entries.1.question"],
    "billing.entries.0.id": fields["billing.entries.1.id"],
    "billing.entries.0.answer": fields["billing.entries.1.answer"],
    "billing.entries.1.question": fields["billing.entries.0.question"],
    "billing.entries.1.id": fields["billing.entries.0.id"],
    "billing.entries.1.answer": fields["billing.entries.0.answer"],
  };

  await post("/admin/content/pricing", swapped);
  const { html } = await page("/pricing", null);

  assert.ok(
    html.indexOf("Do credits expire?") <
      html.indexOf("What counts as one evaluation?"),
    "the page shows the operator order",
  );
});

test("a row operation naming something that is not a list is a 404", async () => {
  for (const list of ["heading", "nonsense", "topUp"]) {
    const response = await post("/admin/content/pricing/rows/add", {
      ...form(),
      row: list,
    });
    assert.equal(response.status, 404, list);
  }
});

test("every page previews as itself, not as one particular page", async () => {
  for (const key of CONTENT_KEYS) {
    const fields = formFromDocument(key, contentDefaults()[key]);
    const { status, html } = await post(`/admin/content/${key}/preview`, {
      ...fields,
      heading: `Unsaved ${key} heading`,
    });

    assert.equal(status, 200, key);
    assert.match(html, new RegExp(`Unsaved ${key} heading`), key);
  }
});

test("every page has a history, whatever shape its document is", async () => {
  for (const key of CONTENT_KEYS) {
    const { status } = await page(`/admin/content/${key}/history`);
    assert.equal(status, 200, key);
  }
});

test("the history says what changed in terms of the page it belongs to", async () => {
  const document = {
    ...contentDefaults().help,
    heading: "A help heading that was replaced",
  };
  context.content.write("help", document, { by: admin.user.id });
  context.content.write("help", contentDefaults().help, {
    note: "put it back",
    by: admin.user.id,
  });

  const { html } = await page("/admin/content/help/history");

  assert.match(
    html,
    /A help heading that was replaced/,
    "the version it replaced",
  );
  assert.match(html, /put it back/, "and the note that replaced it");
  assert.match(html, /topics/i, "with something about what the document holds");
});

test("restoring any page shows a confirmation, not a stack trace", async () => {
  for (const key of CONTENT_KEYS) {
    const document = { ...contentDefaults()[key], heading: `${key} v1` };
    context.content.write(key, document, { by: admin.user.id });
    context.content.write(key, contentDefaults()[key], { by: admin.user.id });

    const [newest] = context.content.revisions(key);
    const { status, html } = await page(
      `/admin/content/${key}/restore/${newest.id}`,
    );

    assert.equal(status, 200, key);
    assert.match(html, new RegExp(`${key} v1`), key);
  }
});

test("an editor shows one part at a time, with a way to the others", async () => {
  const { status, html } = await page("/admin/content/landing");

  assert.equal(status, 200);
  assert.match(html, /Front page/, "the first part is named after the page");
  assert.match(
    html,
    /href="\/admin\/content\/landing\/part\/scored"/,
    "and the others are linked",
  );
  assert.ok(
    !html.includes('id="f-scored-items-0-name"'),
    "another part is not editable here",
  );
  assert.match(
    html,
    /name="scored.items.0.name"/,
    "but it is carried, so a save keeps it",
  );
});

test("saving one part keeps every other part exactly as it was", async () => {
  const before = context.content.read("landing");

  const values = formFromDocument("landing", before);
  const shown = formSections("landing", values)
    .filter((section) => section.part?.slug === "gate")
    .flatMap((section) => section.fields.map((field) => field.name));
  const body = { part: "gate" };
  for (const { name, value } of carriedFrom(
    formSections("landing", values),
    values,
    "gate",
  )) {
    body[name] = value;
  }
  for (const { name, value } of formCounts("landing", values))
    body[name] = value;
  for (const name of shown) body[name] = values[name];
  body["gate.heading"] = "A heading only this part shows";

  await post("/admin/content/landing", body);
  const after = context.content.read("landing");

  assert.equal(after.gate.heading, "A heading only this part shows");
  assert.deepEqual(after.scored, before.scored, "the scored list survived");
  assert.deepEqual(after.levels, before.levels, "and so did the levels");
  assert.equal(after.heading, before.heading, "and the page heading");
});

test("a row operation comes back to the part it was pressed on", async () => {
  const part = await page("/admin/content/landing/part/scored");
  const fields = Object.fromEntries(
    [...part.html.matchAll(/name="([^"]+)"[^>]*value="([^"]*)"/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );

  const { html } = await post("/admin/content/landing/rows/add", {
    ...fields,
    part: "scored",
    row: "scored.items",
  });

  assert.match(
    html,
    /id="f-scored-items-8-name"/,
    "the new row is editable on the page",
  );
  assert.ok(
    !html.includes('id="f-gate-heading"'),
    "and we are still on the scored part",
  );
});

test("an unknown part is a 404, not an empty form", async () => {
  assert.equal(
    (await page("/admin/content/landing/part/nonsense")).status,
    404,
  );
});

test("a page with only one part offers no part strip at all", async () => {
  const single = await page("/admin/content/notFound");
  assert.equal(single.status, 200);
  assert.ok(
    !single.html.includes("Sections of this page"),
    "no strip on a one-part page",
  );
  assert.match(single.html, /id="f-heading"/, "and its fields are there");

  const many = await page("/admin/content/landing");
  assert.match(
    many.html,
    /Sections of this page/,
    "but a page with parts has one",
  );
});

test("each part has one address, and the first part is the editor itself", async () => {
  const editor = await page("/admin/content/pricing");
  assert.match(
    editor.html,
    /href="\/admin\/content\/pricing"/,
    "the first part links to the editor",
  );
  assert.ok(
    !editor.html.includes("/admin/content/pricing/part/page"),
    "not to a second address for it",
  );

  const duplicate = await page("/admin/content/pricing/part/page");
  assert.equal(duplicate.status, 302, "and that second address redirects");
  assert.equal(duplicate.location, "/admin/content/pricing");
});

test("every screen under page content offers the way back to the list", async () => {
  const [newest] = context.content.revisions("pricing");
  const routes = ["/admin/content/pricing", "/admin/content/pricing/history"];
  if (newest) routes.push(`/admin/content/pricing/restore/${newest.id}`);

  for (const route of routes) {
    const { html } = await page(route);
    assert.match(html, /href="\/admin\/content"/, route);
  }
});

test("a preview shows the calls to action, not the administrator previewing it", async () => {
  const { html } = await post("/admin/content/pricing/preview", form());

  assert.match(html, /href="\/signup"/);
  assert.doesNotMatch(
    html,
    /\/billing\/subscribe/,
    "and never a live checkout form",
  );
});
