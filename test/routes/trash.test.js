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

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "promptsmith-trash-routes-"),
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
let owner;
let stranger;
let pager;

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
  pager = await signedInAgent(baseUrl, context);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function seed(who, prompt = "a prompt") {
  return context.repository.insertEvaluation(
    prompt,
    makeStoredRecord(),
    who.user.id,
  );
}

async function page(route, who) {
  const response = await fetch(`${baseUrl}${route}`, {
    redirect: "manual",
    headers: { Cookie: who.cookie },
  });
  return { status: response.status, html: await response.text() };
}

async function act(route, who, fields = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: who.cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
  await response.body?.cancel();
  return response;
}

test("trashing takes it out of history and puts it in the trash", async () => {
  const id = seed(owner, "a prompt to trash");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  assert.ok(
    !(await page("/history", owner)).html.includes("a prompt to trash"),
    "gone from history",
  );
  assert.match(
    (await page("/trash", owner)).html,
    /a prompt to trash/,
    "findable in the trash",
  );
});

test("restoring puts it back in history", async () => {
  const id = seed(owner, "a prompt to restore");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });
  await act(`/e/${at(id)}/restore`, owner);

  assert.match((await page("/history", owner)).html, /a prompt to restore/);
  assert.ok(
    !(await page("/trash", owner)).html.includes("a prompt to restore"),
  );
});

test("a trashed analysis cannot be opened by its own URL", async () => {
  const id = seed(owner, "hidden now");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  const response = await page(`/e/${at(id)}`, owner);
  assert.equal(
    response.status,
    404,
    "the trash hides it from its owner too, until restored",
  );
  assert.ok(!response.html.includes("hidden now"));
});

test("a trashed analysis is not downloadable", async () => {
  const id = seed(owner);
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  for (const suffix of ["json", "md"]) {
    const response = await fetch(
      `${baseUrl}/api/evaluations/${at(id)}.${suffix}`,
      {
        headers: { Cookie: owner.cookie },
      },
    );
    await response.body?.cancel();
    assert.equal(response.status, 404, suffix);
  }
});

test("a shared link dies when the analysis is trashed", async () => {
  const id = seed(owner);
  const token = context.repository.shareEvaluation(id);
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  const response = await fetch(`${baseUrl}/s/${token}`);
  await response.body?.cancel();
  assert.equal(response.status, 404);
});

test("a stranger can neither trash nor restore, and learns nothing", async () => {
  const id = seed(owner);
  assert.equal(
    (await act(`/e/${at(id)}/delete`, stranger, { confirm: "yes" })).status,
    404,
  );
  assert.ok(context.repository.findEvaluation(id), "still there");

  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });
  assert.equal((await act(`/e/${at(id)}/restore`, stranger)).status, 404);
  assert.equal(context.repository.findEvaluation(id), null, "still trashed");
  assert.equal(
    context.repository.findOwnerId(id, { includeTrashed: true }),
    owner.user.id,
    "and still theirs",
  );
});

test("one person’s trash is not another’s", async () => {
  const mine = seed(owner, "my trashed prompt");
  await act(`/e/${at(mine)}/delete`, owner, { confirm: "yes" });

  assert.ok(
    !(await page("/trash", stranger)).html.includes("my trashed prompt"),
  );
});

test("an empty trash says so rather than showing a broken list", async () => {
  const html = (await page("/trash", stranger)).html;
  assert.match(html, /class="[^"]*\bempty\b/);
});

test("the trash is always in the rail, and carries a count when it holds anything", async () => {
  const empty = await page("/history", stranger);
  assert.match(empty.html, /href="\/trash"/, "reachable even when empty");

  const id = seed(stranger);
  await act(`/e/${at(id)}/delete`, stranger, { confirm: "yes" });
  const filled = await page("/history", stranger);
  assert.match(
    filled.html,
    /href="\/trash"[\s\S]{0,400}tabular-nums">1</,
    "and badged once it holds one",
  );
});

test("the trash pages like history does", async () => {
  for (let i = 1; i <= 25; i += 1) {
    const id = seed(pager, `trashed number ${i}`);
    await act(`/e/${at(id)}/delete`, pager, { confirm: "yes" });
  }

  const first = await page("/trash", pager);
  const second = await page("/trash/page/2", pager);

  assert.match(first.html, /href="\/trash\/page\/2"/);
  assert.match(second.html, /trashed number 1</);
});

test("the trash requires a signed-in user", async () => {
  const response = await fetch(`${baseUrl}/trash`, { redirect: "manual" });
  await response.body?.cancel();
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/login?next=%2Ftrash");
});

test("the confirmation names the prompt about to go", async () => {
  const id = seed(owner, "the prompt that is about to go");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  const { status, html } = await page(`/e/${at(id)}/purge`, owner);
  assert.equal(status, 200);
  assert.match(
    html,
    /the prompt that is about to go/,
    "so you can see you picked the right one",
  );
  assert.match(html, /cannot be undone/i);
});

test("purging removes it for good", async () => {
  const id = seed(owner);
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });
  await act(`/e/${at(id)}/purge`, owner, { confirm: "yes" });

  assert.equal(
    context.repository.findOwnerId(id, { includeTrashed: true }),
    null,
    "the row is gone",
  );
});

test("an unconfirmed purge destroys nothing", async () => {
  const id = seed(owner);
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });
  await act(`/e/${at(id)}/purge`, owner);

  assert.equal(
    context.repository.findOwnerId(id, { includeTrashed: true }),
    owner.user.id,
    "still in the trash",
  );
});

test("something not in the trash cannot be purged", async () => {
  const id = seed(owner);
  const response = await act(`/e/${at(id)}/purge`, owner, { confirm: "yes" });

  assert.equal(response.status, 404, "purging is a second step, never a first");
  assert.ok(context.repository.findEvaluation(id), "and it is untouched");
});

test("a stranger cannot see the confirmation or act on it", async () => {
  const id = seed(owner, "not for you");
  await act(`/e/${at(id)}/delete`, owner, { confirm: "yes" });

  const seen = await page(`/e/${at(id)}/purge`, stranger);
  assert.equal(seen.status, 404);
  assert.ok(
    !seen.html.includes("not for you"),
    "the confirmation must not leak the prompt either",
  );

  assert.equal(
    (await act(`/e/${at(id)}/purge`, stranger, { confirm: "yes" })).status,
    404,
  );
  assert.equal(
    context.repository.findOwnerId(id, { includeTrashed: true }),
    owner.user.id,
    "still there",
  );
});

test("the page size is read from settings, not fixed in the code", async () => {
  context.settings.set("items_per_page", 5, null);
  try {
    const { html } = await page("/trash", pager);
    const rows = [...html.matchAll(/\/e\/[\w-]+\/restore/g)].length;

    assert.equal(rows, 5, "five rows, because that is what the setting says");
    assert.match(
      html,
      /Page 1 of 5/,
      "and twenty-five rows is five pages of five",
    );
  } finally {
    context.settings.set("items_per_page", 20, null);
  }
});

test("changing the page size takes effect without a restart", async () => {
  context.settings.set("items_per_page", 30, null);
  try {
    const { html } = await page("/trash", pager);
    assert.ok(!/Page 1 of/.test(html), "twenty-five rows now fit on one page");
  } finally {
    context.settings.set("items_per_page", 20, null);
  }
});

test("a page size outside the allowed range is refused", () => {
  for (const bad of [0, -1, 500]) {
    assert.throws(
      () => context.settings.set("items_per_page", bad, null),
      /items_per_page/,
    );
  }
});

test("the trash dresses its two actions as what they are", async () => {
  const { html } = await page("/trash", owner);

  assert.match(html, /class="btn btn-primary btn-sm">Restore/);
  assert.match(html, /class="btn btn-danger btn-sm"[^>]*>Delete for good/);
});
