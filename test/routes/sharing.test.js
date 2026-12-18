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
import { createMemoryLogger } from "../../lib/logger.js";

const at = (id) => context.repository.publicIdOf(id);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-sharing-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
});

let server;
let baseUrl;
let db;
let context;
let owner;
let stranger;
let admin;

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

  owner = await signedInAgent(baseUrl, context);
  stranger = await signedInAgent(baseUrl, context);
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function seed(who, prompt = "a prompt worth sharing") {
  return context.repository.insertEvaluation(
    prompt,
    makeStoredRecord(),
    who.user.id,
  );
}

async function share(method, id, who) {
  const response = await fetch(`${baseUrl}/api/evaluations/${at(id)}/share`, {
    method,
    headers: { Cookie: who.cookie },
  });
  return { status: response.status, body: await response.json() };
}

test("sharing mints an opaque token and returns a usable link", async () => {
  const id = seed(owner);
  const { status, body } = await share("POST", id, owner);

  assert.equal(status, 200);
  assert.match(body.url, /^https?:\/\/[^/]+\/s\/[A-Za-z0-9_-]{43}$/, body.url);
});

test("the token carries nothing about the evaluation or its owner", async () => {
  const tokens = [];
  for (let i = 0; i < 8; i += 1) {
    const { body } = await share("POST", seed(owner), owner);
    tokens.push(body.url.split("/s/")[1]);
  }

  for (const token of tokens) {
    assert.equal(token.length, 43, "32 bytes, base64url");
    assert.match(
      token,
      /^[A-Za-z0-9_-]+$/,
      "url-safe, so it survives being pasted anywhere",
    );
  }
  assert.equal(new Set(tokens).size, tokens.length, "every token is distinct");

  const prefixes = new Set(tokens.map((token) => token.slice(0, 8)));
  assert.equal(
    prefixes.size,
    tokens.length,
    "and they do not share a derived prefix",
  );
});

test("sharing twice keeps the same link", async () => {
  const id = seed(owner);
  const first = await share("POST", id, owner);
  const second = await share("POST", id, owner);

  assert.equal(
    second.body.url,
    first.body.url,
    "a second click must not orphan the first link",
  );
});

test("revoking removes the token", async () => {
  const id = seed(owner);
  await share("POST", id, owner);

  const { status } = await share("DELETE", id, owner);
  assert.equal(status, 200);

  const row = db
    .prepare("SELECT share_token, shared_at FROM evaluations WHERE id = ?")
    .get(id);
  assert.equal(row.share_token, null);
  assert.equal(
    row.shared_at,
    null,
    "both columns, so nothing is left half-shared",
  );
});

test("sharing again after revoking mints a different token", async () => {
  const id = seed(owner);
  const first = await share("POST", id, owner);
  await share("DELETE", id, owner);
  const second = await share("POST", id, owner);

  assert.notEqual(
    second.body.url,
    first.body.url,
    "a revoked link must not come back to life",
  );
});

test("a stranger cannot share or revoke, and learns nothing by trying", async () => {
  const id = seed(owner);

  for (const method of ["POST", "DELETE"]) {
    const { status } = await share(method, id, stranger);
    assert.equal(
      status,
      404,
      `${method}: a 403 would confirm the analysis exists`,
    );
  }

  const row = db
    .prepare("SELECT share_token FROM evaluations WHERE id = ?")
    .get(id);
  assert.equal(row.share_token, null, "and nothing was changed");
});

test("an admin can share on an owner’s behalf", async () => {
  const id = seed(owner);
  const { status } = await share("POST", id, admin);
  assert.equal(status, 200);
});

test("an anonymous caller cannot mint a link", async () => {
  const id = seed(owner);
  const response = await fetch(`${baseUrl}/api/evaluations/${at(id)}/share`, {
    method: "POST",
  });
  await response.body?.cancel();
  assert.equal(response.status, 401);
});

test("an unknown id is refused the same way a stranger is", async () => {
  const missing = await share("POST", 999999, owner);
  const notMine = await share("POST", seed(stranger), owner);

  assert.equal(missing.status, notMine.status);
  assert.deepEqual(
    missing.body,
    notMine.body,
    "the two must not be distinguishable",
  );
});

async function tokenFor(id, who) {
  const { body } = await share("POST", id, who);
  return body.url.split("/s/")[1];
}

test("a shared link opens for anyone, signed in or not", async () => {
  const id = seed(owner, "the shared prompt itself");
  const token = await tokenFor(id, owner);

  const response = await fetch(`${baseUrl}/s/${token}`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(
    html,
    /the shared prompt itself/,
    "the prompt is part of what is shared",
  );
  assert.match(
    html,
    /id="results-state"/,
    "and the scorecard renders from the same modules",
  );
});

test("a shared page says nothing about who owns it", async () => {
  const id = seed(owner);
  const token = await tokenFor(id, owner);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.ok(!html.includes(owner.user.email), "no owner email");
  assert.ok(!/id="credit-balance"/.test(html), "no balance");
  assert.ok(!/action="\/logout"/.test(html), "no sign-out");
  assert.ok(!/href="\/history"/.test(html), "no navigation into the app");
  assert.ok(!/id="new-analysis-btn"/.test(html), "and no way into the editor");
});

test("a shared page asks not to be indexed", async () => {
  const id = seed(owner);
  const token = await tokenFor(id, owner);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.match(html, /<meta name="robots" content="noindex"/);
});

test("the shared page does not embed the token that unlocks it", async () => {
  const id = seed(owner);
  const token = await tokenFor(id, owner);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  const embedded = html.match(/id="evaluation">(.*?)<\/script>/s)[1];
  assert.ok(
    !embedded.includes(token),
    "the record must not carry its own share token",
  );
  assert.ok(!embedded.includes("share_token"), "nor the column name");
});

test("a revoked link stops working immediately", async () => {
  const id = seed(owner);
  const token = await tokenFor(id, owner);
  assert.equal((await fetch(`${baseUrl}/s/${token}`)).status, 200);

  await share("DELETE", id, owner);

  const response = await fetch(`${baseUrl}/s/${token}`);
  await response.body?.cancel();
  assert.equal(response.status, 404, "no grace period");
});

test("an invented token is a 404, whatever shape it takes", async () => {
  for (const token of ["nonsense", "../../etc/passwd", "a".repeat(43)]) {
    const response = await fetch(`${baseUrl}/s/${encodeURIComponent(token)}`);
    await response.body?.cancel();
    assert.equal(response.status, 404, `token "${token}"`);
  }
});

test("a prompt containing a closing script tag does not break a shared page", async () => {
  const id = seed(
    owner,
    "before </script><script>window.pwned=1</script> after",
  );
  const token = await tokenFor(id, owner);
  const html = await (await fetch(`${baseUrl}/s/${token}`)).text();

  assert.ok(!html.includes("</script><script>window.pwned"));
  assert.match(
    html,
    /\\u003c\/script>/,
    "escaped, exactly as on the owner’s own page",
  );
});

test("an owner can download their result as JSON", async () => {
  const id = seed(owner, "a downloadable prompt");
  const response = await fetch(`${baseUrl}/api/evaluations/${at(id)}.json`, {
    headers: { Cookie: owner.cookie },
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.match(
    response.headers.get("content-disposition"),
    /attachment; filename="[^"]+\.json"/,
    "a download, not a page",
  );
  assert.equal((await response.json()).prompt, "a downloadable prompt");
});

test("an owner can download their result as Markdown", async () => {
  const id = seed(owner);
  const response = await fetch(`${baseUrl}/api/evaluations/${at(id)}.md`, {
    headers: { Cookie: owner.cookie },
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/markdown/);
  assert.match(
    response.headers.get("content-disposition"),
    /attachment; filename="[^"]+\.md"/,
  );
  assert.match(await response.text(), /^# /m);
});

test("a stranger cannot download either form", async () => {
  const id = seed(owner);

  for (const suffix of ["json", "md"]) {
    const response = await fetch(
      `${baseUrl}/api/evaluations/${at(id)}.${suffix}`,
      {
        headers: { Cookie: stranger.cookie },
      },
    );
    await response.body?.cancel();
    assert.equal(response.status, 404, suffix);
  }
});

test("the download filename cannot be steered by the prompt", async () => {
  const id = seed(owner, 'evil"; filename="owned.sh');
  const response = await fetch(`${baseUrl}/api/evaluations/${at(id)}.json`, {
    headers: { Cookie: owner.cookie },
  });
  await response.body?.cancel();

  const disposition = response.headers.get("content-disposition");
  assert.ok(!disposition.includes("owned.sh"), disposition);
  assert.match(
    disposition,
    /filename="promptsmith-[\w-]+\.json"/,
    "the permalink names the file, nothing else",
  );
});

test("a share link uses the configured base when there is one", async () => {
  const configured = createConfig({
    DATABASE_PATH: path.join(tmpDir, "configured.sqlite"),
    OPENAI_API_KEY: "test-key-not-used",
    COOKIE_SECURE: "false",
    PUBLIC_URL: "https://promptsmith.example",
  });
  const otherDb = openDatabase(configured.db.file);
  const otherContext = createAppContext({
    config: configured,
    db: otherDb,
    client: {},
    logger: createMemoryLogger(),
  });
  const otherServer = createApp(otherContext).listen(0);
  await new Promise((resolve) => otherServer.once("listening", resolve));
  const otherUrl = `http://127.0.0.1:${otherServer.address().port}`;

  try {
    const who = await signedInAgent(otherUrl, otherContext);
    const id = otherContext.repository.insertEvaluation(
      "p",
      makeStoredRecord(),
      who.user.id,
    );
    const slug = otherContext.repository.publicIdOf(id);
    const response = await fetch(`${otherUrl}/api/evaluations/${slug}/share`, {
      method: "POST",
      headers: { Cookie: who.cookie },
    });
    const { url } = await response.json();

    assert.match(url, /^https:\/\/promptsmith\.example\/s\//, url);
  } finally {
    await new Promise((resolve) => otherServer.close(resolve));
    otherDb.close();
  }
});

async function shareUrlUnder(env, headers = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-origin-"));
  const config = createConfig({
    DATABASE_PATH: path.join(dir, "test.sqlite"),
    OPENAI_API_KEY: "test-key-not-used",
    COOKIE_SECURE: "false",
    ...env,
  });

  const ownDb = openDatabase(config.db.file);
  const ownContext = createAppContext({
    config,
    db: ownDb,
    client: {},
    logger: createMemoryLogger(),
  });
  const ownServer = createApp(ownContext).listen(0);
  await new Promise((resolve) => ownServer.once("listening", resolve));
  const ownUrl = `http://127.0.0.1:${ownServer.address().port}`;

  try {
    const who = await signedInAgent(ownUrl, ownContext);
    const id = ownContext.repository.insertEvaluation(
      "p",
      makeStoredRecord(),
      who.user.id,
    );
    const slug = ownContext.repository.publicIdOf(id);
    const response = await fetch(`${ownUrl}/api/evaluations/${slug}/share`, {
      method: "POST",
      headers: { Cookie: who.cookie, ...headers },
    });
    const { url } = await response.json();
    return url;
  } finally {
    await new Promise((resolve) => ownServer.close(resolve));
    ownDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const FORWARDED = {
  "X-Forwarded-Host": "promptsmith.example",
  "X-Forwarded-Proto": "https",
};

test("behind a trusted proxy, a share link carries the public host", async () => {
  const url = await shareUrlUnder({ TRUST_PROXY: "1" }, FORWARDED);

  assert.match(url, /^https:\/\/promptsmith\.example\/s\//, url);
});

test("with no proxy configured, a forged forwarding header is ignored", async () => {
  const url = await shareUrlUnder({}, FORWARDED);

  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/s\//, url);
  assert.doesNotMatch(
    url,
    /promptsmith\.example/,
    "a client cannot choose the host it is given",
  );
});

test("with no proxy and no configured base, the link keeps the port it was reached on", async () => {
  const url = await shareUrlUnder({});

  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/s\//, url);
});
