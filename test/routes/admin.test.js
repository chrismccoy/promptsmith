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
import { SETTING_SCHEMAS } from "../../domain/settings.js";
import { SETTING_LABELS, SETTING_GROUPS } from "../../domain/settings-form.js";
import { OPENAI_MODELS } from "../../domain/models.js";
import express from "express";
import ejs from "ejs";
import { ROOT_DIR } from "../../lib/root.js";
import { sessionMiddleware } from "../../routes/guards.js";
import { shellLocals } from "../../routes/shell.js";
import { createAdminDashboardRouter } from "../../routes/pages/admin-dashboard.js";
import { createAdminPeopleRouter } from "../../routes/pages/admin-people.js";
import { createAdminSettingsRouter } from "../../routes/pages/admin-settings.js";
import { createAdminGiftCodesRouter } from "../../routes/pages/admin-gift-codes.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-admin-"));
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
  member = await signedInAgent(baseUrl, context, { credits: 6 });
  context.repository.insertEvaluation(
    "a member prompt",
    makeStoredRecord(),
    member.user.id,
  );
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

test("a signed-out visitor is sent to log in", async () => {
  for (const route of ["/admin", "/admin/users"]) {
    const response = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
    await response.body?.cancel();
    assert.equal(response.status, 302, route);
    assert.match(response.headers.get("location"), /^\/login\?next=/);
  }
});

test("an ordinary member gets a 404, not a refusal", async () => {
  for (const route of [
    "/admin",
    "/admin/users",
    "/admin/settings",
    "/admin/gift-codes",
  ]) {
    const { status } = await page(route, member);
    assert.equal(
      status,
      404,
      `${route}: telling them it exists tells them what to attack`,
    );
  }
});

test("each admin router refuses on its own, with no sibling to lean on", async () => {
  const alone = [
    ["/admin", createAdminDashboardRouter],
    ["/admin/users", createAdminPeopleRouter],
    ["/admin/settings", createAdminSettingsRouter],
    ["/admin/gift-codes", createAdminGiftCodesRouter],
  ];

  for (const [route, build] of alone) {
    const app = express();
    app.engine("ejs", ejs.renderFile);
    app.set("view engine", "ejs");
    app.set("views", path.join(ROOT_DIR, "views"));
    app.use(express.urlencoded({ extended: false }));
    app.use(sessionMiddleware(context.auth));
    app.use(shellLocals(context));
    app.use(build(context));

    const solo = app.listen(0);
    await new Promise((resolve) => solo.once("listening", resolve));
    try {
      const url = `http://127.0.0.1:${solo.address().port}${route}`;
      const response = await fetch(url, {
        redirect: "manual",
        headers: { Cookie: member.cookie },
      });
      await response.body?.cancel();
      assert.equal(
        response.status,
        404,
        `${route} is unguarded without its neighbours`,
      );
    } finally {
      await new Promise((resolve) => solo.close(resolve));
    }
  }
});

test("an ordinary member cannot post to the settings form either", async () => {
  const response = await post(
    "/admin/settings",
    { open_signups: "on" },
    member,
  );
  await response.body?.cancel();
  assert.equal(response.status, 404);
  assert.equal(
    context.settings.get("open_signups"),
    false,
    "and nothing was written",
  );
});

test("the dashboard counts what there is", async () => {
  const { status, html } = await page("/admin", admin);

  assert.equal(status, 200);
  assert.match(html, /id="stat-users"[^>]*>\s*2\s*</, "two accounts");
  assert.match(html, /id="stat-stored"[^>]*>\s*1\s*</, "one analysis held");
  assert.match(
    html,
    /id="stat-outstanding"[^>]*>\s*6\s*</,
    "six credits outstanding",
  );
});

test("the user list names everyone and shows their balance", async () => {
  const { html } = await page("/admin/users", admin);

  assert.match(html, new RegExp(admin.user.email));
  assert.match(html, new RegExp(member.user.email));
  assert.match(html, /\b6\b/, "the member's balance");
});

test("the site overview appears only for admins", async () => {
  const forAdmin = await page("/dashboard", admin);
  const forMember = await page("/dashboard", member);

  assert.match(forAdmin.html, /href="\/admin"/);
  assert.ok(
    !/href="\/admin"/.test(forMember.html),
    "a member is not shown a door they cannot open",
  );
});

test("an account dashboard is for the account, and the site one is for the site", async () => {
  const member_ = await page("/dashboard", member);

  assert.equal(member_.status, 200, "a member has a dashboard of their own");
  assert.match(member_.html, /Credits/);
  assert.match(member_.html, /Evaluations/);

  assert.equal((await page("/admin", member)).status, 404);
});

test("counts and balances are not dressed as verdicts", async () => {
  const { html } = await page("/admin", admin);
  const tiles = html.match(/<[^>]*id="stat-[\w-]+"[^>]*>/g) ?? [];

  assert.equal(tiles.length, 8, "every figure on the dashboard");
  for (const tile of tiles) {
    assert.ok(
      !/fam-green|fam-coral/.test(tile),
      `count must be neutral: ${tile}`,
    );
  }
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

test("an admin can create an account", async () => {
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

test("a duplicate address is refused without disturbing the existing account", async () => {
  const response = await post(
    "/admin/users",
    { email: member.user.email, password: "a good password", role: "user" },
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

test("an admin can grant credits, and the ledger says why", async () => {
  const before = context.credits.balance(member.user.id);
  await (
    await post(`/admin/users/${member.user.id}/credits`, { amount: "5" }, admin)
  ).body?.cancel();

  assert.equal(context.credits.balance(member.user.id), before + 5);
  assert.equal(
    context.credits.listEntries(member.user.id).at(-1).reason,
    "admin_grant",
  );
});

test("a grant of nothing is refused rather than written", async () => {
  const before = context.credits.balance(member.user.id);
  for (const amount of ["0", "-5", "abc", ""]) {
    const response = await post(
      `/admin/users/${member.user.id}/credits`,
      { amount },
      admin,
    );
    await response.body?.cancel();
  }

  assert.equal(
    context.credits.balance(member.user.id),
    before,
    "nothing was written",
  );
});

test("an admin can delete an account, and its analyses go with it", async () => {
  const doomed = await signedInAgent(baseUrl, context);
  const evaluationId = context.repository.insertEvaluation(
    "a doomed prompt",
    makeStoredRecord(),
    doomed.user.id,
  );

  await (
    await post(
      `/admin/users/${doomed.user.id}/delete`,
      { confirm: "yes" },
      admin,
    )
  ).body?.cancel();

  assert.equal(
    context.users.findById(doomed.user.id),
    null,
    "the account is gone",
  );
  assert.equal(
    context.repository.findEvaluation(evaluationId),
    null,
    "deleting an account must not leave their prompts readable",
  );
});

test("the last admin cannot be deleted", async () => {
  assert.equal(
    context.users.countAdmins(),
    1,
    "this test needs exactly one admin",
  );

  const response = await post(
    `/admin/users/${admin.user.id}/delete`,
    { confirm: "yes" },
    admin,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /last admin/i);
  assert.ok(
    context.users.findById(admin.user.id),
    "still there - nobody could get back in",
  );
});

test("a member cannot reach the actions, even by posting directly", async () => {
  const target = member.user.id;
  const before = context.credits.balance(target);

  for (const [route, fields] of [
    [
      "/admin/users",
      {
        email: "sneaky@example.com",
        password: "a good password",
        role: "admin",
      },
    ],
    [`/admin/users/${target}/credits`, { amount: "1000" }],
    [`/admin/users/${target}/delete`, {}],
    [`/admin/users/${target}/delete`, { confirm: "yes" }],
  ]) {
    const response = await post(route, fields, member);
    await response.body?.cancel();
    assert.equal(response.status, 404, route);
  }

  assert.equal(context.credits.balance(target), before);
  assert.ok(
    !context.users.findByEmail("sneaky@example.com"),
    "and nothing was created",
  );
});

async function settingsTabs() {
  const tabs = {};
  for (const [index, group] of SETTING_GROUPS.entries()) {
    const url =
      index === 0 ? "/admin/settings" : `/admin/settings/${group.key}`;
    tabs[group.key] = (await page(url, admin)).html;
  }
  return tabs;
}

test("every setting is editable on the tab it belongs to, and nothing else is", async () => {
  const tabs = await settingsTabs();

  for (const key of Object.keys(SETTING_SCHEMAS)) {
    const group = SETTING_LABELS[key].group;
    const editable = new RegExp(
      `id="set-${key}"|type="checkbox" name="${key}"|type="radio" class="peer sr-only" id="set-${key}-`,
    );
    assert.match(
      tabs[group],
      editable,
      `${key} should be editable on the ${group} tab`,
    );
    for (const other of SETTING_GROUPS.filter(
      (candidate) => candidate.key !== group,
    )) {
      assert.doesNotMatch(
        tabs[other.key],
        editable,
        `${key} is editable on ${other.key} too, so one tab overwrites the other`,
      );
    }
  }
  for (const html of Object.values(tabs)) {
    for (const secret of [
      "OPENAI_API_KEY",
      "DATABASE_PATH",
      "TRUST_PROXY",
      "apiKey",
    ]) {
      assert.ok(
        !html.includes(secret),
        `${secret} must never be settable from the web`,
      );
    }
  }
});

test("the page never shows the API key, whatever else it shows", async () => {
  const { html } = await page("/admin/settings", admin);
  assert.ok(!html.includes("test-key-not-used"));
});

function settingsForm(overrides = {}) {
  const fields = {};
  for (const [key, value] of Object.entries(context.settings.all())) {
    if (typeof value === "boolean") {
      if (value) fields[key] = "on";
    } else {
      fields[key] = String(value);
    }
  }
  return { ...fields, ...overrides };
}

test("saving a setting changes what the app does", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({
      open_signups: "on",
      signup_credits: "4",
      max_prompt_chars: "9000",
      openai_model: "gpt-6.2-sol",
    }),
    admin,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  assert.equal(context.settings.get("open_signups"), true);
  assert.equal(context.settings.get("signup_credits"), 4);
  assert.equal(
    (await fetch(`${baseUrl}/signup`)).status,
    200,
    "the app behaves differently now",
  );
});

test("the payment settings survive a save", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({ payments_live: "on", checkout_mode: "hosted" }),
    admin,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  assert.equal(context.settings.get("payments_live"), true);
  assert.equal(context.settings.get("checkout_mode"), "hosted");

  context.settings.set("payments_live", false, null);
});

test("the checkout mode is a strip, not a box to type into", async () => {
  const { html } = await page("/admin/settings/service", admin);

  assert.match(html, /type="radio"[^>]*name="checkout_mode" value="hosted"/);
  assert.match(html, />Stripe-hosted<\/label>/);
});

test("the model is a strip, offering every value it accepts and nothing else", async () => {
  const { html } = await page("/admin/settings/model", admin);

  assert.doesNotMatch(html, /<select/, "a closed set is a row of buttons now");
  for (const model of OPENAI_MODELS) {
    assert.match(
      html,
      new RegExp(`name="openai_model" value="${model.replace(/\./g, "\\.")}"`),
      model,
    );
  }
});

test("reasoning effort is not on the page at all", async () => {
  const { html } = await page("/admin/settings/model", admin);

  assert.doesNotMatch(html, /openai_reasoning_effort/);
  assert.doesNotMatch(html, /Reasoning effort/);
});

test("a strip marks the stored value and marks nothing else", async () => {
  context.settings.set("openai_model", "gpt-6.1-terra", null);

  const { html } = await page("/admin/settings/model", admin);
  const checked = [
    ...html.matchAll(/name="(openai_[a-z_]+)" value="([^"]*)"\s+checked/g),
  ].map((match) => [match[1], match[2]]);

  assert.deepEqual(checked, [["openai_model", "gpt-6.1-terra"]]);
});

test("a strip is buttons rather than a list of radio dots", async () => {
  const { html } = await page("/admin/settings/model", admin);

  assert.match(html, /class="peer sr-only"/, "the radio itself is hidden");
  assert.match(
    html,
    /class="btn btn-quiet choice-option"/,
    "and its label is the button",
  );
  assert.match(
    html,
    /<legend class="field-label">Model<\/legend>/,
    "a radio group needs a legend",
  );
});

test("choosing from a strip saves what was pressed", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({ group: "model", openai_model: "gpt-6.1-terra" }),
    admin,
  );
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.equal(context.settings.get("openai_model"), "gpt-6.1-terra");
});

test("the model survives a save", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({ openai_model: "gpt-6.2-astra" }),
    admin,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  assert.equal(context.settings.get("openai_model"), "gpt-6.2-astra");
});

test("an unchecked box turns the flag off", async () => {
  context.settings.set("open_signups", true, null);
  const form = settingsForm();
  delete form.open_signups;
  const response = await post("/admin/settings", form, admin);
  await response.body?.cancel();

  assert.equal(context.settings.get("open_signups"), false);
});

test("the sign-in limits and link life are settings, not source constants", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({
      login_attempts: "3",
      login_window_ms: "60000",
      password_token_days: "1",
    }),
    admin,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  const saved = context.settings.all();
  assert.equal(saved.login_attempts, 3);
  assert.equal(saved.login_window_ms, 60_000);
  assert.equal(saved.password_token_days, 1);
});

test("a link minted now expires at the life the settings currently say", async () => {
  const person = await signedInAgent(baseUrl, context);

  context.settings.set("password_token_days", 1, null);
  context.passwordTokens.revokeFor(person.user.id);
  const short = context.passwordTokens.mint(person.user.id, "reset");

  context.settings.set("password_token_days", 30, null);
  context.passwordTokens.revokeFor(person.user.id);
  const long = context.passwordTokens.mint(person.user.id, "reset");

  const expiryOf = (token) =>
    context.db
      .prepare("SELECT expires_at FROM password_tokens WHERE token = ?")
      .get(token).expires_at;

  assert.ok(
    new Date(expiryOf(long)) > new Date(expiryOf(short)),
    "the second link outlives the first, because the setting changed between them",
  );
});

test("a bad value is refused and nothing else is saved with it", async () => {
  context.settings.set("signup_credits", 4, null);
  context.settings.set("openai_model", "gpt-6.1-terra", null);

  const response = await post(
    "/admin/settings",
    {
      signup_credits: "-1",
      max_prompt_chars: "9000",
      rate_limit_window_ms: "60000",
      rate_limit_max: "30",
      openai_model: "gpt-6.2-astra",
      items_per_page: "20",
    },
    admin,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /signup_credits|starting credits/i);
  assert.equal(
    context.settings.get("signup_credits"),
    4,
    "the old value stands",
  );
  assert.equal(
    context.settings.get("openai_model"),
    "gpt-6.1-terra",
    "a form is saved whole or not at all",
  );
});

test("the tab strip names every group and marks the one being looked at", async () => {
  const { html } = await page("/admin/settings/model", admin);

  for (const group of SETTING_GROUPS) {
    assert.match(
      html,
      new RegExp(`>${group.title}</a>`),
      `${group.key} has no way in`,
    );
  }
  assert.match(
    html,
    /href="\/admin\/settings"[^>]*>Access</,
    "the first tab is the bare path",
  );
  assert.match(
    html,
    /aria-current="page"[^>]*>Model</,
    "and the current one says so",
  );
});

test("a settings group that is not one is a 404, not the first tab", async () => {
  assert.equal((await page("/admin/settings/nonsense", admin)).status, 404);
});

test("saving one tab leaves every other tab untouched", async () => {
  context.settings.set("signup_credits", 9, null);
  context.settings.set("max_prompt_chars", 4321, null);
  context.settings.set("maintenance_message", "Back within the hour.", null);

  const { html } = await page("/admin/settings/model", admin);
  const form = Object.fromEntries(
    [
      ...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g),
    ].map((m) => [m[1], m[2]]),
  );
  const response = await post(
    "/admin/settings",
    { ...form, openai_model: "gpt-6.2-sol", openai_reasoning_effort: "low" },
    admin,
  );
  await response.body?.cancel();
  assert.equal(response.status, 302);

  assert.equal(
    context.settings.get("openai_model"),
    "gpt-6.2-sol",
    "the tab saved",
  );
  assert.equal(
    context.settings.get("signup_credits"),
    9,
    "and the access tab survived",
  );
  assert.equal(
    context.settings.get("max_prompt_chars"),
    4321,
    "and the limits tab",
  );
  assert.equal(
    context.settings.get("maintenance_message"),
    "Back within the hour.",
  );
});

test("a flag that is on survives a save from a tab that never showed it", async () => {
  context.settings.set("open_signups", true, null);

  const { html } = await page("/admin/settings/model", admin);
  const form = Object.fromEntries(
    [
      ...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g),
    ].map((m) => [m[1], m[2]]),
  );
  const response = await post("/admin/settings", form, admin);
  await response.body?.cancel();

  assert.equal(
    context.settings.get("open_signups"),
    true,
    "the Model tab switched it off",
  );
  context.settings.set("open_signups", false, null);
});

test("a save returns to the tab it came from", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({ group: "service" }),
    admin,
  );
  await response.body?.cancel();

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/admin/settings/service");
});

test("a refused save comes back on its own tab, carrying what was typed", async () => {
  const response = await post(
    "/admin/settings",
    settingsForm({ group: "limits", max_prompt_chars: "-5" }),
    admin,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(
    html,
    /aria-current="page"[^>]*>Limits</,
    "not dumped back on Access",
  );
  assert.match(
    html,
    /id="set-max_prompt_chars"[^>]*\n?[^>]*value="-5"/s,
    "with what was typed",
  );
});

test("the mail card is on the service tab and nowhere else", async () => {
  const tabs = await settingsTabs();

  assert.match(tabs.service, /Transport/);
  for (const key of ["access", "limits", "model"]) {
    assert.doesNotMatch(
      tabs[key],
      /Transport/,
      `${key} repeats a read-only card for no reason`,
    );
  }
});

test("a member cannot read or write the settings", async () => {
  assert.equal((await page("/admin/settings", member)).status, 404);

  const response = await post(
    "/admin/settings",
    { openai_model: "hijacked" },
    member,
  );
  await response.body?.cancel();
  assert.equal(response.status, 404);
  assert.notEqual(context.settings.get("openai_model"), "hijacked");
});

test("deleting an account shows a confirmation naming it first", async () => {
  const doomed = await signedInAgent(baseUrl, context);
  const response = await fetch(
    `${baseUrl}/admin/users/${doomed.user.id}/delete`,
    {
      headers: { Cookie: admin.cookie },
    },
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(
    html,
    new RegExp(doomed.user.email),
    "naming who, so it is not the wrong row",
  );
  assert.match(html, /cannot be undone/i);
  assert.ok(context.users.findById(doomed.user.id), "and nothing happened yet");
});

test("an unconfirmed account deletion does nothing", async () => {
  const doomed = await signedInAgent(baseUrl, context);
  const response = await post(
    `/admin/users/${doomed.user.id}/delete`,
    {},
    admin,
  );
  await response.body?.cancel();

  assert.ok(context.users.findById(doomed.user.id), "still there");
});

test("the dashboard shows its counts as stat cards", async () => {
  const { html } = await page("/admin", admin);

  assert.match(
    html,
    /class="[^"]*\bkpi-value\b/,
    "a stat card, not a clay tile",
  );
  assert.match(
    html,
    /id="stat-users"[^>]*>\s*\d+\s*</,
    "still counting accounts",
  );
});

test("people is a table, not a stack of blocks", async () => {
  const { html } = await page("/admin/users", admin);

  assert.match(html, /class="[^"]*\bdata-table\b/);
  assert.match(html, new RegExp(admin.user.email), "still naming everyone");
});

test("settings groups its fields and explains each toggle", async () => {
  const { html } = await page("/admin/settings", admin);

  assert.match(
    html,
    /class="[^"]*\btoggle-row\b/,
    "a toggle with room for a sentence",
  );
  assert.match(html, /class="[^"]*\bcard-head\b/, "grouped under headed cards");
});

test("the admin pages carry no review-flow footnote", async () => {
  for (const route of ["/admin", "/admin/users", "/admin/settings"]) {
    const { html } = await page(route, admin);
    assert.ok(
      !html.includes("read as inert data"),
      `${route}: the prompt-safety line belongs to the review flow, not a dashboard`,
    );
  }
});

test("the admin pages render in the dashboard", async () => {
  for (const route of ["/admin", "/admin/users", "/admin/settings"]) {
    const { html } = await page(route, admin);
    assert.match(html, /\/css\/dashboard\.css/, route);
    assert.match(html, /class="[^"]*\brail-item\b/, route);
  }
});

test("the people table shows what each account has done", async () => {
  context.credits.grant(member.user.id, 8, "admin_grant");
  const id = context.repository.insertEvaluation(
    "p",
    makeStoredRecord(),
    member.user.id,
  );
  context.credits.settle(context.credits.reserve(member.user.id), id);

  const { html } = await page("/admin/users", admin);

  for (const heading of [
    "Balance",
    "Granted",
    "Used",
    "Submitted",
    "Stored",
    "Average",
    "Last active",
  ]) {
    assert.match(html, new RegExp(heading), `${heading} column is missing`);
  }
  assert.match(html, /Registered/);
});

test("an account with no history renders as zeroes and dashes, not blanks", async () => {
  const fresh = await signedInAgent(baseUrl, context);
  const { html } = await page("/admin/users", admin);
  const row = html.slice(
    html.indexOf(fresh.user.email),
    html.indexOf(fresh.user.email) + 900,
  );

  assert.ok(!/undefined|NaN|null/.test(row), row.slice(0, 300));
  assert.match(row, /-/, "never scored reads as a dash rather than a zero");
});

test("the dashboard cards count the whole site", async () => {
  const { html } = await page("/admin", admin);

  for (const id of [
    "stat-users",
    "stat-issued",
    "stat-spent",
    "stat-outstanding",
    "stat-submitted",
    "stat-stored",
    "stat-recent",
    "stat-average",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is missing`);
  }
});

test("the dashboard counts every account’s work, not the admin’s own", async () => {
  const before = (await page("/admin", admin)).html;
  const submitted = Number(
    before.match(/id="stat-submitted"[^>]*>\s*(\d+)/)[1],
  );

  const id = context.repository.insertEvaluation(
    "p",
    makeStoredRecord(),
    member.user.id,
  );
  context.credits.grant(member.user.id, 1, "admin_grant");
  context.credits.settle(context.credits.reserve(member.user.id), id);

  const after = (await page("/admin", admin)).html;
  assert.equal(
    Number(after.match(/id="stat-submitted"[^>]*>\s*(\d+)/)[1]),
    submitted + 1,
  );
});

test("a member cannot read the site’s totals", async () => {
  assert.equal((await page("/admin", member)).status, 404);
});

test("an admin sets a target balance, and the app writes the difference", async () => {
  context.credits.grant(member.user.id, 1000, "admin_grant");
  const start = context.credits.balance(member.user.id);
  await (
    await post(
      `/admin/users/${member.user.id}/balance`,
      { target: "100" },
      admin,
    )
  ).body?.cancel();

  assert.equal(context.credits.balance(member.user.id), 100);
  assert.equal(
    context.credits.listEntries(member.user.id).at(-1).delta,
    100 - start,
  );
});

test("an admin can zero a balance without touching the account", async () => {
  context.credits.grant(member.user.id, 20, "admin_grant");
  await (
    await post(`/admin/users/${member.user.id}/balance`, { target: "0" }, admin)
  ).body?.cancel();

  assert.equal(context.credits.balance(member.user.id), 0);
  assert.ok(
    context.users.findById(member.user.id),
    "the account is still there",
  );
  assert.ok(
    context.credits
      .listEntries(member.user.id)
      .some((e) => e.reason === "admin_adjust"),
    "and its history explains where the credits went",
  );
});

test("a member cannot set anyone’s balance, including their own", async () => {
  const before = context.credits.balance(member.user.id);
  const response = await post(
    `/admin/users/${member.user.id}/balance`,
    { target: "9999" },
    member,
  );
  await response.body?.cancel();

  assert.equal(response.status, 404);
  assert.equal(context.credits.balance(member.user.id), before);
});

test("a target that is not a whole number at or above zero is refused", async () => {
  const before = context.credits.balance(member.user.id);
  for (const target of ["-1", "abc", "1.5", ""]) {
    await (
      await post(`/admin/users/${member.user.id}/balance`, { target }, admin)
    ).body?.cancel();
  }
  assert.equal(context.credits.balance(member.user.id), before);
});

test("the people page can be searched by email", async () => {
  const needle = await signedInAgent(baseUrl, context, {
    email: "findme@example.com",
  });
  const { html } = await page("/admin/users?q=findme", admin);
  const table = html.slice(html.indexOf("<tbody"), html.indexOf("</tbody>"));

  assert.match(table, new RegExp(needle.user.email));
  assert.ok(!table.includes(admin.user.email), "and shows nothing else");
});

test("searching people keeps what was typed, and offers a way back", async () => {
  const { html } = await page("/admin/users?q=findme", admin);

  assert.match(html, /name="q"[^>]*value="findme"/);
  assert.match(html, /href="\/admin\/users"/);
});

test("a people search that matches nothing says so", async () => {
  const { html } = await page("/admin/users?q=zzzznobody", admin);
  assert.match(html, /No accounts match/i);
});

test("an empty people search shows everyone", async () => {
  const { html } = await page("/admin/users?q=", admin);
  const table = html.slice(html.indexOf("<tbody"), html.indexOf("</tbody>"));

  assert.match(table, new RegExp(admin.user.email));
});

test("a member cannot search the account list", async () => {
  assert.equal((await page("/admin/users?q=a", member)).status, 404);
});

test("the dashboard count is unaffected by a people search", async () => {
  const before = (await page("/admin", admin)).html.match(
    /id="stat-users"[^>]*>\s*(\d+)/,
  )[1];
  await page("/admin/users?q=findme", admin);
  const after = (await page("/admin", admin)).html.match(
    /id="stat-users"[^>]*>\s*(\d+)/,
  )[1];

  assert.equal(after, before, "it counts the site, not the search");
});

test("one account has a page carrying the controls the list dropped", async () => {
  const { status, html } = await page(`/admin/users/${member.user.id}`, admin);

  assert.equal(status, 200);
  assert.match(html, new RegExp(member.user.email));
  for (const control of [
    `/admin/users/${member.user.id}/credits`,
    `/admin/users/${member.user.id}/balance`,
    `/admin/users/${member.user.id}/reset`,
    `/admin/users/${member.user.id}/delete`,
  ]) {
    assert.match(
      html,
      new RegExp(control.replace(/\//g, "\\/")),
      `${control} is missing`,
    );
  }
});

test("the list keeps the figures and offers a way in, not the controls", async () => {
  const { html } = await page("/admin/users", admin);
  const table = html.slice(html.indexOf("<tbody"), html.indexOf("</tbody>"));

  assert.match(table, new RegExp(`href="/admin/users/${member.user.id}"`));
  assert.doesNotMatch(table, /name="amount"/, "no grant field in a row");
  assert.doesNotMatch(table, /name="target"/, "no balance field in a row");
});

test("a refusal comes back on the account it was about", async () => {
  const response = await post(
    `/admin/users/${member.user.id}/credits`,
    { amount: "0" },
    admin,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /whole number above zero/);
  assert.match(
    html,
    new RegExp(member.user.email),
    "and names the account, not the whole list",
  );
});

test("an account page is admin-only, and an unknown id is a 404", async () => {
  for (const [route, who] of [
    [`/admin/users/${member.user.id}`, member],
    ["/admin/users/999999", admin],
    ["/admin/users/not-a-number", admin],
  ]) {
    const { status } = await page(route, who);
    assert.equal(status, 404, route);
  }
});

test("the settings page reports the mail transport and offers no way to change it", async () => {
  const { html } = await page("/admin/settings/service", admin);

  assert.match(html, /Email/);
  assert.match(html, /not configured/, "it says what is set up");
  assert.doesNotMatch(
    html,
    /name="smtp_pass"|type="password"/,
    "and nothing here writes it",
  );
});

test("the analyses ceiling says it counts accounts, and covers both routes", async () => {
  const { html } = await page("/admin/settings/limits", admin);

  assert.match(html, /How many an account may submit/i);
  assert.doesNotMatch(
    html,
    /How many one address may submit/i,
    "that stopped being true",
  );
  assert.match(
    html,
    /dashboard and.*API|API and.*dashboard/i,
    "and it governs both",
  );
});

test("only the two routers that compose a transaction are handed the database", () => {
  const routes = fs.readdirSync(path.join(ROOT_DIR, "routes/pages"));
  const takesDb = [];

  for (const file of [
    ...routes.map((name) => `routes/pages/${name}`),
    "routes/api.routes.js",
    "routes/stripe-webhook.js",
  ]) {
    const source = fs.readFileSync(path.join(ROOT_DIR, file), "utf8");
    const signature = /export function create\w+Router\(\{([^}]*)\}/.exec(
      source,
    );
    if (signature && /\bdb\b/.test(signature[1])) takesDb.push(file);
  }

  assert.deepEqual(takesDb.sort(), [
    "routes/pages/admin-refunds.js",
    "routes/stripe-webhook.js",
  ]);
});

test("a setting that may be blank is not a field the browser refuses to submit", async () => {
  const { html } = await page("/admin/settings/mail", admin);

  for (const key of ["mail_from", "mail_operator", "mail_from_name"]) {
    const field = new RegExp(`<input[^>]*id="set-${key}"[^>]*>`).exec(html);
    assert.ok(field, `${key} is on the mail tab`);
    assert.doesNotMatch(field[0], /required/, `${key} accepts an empty value`);
  }

  const message = new RegExp(
    '<input[^>]*id="set-maintenance_message"[^>]*>',
  ).exec((await page("/admin/settings/service", admin)).html);
  assert.match(
    message[0],
    /required/,
    "and one that must not be blank still says so",
  );
});

test("the email card says where the links in that mail will point", async () => {
  const { html } = await page("/admin/settings/service", admin);
  const copy = html.replace(/\s+/g, " ");

  assert.match(copy, /Links/);
  assert.match(copy, /PUBLIC_URL/, "named, so the reader knows what to set");
  assert.match(copy, /no mail carrying a link is sent/i);
});

test("and names the origin once it is set", async () => {
  const app = express();
  app.engine("ejs", ejs.renderFile);
  app.set("view engine", "ejs");
  app.set("views", path.join(ROOT_DIR, "views"));
  app.use(express.urlencoded({ extended: false }));
  app.use(sessionMiddleware(context.auth));
  app.use(shellLocals(context));
  app.use(
    createAdminSettingsRouter({
      settings: context.settings,
      mailer: context.mailer,
      config: createConfig({ PUBLIC_URL: "https://promptsmith.example.com" }),
    }),
  );

  const solo = app.listen(0);
  await new Promise((resolve) => solo.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${solo.address().port}/admin/settings/service`;
    const response = await fetch(url, {
      redirect: "manual",
      headers: { Cookie: admin.cookie },
    });
    const html = await response.text();

    const copy = html.replace(/\s+/g, " ");

    assert.match(copy, /https:\/\/promptsmith\.example\.com/);
    assert.doesNotMatch(copy, /no mail carrying a link is sent/i);
  } finally {
    await new Promise((resolve) => solo.close(resolve));
  }
});
