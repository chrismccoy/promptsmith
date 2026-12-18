import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server.js";
import { createConfig } from "../../config/index.js";
import { createAppContext } from "../../app/context.js";
import { openDatabase } from "../../db/database.js";
import { createMemoryLogger } from "../../lib/logger.js";

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-auth-routes-"),
);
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

before(async () => {
  db = openDatabase(testConfig.db.file);
  context = createAppContext({
    config: testConfig,
    db,
    client: {},
    logger: createMemoryLogger(),
  });
  await context.auth.register({
    email: "a@example.com",
    password: "a good password",
    role: "user",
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

function postForm(route, fields, cookie) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  });
}

test("the login page renders for a signed-out visitor", async () => {
  const response = await fetch(`${baseUrl}/login`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /name="email"/);
});

test("correct credentials set a session cookie and redirect", async () => {
  const response = await postForm("/login", {
    email: "a@example.com",
    password: "a good password",
  });

  assert.equal(response.status, 302);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /^sid=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.ok(
    !/Secure/i.test(cookie),
    "COOKIE_SECURE=false must not mark the cookie secure",
  );
});

test("wrong credentials re-render the form without a cookie", async () => {
  const response = await postForm("/login", {
    email: "a@example.com",
    password: "wrong",
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(await response.text(), /do not match/i);
});

test("the next parameter is honoured, but only for local paths", async () => {
  const local = await postForm("/login?next=%2Fhistory", {
    email: "a@example.com",
    password: "a good password",
  });
  assert.equal(local.headers.get("location"), "/history");

  for (const hostile of ["https%3A%2F%2Fevil.example", "%2F%2Fevil.example"]) {
    const response = await postForm(`/login?next=${hostile}`, {
      email: "a@example.com",
      password: "a good password",
    });
    assert.equal(
      response.headers.get("location"),
      "/",
      `must not follow ${hostile}`,
    );
  }
});

test("registering lands where the visitor was going, not on the dashboard", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const response = await postForm("/signup?next=%2Fhistory", {
      email: "wanted-history@example.com",
      password: "a good password",
    });

    assert.equal(response.headers.get("location"), "/history");
    assert.ok(
      response.headers.get("set-cookie"),
      "and is signed in on arrival",
    );
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("signup refuses a hostile next exactly as sign-in does", async () => {
  context.settings.set("open_signups", true, null);
  try {
    for (const hostile of [
      "https%3A%2F%2Fevil.example",
      "%2F%2Fevil.example",
    ]) {
      const response = await postForm(`/signup?next=${hostile}`, {
        email: `refused-${hostile.length}@example.com`,
        password: "a good password",
      });
      assert.equal(
        response.headers.get("location"),
        "/",
        `must not follow ${hostile}`,
      );
    }
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("a refused registration keeps the destination, so a typo does not lose it", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const response = await postForm("/signup?next=%2Fhistory", {
      email: "not an email",
      password: "a good password",
    });

    assert.match(await response.text(), /action="\/signup\?next=%2Fhistory"/);
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("the way from sign-in to registering carries the destination with it", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const html = await (await fetch(`${baseUrl}/login?next=%2Fhistory`)).text();

    assert.match(html, /href="\/signup\?next=%2Fhistory"/);
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("logging out revokes the session", async () => {
  const signIn = await postForm("/login", {
    email: "a@example.com",
    password: "a good password",
  });
  const cookie = signIn.headers.get("set-cookie").split(";")[0];

  const before = await fetch(`${baseUrl}/api/evaluations`, {
    headers: { Cookie: cookie },
  });
  assert.equal(before.status, 200, "the session works before logout");

  await postForm("/logout", {}, cookie);

  const after = await fetch(`${baseUrl}/api/evaluations`, {
    headers: { Cookie: cookie },
  });
  assert.equal(after.status, 401, "the same cookie is dead after logout");
});

test("an already signed-in visitor is sent away from the login page", async () => {
  const signIn = await postForm("/login", {
    email: "a@example.com",
    password: "a good password",
  });
  const cookie = signIn.headers.get("set-cookie").split(";")[0];

  const response = await fetch(`${baseUrl}/login`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/");
});

test("the analysis endpoint refuses an anonymous caller", async () => {
  const response = await fetch(`${baseUrl}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "anything" }),
  });
  assert.equal(response.status, 401);
});

test("the read endpoints refuse an anonymous caller", async () => {
  assert.equal((await fetch(`${baseUrl}/api/evaluations`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/evaluations/1`)).status, 401);
});

test("the login page is rendered in the design system, not bare markup", async () => {
  const html = await (await fetch(`${baseUrl}/login`)).text();

  assert.match(html, /class="[^"]*\bcard\b/, "the clay card component");
  assert.match(html, /\/css\/app\.css/, "the clay stylesheet");
  assert.ok(!/\/css\/dashboard\.css/.test(html), "and not the dashboard one");
  assert.match(html, /Promptsmith/, "the brand");
  assert.ok(!/<h1>Sign in<\/h1>/.test(html), "the placeholder markup is gone");
});

test("the login page does not carry the app sidebar", async () => {
  const html = await (await fetch(`${baseUrl}/login`)).text();
  assert.ok(
    !/id="score-card"/.test(html),
    "a signed-out visitor has no score card",
  );
  assert.ok(!/id="nav"/.test(html), "nor section navigation");
});

test("a missing page renders a styled 404", async () => {
  const response = await fetch(`${baseUrl}/no/such/page`);
  const html = await response.text();

  assert.equal(response.status, 404);
  assert.match(html, /class="[^"]*\bcard\b/);
  assert.match(html, /Page not found/i);
});

test("signup is invisible while it is switched off", async () => {
  assert.equal(
    (await fetch(`${baseUrl}/signup`)).status,
    404,
    "not a disabled form - absent",
  );

  const posted = await postForm("/signup", {
    email: "new@example.com",
    password: "a good password",
  });
  assert.equal(
    posted.status,
    404,
    "and the POST is closed too, not just the page",
  );
});

test("the login page only offers registration when it is open", async () => {
  assert.ok(
    !/href="\/signup"/.test(await (await fetch(`${baseUrl}/login`)).text()),
  );

  context.settings.set("open_signups", true, null);
  try {
    assert.match(
      await (await fetch(`${baseUrl}/login`)).text(),
      /href="\/signup"/,
    );
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("signup works once the admin turns it on", async () => {
  context.settings.set("open_signups", true, null);
  try {
    assert.equal((await fetch(`${baseUrl}/signup`)).status, 200);

    const response = await postForm("/signup", {
      email: "new@example.com",
      password: "a good password",
    });
    assert.equal(response.status, 302);
    assert.match(
      response.headers.get("set-cookie"),
      /^sid=/,
      "registering signs you in",
    );
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("signup refuses an email that is already taken", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const response = await postForm("/signup", {
      email: "a@example.com",
      password: "a good password",
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(await response.text(), /cannot be used/i);
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("signup refuses a short password", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const response = await postForm("/signup", {
      email: "short@example.com",
      password: "abc",
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(await response.text(), /at least/i);
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("a taken address and a malformed one are refused identically", async () => {
  context.settings.set("open_signups", true, null);
  try {
    const taken = await postForm("/signup", {
      email: "a@example.com",
      password: "a good password",
    });
    const bogus = await postForm("/signup", {
      email: "not-an-email",
      password: "a good password",
    });

    const message = /That email cannot be used to register\./;
    assert.match(await taken.text(), message);
    assert.match(
      await bogus.text(),
      message,
      "otherwise the form confirms who has an account",
    );
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

async function failedLogin(email) {
  const response = await postForm("/login", { email, password: "wrong" });
  await response.body?.cancel();
  return response.status;
}

test("repeated wrong passwords are eventually refused outright", async () => {
  const email = "ratelimited@example.com";
  await context.auth.register({
    email,
    password: "a good password",
    role: "user",
  });

  const attempts = [];
  for (let i = 0; i < 12; i += 1) attempts.push(await failedLogin(email));

  assert.ok(
    attempts.includes(429),
    `expected a 429 among ${attempts.join(",")}`,
  );
});

test("being refused shows a page, not a JSON body", async () => {
  const email = "refused@example.com";
  await context.auth.register({
    email,
    password: "a good password",
    role: "user",
  });

  for (let i = 0; i < 19 && (await failedLogin(email)) !== 429; i += 1) {}
  const response = await postForm("/login", { email, password: "wrong" });

  assert.equal(response.status, 429, "never refused within 20 attempts");
  assert.match(response.headers.get("content-type"), /text\/html/);
  const html = await response.text();
  assert.match(html, /class="[^"]*\bcard\b/, "a page, not a bare error object");
  assert.match(html, /too many/i);
});

test("one account being attacked does not lock out another", async () => {
  const victim = "victim@example.com";
  const bystander = "bystander@example.com";
  await context.auth.register({
    email: victim,
    password: "a good password",
    role: "user",
  });
  await context.auth.register({
    email: bystander,
    password: "a good password",
    role: "user",
  });

  for (let i = 0; i < 12; i += 1) await failedLogin(victim);

  const response = await postForm("/login", {
    email: bystander,
    password: "a good password",
  });
  assert.equal(
    response.status,
    302,
    "keying on the address alone would lock out a whole office",
  );
});

test("registering grants the configured starting credits", async () => {
  context.settings.set("open_signups", true, null);
  context.settings.set("signup_credits", 3, null);
  try {
    await postForm("/signup", {
      email: "funded@example.com",
      password: "a good password",
    });

    const user = context.users.findByEmail("funded@example.com");
    assert.equal(context.credits.balance(user.id), 3);
  } finally {
    context.settings.set("open_signups", false, null);
  }
});

test("the reset flow is offered only when it could actually finish", async () => {
  const { resetOffered } = await import("../../routes/pages/auth.js");

  const on = {
    allow_password_reset: true,
    mail_enabled: true,
    mail_credentials: true,
    mail_from: "promptsmith@example.test",
  };
  const origin = { publicUrl: "https://p.example.test" };

  assert.equal(resetOffered({ all: () => on }, origin), true);

  for (const off of [
    { allow_password_reset: false },
    { mail_enabled: false },
    { mail_credentials: false },
    { mail_from: "" },
  ]) {
    assert.equal(
      resetOffered({ all: () => ({ ...on, ...off }) }, origin),
      false,
      `${Object.keys(off)[0]} alone closes it`,
    );
  }

  assert.equal(
    resetOffered({ all: () => on }, { publicUrl: null }),
    false,
    "a link cannot be built without an origin",
  );
});

function offerReset(overrides = {}) {
  const wanted = {
    allow_password_reset: true,
    mail_enabled: true,
    mail_credentials: true,
    mail_from: "promptsmith@example.test",
    ...overrides,
  };
  for (const [key, value] of Object.entries(wanted))
    context.settings.set(key, value, 1);
}

test("the reset form is served when it is offered, and missing when it is not", async () => {
  offerReset({ allow_password_reset: false });
  const closed = await fetch(`${baseUrl}/forgot-password`);
  await closed.body?.cancel();
  assert.equal(
    closed.status,
    404,
    "a refusal would advertise a feature this deployment lacks",
  );

  offerReset();
  const open = await fetch(`${baseUrl}/forgot-password`);
  const html = await open.text();
  assert.equal(open.status, 200);
  assert.match(html, /<input[^>]*name="email"/, "one field, for the address");
  assert.match(html, /<form method="post" action="\/forgot-password"/);
});

test("a member is sent a link, and the link works", async () => {
  offerReset();
  const member = await context.auth.register({
    email: "forgot@example.com",
    password: "the one I forgot",
    role: "user",
  });

  const response = await postForm("/forgot-password", {
    email: "forgot@example.com",
  });
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Check your email/);

  const token = context.passwordTokens.linkFor(member.id);
  assert.ok(token, "a link was minted");
  assert.equal(
    context.passwordTokens.outstandingFor(member.id),
    "reset",
    "a reset, not an invite",
  );

  const page = await fetch(`${baseUrl}/set-password/${token}`);
  await page.body?.cancel();
  assert.equal(page.status, 200, "and it opens the page that sets a password");
});

test("an address with no account is answered exactly as one with an account", async () => {
  offerReset();

  const known = await postForm("/forgot-password", {
    email: "forgot@example.com",
  });
  const stranger = await postForm("/forgot-password", {
    email: "nobody@example.com",
  });

  assert.equal(stranger.status, known.status);
  assert.equal(
    (await stranger.text()).replace(
      /nobody@example\.com/g,
      "forgot@example.com",
    ),
    await known.text(),
    "the same page, down to the words",
  );
});

test("an administrator is not offered a way in through their mailbox", async () => {
  offerReset();
  const boss = await context.auth.register({
    email: "boss@example.com",
    password: "a good password",
    role: "admin",
  });

  const response = await postForm("/forgot-password", {
    email: "boss@example.com",
  });
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Check your email/, "told nothing, like everybody else");
  assert.equal(
    context.passwordTokens.linkFor(boss.id),
    null,
    "and no link was minted",
  );
});

test("asking twice cancels the first link rather than leaving two live", async () => {
  offerReset();
  const member = await context.auth.register({
    email: "twice@example.com",
    password: "the one I forgot",
    role: "user",
  });

  await (
    await postForm("/forgot-password", { email: "twice@example.com" })
  ).body?.cancel();
  const first = context.passwordTokens.linkFor(member.id);

  await (
    await postForm("/forgot-password", { email: "twice@example.com" })
  ).body?.cancel();
  const second = context.passwordTokens.linkFor(member.id);

  assert.notEqual(second, first, "a fresh link");

  const stale = await fetch(`${baseUrl}/set-password/${first}`);
  await stale.body?.cancel();
  assert.equal(stale.status, 404, "and the one before it is dead");
});

test("the form is not served at all when the flow is closed, POST included", async () => {
  offerReset({ mail_enabled: false });
  const response = await postForm("/forgot-password", {
    email: "forgot@example.com",
  });
  await response.body?.cancel();
  assert.equal(response.status, 404);
  offerReset();
});

test("the reset form stops answering once an address has asked too often", async () => {
  offerReset({ reset_attempts: 2, reset_window_ms: 60_000 });

  const asking = { email: "rationed@example.com" };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const allowed = await postForm("/forgot-password", asking);
    await allowed.body?.cancel();
    assert.equal(
      allowed.status,
      200,
      `attempt ${attempt + 1} is within the ceiling`,
    );
  }

  const refused = await postForm("/forgot-password", asking);
  const html = await refused.text();

  assert.equal(refused.status, 429);
  assert.match(html, /too many/i, "and it says why, on the form");
  assert.ok(
    refused.headers.get("retry-after"),
    "with the wait in a header as well",
  );

  offerReset();
});

test("the sign-in page offers the reset only while the flow exists", async () => {
  offerReset({ allow_password_reset: false });
  const without = await (await fetch(`${baseUrl}/login`)).text();
  assert.doesNotMatch(
    without,
    /forgot-password/,
    "no link to a page that answers 404",
  );

  offerReset();
  const offered = await (await fetch(`${baseUrl}/login`)).text();
  assert.match(offered, /href="\/forgot-password"/);
  assert.match(offered, /Forgot your password\?/);
});
