import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createApp } from "../server.js";
import { createConfig } from "../config/index.js";
import { createAppContext, prepareStorage } from "../app/context.js";
import { openDatabase } from "../db/database.js";
import { runMigrations, MIGRATIONS } from "../db/migrations.js";
import { signedInAgent } from "./helpers/auth.js";
import { makeStoredRecord } from "./helpers/fixtures.js";
import { createMemoryLogger } from "../lib/logger.js";
import { createMemoryMailer } from "../lib/mailer.js";
import { AppError, DatabaseError, GENERIC_MESSAGE } from "../lib/errors.js";
import { createSubmissionService } from "../services/submission.service.js";
import { carriedFrom } from "../domain/content/sections.js";
import { readSettingField } from "../domain/settings.js";
import { fromEvaluationRow } from "../db/evaluation-rows.js";
import { storedEvaluationSchema } from "../domain/contract.js";
import {
  createRateLimitStore,
  createRateLimiter,
  rateLimit,
} from "../lib/rate-limit.js";
import { seedDemo } from "../scripts/seed-demo.js";
import { startServer } from "../bin/serve.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-integrity-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "http://promptsmith.test",
  MAX_BODY_BYTES: "2kb",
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
    mailer: createMemoryMailer(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context, { credits: 10 });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function form(route, who, body) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...(who ? { Cookie: who.cookie } : {}),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
}

function queued(userId) {
  const ledgerId = context.credits.reserve(userId);
  return context.submissions.create({
    userId,
    prompt: "a queued prompt",
    ledgerId,
  });
}

test("the queue loop never rejects, even when claiming fails", async () => {
  const logger = createMemoryLogger();
  const queue = createSubmissionService({
    db,
    submissions: {
      claimNext: () => {
        throw new DatabaseError("disk gone");
      },
    },
    credits: context.credits,
    service: {},
    settings: context.settings,
    logger,
  });
  await queue.run();
  assert.ok(logger.lines.some((line) => /disk gone/.test(line.message)));
});

test("recovery fails and refunds interrupted rows all or nothing", () => {
  const user = member.user.id;
  const a = queued(user);
  const b = queued(user);
  context.submissions.claimNext(10);
  const before = context.credits.balance(user);

  let calls = 0;
  const original = context.credits.refund;
  context.credits.refund = (...args) => {
    calls += 1;
    if (calls === 2) throw new DatabaseError("refund failed");
    return original(...args);
  };
  try {
    assert.throws(() => context.submissionService.recover(), DatabaseError);
  } finally {
    context.credits.refund = original;
  }
  assert.equal(context.credits.balance(user), before, "no refund was kept");
  for (const row of [a, b]) {
    assert.equal(
      context.submissions.findByPublicId(row.publicId).state,
      "running",
    );
  }
  assert.equal(
    context.submissionService.recover(),
    2,
    "a later recovery still finds them",
  );
});

test("a finished submission cannot be overwritten by a late worker", () => {
  const row = queued(member.user.id);
  const evaluation = context.repository.insertEvaluation(
    "late",
    makeStoredRecord(),
    member.user.id,
  );
  context.submissions.markFailed(row.id, "interrupted");
  assert.equal(context.submissions.markDone(row.id, evaluation), false);
  assert.equal(
    context.submissions.findByPublicId(row.publicId).state,
    "failed",
  );
});

test("a failing migration leaves no partial schema and no version bump", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-atomic-"));
  const file = path.join(dir, "a.sqlite");
  const raw = new Database(file);
  runMigrations(raw);
  const version = Number(raw.pragma("user_version", { simple: true }));
  MIGRATIONS.push({
    version: version + 1,
    up(conn) {
      conn.exec("CREATE TABLE half_done (a); SELECT * FROM no_such_table;");
    },
  });
  try {
    assert.throws(() => runMigrations(raw));
    const half = raw
      .prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'")
      .get();
    assert.equal(half, undefined, "the half-run step was rolled back");
    assert.equal(Number(raw.pragma("user_version", { simple: true })), version);
    raw.close();
    assert.throws(
      () => openDatabase(file),
      DatabaseError,
      "driver errors arrive wrapped",
    );
  } finally {
    MIGRATIONS.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a password link is not spent when saving the password fails", async () => {
  const account = await context.auth.invite({
    email: "linkuser@example.com",
    role: "user",
  });
  const token = context.passwordTokens.mint(account.id, "invite");
  const original = context.users.updatePassword;
  context.users.updatePassword = () => {
    throw new DatabaseError("write failed");
  };
  try {
    const failed = await form(
      `/set-password/${token}`,
      null,
      "password=a+long+enough+password",
    );
    assert.equal(failed.status, 500);
  } finally {
    context.users.updatePassword = original;
  }
  const retried = await form(
    `/set-password/${token}`,
    null,
    "password=a+long+enough+password",
  );
  assert.equal(retried.status, 302, "the same link still works");
});

test("setting a password for an account that does not exist gives null", async () => {
  assert.equal(
    await context.auth.setPassword(987_654, "a long enough password"),
    null,
  );
});

test("an admin reading a member review sees its revisions", async () => {
  const first = context.repository.insertEvaluation(
    "v1",
    makeStoredRecord(),
    member.user.id,
  );
  const second = context.repository.insertEvaluation(
    "v2",
    makeStoredRecord(),
    member.user.id,
    null,
    first,
  );
  const slug = context.repository.publicIdOf(second);
  const html = await (
    await fetch(`${baseUrl}/e/${slug}`, { headers: { Cookie: admin.cookie } })
  ).text();
  assert.match(html, /id="revisions"/);
});

test("the content editor does not carry request-only keys as hidden fields", () => {
  const carried = carriedFrom(
    [],
    { confirm: "yes", part: "a", row: "2", note: "n", kept: "x" },
    "a",
  );
  assert.deepEqual(
    carried.map((entry) => entry.name),
    ["kept"],
  );
});

test("an error on an HTML page renders a page, not JSON", async () => {
  const original = context.content.read;
  context.content.read = () => {
    throw new Error("boom");
  };
  try {
    const response = await fetch(`${baseUrl}/pricing`);
    assert.equal(response.status, 500);
    assert.match(response.headers.get("content-type"), /text\/html/);
  } finally {
    context.content.read = original;
  }
});

test("an AppError keeps its public status and message", async () => {
  const original = context.content.read;
  context.content.read = () => {
    throw new AppError("internal detail", {
      publicStatus: 503,
      publicMessage: "Try later.",
    });
  };
  try {
    const response = await fetch(`${baseUrl}/api/config`, {
      headers: { Cookie: member.cookie },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Try later." });
  } finally {
    context.content.read = original;
  }
});

test("form bodies obey the same size limit as JSON bodies", async () => {
  const response = await form(
    "/login",
    null,
    `email=a%40b.c&password=${"x".repeat(5000)}`,
  );
  assert.equal(
    response.status,
    400,
    "bodyErrors answers an over-limit body with 400",
  );
});

test("non-string credentials are refused, not a 500", async () => {
  context.settings.set("open_signups", true);
  for (const route of ["/login", "/signup"]) {
    const response = await fetch(`${baseUrl}${route}`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: 1, password: 12345678901 }),
    });
    assert.notEqual(response.status, 500, route);
  }
});

test("a database outage during sign-up is not reported as a taken email", async () => {
  context.settings.set("open_signups", true);
  const original = context.users.insertUser;
  context.users.insertUser = () => {
    throw new DatabaseError("database is locked");
  };
  try {
    const response = await form(
      "/signup",
      null,
      "email=new%40example.com&password=long+enough+pw",
    );
    assert.equal(response.status, 500);
  } finally {
    context.users.insertUser = original;
  }
});

test("the demo seed links saved prompts and stores structural risks as objects", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-seed-"));
  const seedDb = openDatabase(path.join(dir, "seed.sqlite"));
  try {
    await seedDemo({ db: seedDb, now: new Date("2026-06-01T12:00:00Z") });
    const linked = seedDb
      .prepare(
        "SELECT COUNT(*) AS n FROM evaluations WHERE prompt_id IS NOT NULL",
      )
      .get().n;
    assert.ok(linked > 0, "some seeded reviews belong to a saved prompt");
    for (const row of seedDb
      .prepare("SELECT structural_risks FROM evaluations")
      .all()) {
      for (const risk of JSON.parse(row.structural_risks)) {
        assert.equal(typeof risk, "object");
        assert.ok(risk.kind && risk.quote && risk.note);
      }
    }
  } finally {
    seedDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("preparing storage sweeps expired sessions and held prompts", () => {
  db.prepare(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES ('old', ?, ?)",
  ).run(member.user.id, "2000-01-01T00:00:00.000Z");
  prepareStorage(context);
  assert.equal(
    db.prepare("SELECT token FROM sessions WHERE token = 'old'").get(),
    undefined,
  );
});

test("numeric settings from the environment must be whole, in range, and clean", () => {
  assert.equal(
    createConfig({ RATE_LIMIT_MAX: "0" }).rateLimit.maxPerWindow,
    10,
  );
  assert.equal(
    createConfig({ RATE_LIMIT_MAX: "10abc" }).rateLimit.maxPerWindow,
    10,
  );
  assert.equal(createConfig({ SESSION_DAYS: "-1" }).session.days, 30);
  assert.equal(createConfig({ OPENAI_MAX_RETRIES: "0" }).openai.maxRetries, 0);
  assert.equal(createConfig({ PORT: "8080" }).port, 8080);
});

test("a parent owned by someone else is not used as the comparison", () => {
  const foreign = context.repository.insertEvaluation(
    "theirs",
    makeStoredRecord(),
    admin.user.id,
  );
  const mine = context.repository.insertEvaluation(
    "mine",
    makeStoredRecord(),
    member.user.id,
    null,
    foreign,
  );
  assert.equal(context.repository.parentIdOf(mine), null);
});

test("a listing page without a limit does not fail", () => {
  assert.doesNotThrow(() =>
    context.repository.listEvaluations({ userId: member.user.id }),
  );
});

test("purging a review keeps the paid submission that produced it", () => {
  const row = queued(member.user.id);
  const id = context.repository.insertEvaluation(
    "paid",
    makeStoredRecord(),
    member.user.id,
  );
  context.submissions.claimNext(10);
  context.submissions.markDone(row.id, id);
  context.repository.trashEvaluation(id);
  assert.equal(context.repository.purgeEvaluation(id), true);
  const kept = db
    .prepare("SELECT state, evaluation_id FROM submissions WHERE id = ?")
    .get(row.id);
  assert.ok(kept, "the submission row still exists");
  assert.equal(kept.evaluation_id, null);
});

test("a corrupt top improvement still reads as a valid stored evaluation", () => {
  const id = context.repository.insertEvaluation(
    "corrupt",
    makeStoredRecord(),
    member.user.id,
  );
  db.prepare(
    "UPDATE evaluations SET top_improvement = 'not json' WHERE id = ?",
  ).run(id);
  const row = db.prepare("SELECT * FROM evaluations WHERE id = ?").get(id);
  const dimensions = db
    .prepare("SELECT * FROM evaluation_dimensions WHERE evaluation_id = ?")
    .all(id);
  const record = fromEvaluationRow(row, dimensions, createMemoryLogger());
  assert.ok(storedEvaluationSchema.safeParse(record).success);
});

test("sharing a review that vanished mid-request answers 404, not /s/null", async () => {
  const id = context.repository.insertEvaluation(
    "share",
    makeStoredRecord(),
    member.user.id,
  );
  const slug = context.repository.publicIdOf(id);
  const original = context.repository.shareEvaluation;
  context.repository.shareEvaluation = () => null;
  try {
    const response = await fetch(`${baseUrl}/api/evaluations/${slug}/share`, {
      method: "POST",
      headers: { Cookie: member.cookie },
    });
    assert.equal(response.status, 404);
  } finally {
    context.repository.shareEvaluation = original;
  }
});

test("a JSON download of a review that vanished answers 404", async () => {
  const id = context.repository.insertEvaluation(
    "gone",
    makeStoredRecord(),
    member.user.id,
  );
  const slug = context.repository.publicIdOf(id);
  const original = context.repository.findEvaluation;
  context.repository.findEvaluation = () => null;
  try {
    const response = await fetch(`${baseUrl}/api/evaluations/${slug}.json`, {
      headers: { Cookie: member.cookie },
    });
    assert.equal(response.status, 404);
  } finally {
    context.repository.findEvaluation = original;
  }
});

test("an unexpected failure is stored with the generic message, not its internals", async () => {
  const row = queued(member.user.id);
  const queue = createSubmissionService({
    db,
    submissions: context.submissions,
    credits: context.credits,
    service: {
      createEvaluation: async () => {
        throw new Error("SQLITE_IOERR at /var/secret/path");
      },
    },
    settings: context.settings,
    logger: createMemoryLogger(),
  });
  await queue.run();
  const stored = context.submissions.findByPublicId(row.publicId);
  assert.equal(stored.state, "failed");
  assert.equal(stored.failure, GENERIC_MESSAGE);
});

test("the maintenance toggle records which admin changed it", async () => {
  await form("/admin/maintenance", admin, "on=false");
  const stored = db
    .prepare("SELECT updated_by FROM settings WHERE key = 'maintenance_mode'")
    .get();
  assert.equal(stored.updated_by, admin.user.id);
});

test("an empty number field is invalid, not zero", () => {
  assert.ok(
    Number.isNaN(readSettingField("signup_credits", { signup_credits: "" })),
  );
});

test("a stored setting that no longer passes its schema falls back to the default", () => {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('openai_model', '\"retired-model\"') " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run();
  context.settings.invalidate?.();
  assert.notEqual(context.settings.get("openai_model"), "retired-model");
});

test("restoring a revision that no longer passes validation is refused", () => {
  const before = context.content.read("pricing");
  db.prepare(
    "INSERT INTO content_revisions (key, value, note) VALUES ('pricing', '{\"plans\":\"broken\"}', 'old')",
  ).run();
  const id = db.prepare("SELECT max(id) AS id FROM content_revisions").get().id;
  assert.equal(context.content.restore(id), false);
  assert.deepEqual(context.content.read("pricing"), before);
});

test("one unreadable revision does not break the history list", () => {
  db.prepare(
    "INSERT INTO content_revisions (key, value, note) VALUES ('help', 'not json', 'bad')",
  ).run();
  assert.doesNotThrow(() => context.content.revisions("help"));
});

test("the RateLimit-Limit header shows the ceiling actually used", async () => {
  const store = createRateLimitStore(db);
  let first = true;
  const bounds = () => {
    if (first) {
      first = false;
      return { windowMs: 1000, max: 5 };
    }
    return { windowMs: 1000 };
  };
  const middleware = rateLimit({ store, bounds, message: "x" });
  const headers = {};
  await new Promise((resolve) =>
    middleware(
      { ip: "h1" },
      {
        setHeader: (k, v) => {
          headers[k] = v;
        },
      },
      resolve,
    ),
  );
  assert.equal(headers["RateLimit-Limit"], "5");
});

test("resetting one key leaves other keys alone", () => {
  const store = createRateLimitStore(db);
  const limiter = createRateLimiter({ store, windowMs: 60_000, max: 5 });
  limiter.check("reset:a");
  limiter.check("reset:b");
  limiter.reset("reset:a");
  assert.equal(
    db.prepare("SELECT key FROM rate_limit_windows WHERE key = 'reset:b'").get()
      .key,
    "reset:b",
  );
  assert.equal(
    db
      .prepare("SELECT key FROM rate_limit_windows WHERE key = 'reset:a'")
      .get(),
    undefined,
  );
});

test("a port already in use is reported, not an unhandled error", async () => {
  const blocker = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => blocker.once("listening", resolve));
  const port = blocker.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-serve-"));
  const logger = createMemoryLogger();
  const serveConfig = createConfig({
    DATABASE_PATH: path.join(dir, "s.sqlite"),
    OPENAI_API_KEY: "k",
  });
  const own = createAppContext({
    config: serveConfig,
    client: {},
    logger,
    mailer: createMemoryMailer(),
  });
  try {
    const started = startServer({
      port,
      host: "127.0.0.1",
      context: own,
      signals: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(
      logger.lines.some((line) =>
        /EADDRINUSE|already in use/.test(line.message),
      ),
    );
    assert.equal(
      process.exitCode,
      1,
      "the failure is reported in the exit code",
    );
    await started.shutdown();
  } finally {
    process.exitCode = undefined;
    blocker.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("shutdown closes the server and the database", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-serve-"));
  const serveConfig = createConfig({
    DATABASE_PATH: path.join(dir, "s.sqlite"),
    OPENAI_API_KEY: "k",
  });
  const own = createAppContext({
    config: serveConfig,
    client: {},
    logger: createMemoryLogger(),
    mailer: createMemoryMailer(),
  });
  try {
    const started = startServer({
      port: 0,
      host: "127.0.0.1",
      context: own,
      signals: false,
    });
    await new Promise((resolve) => started.server.once("listening", resolve));
    await started.shutdown();
    assert.equal(started.server.listening, false);
    assert.equal(own.db.open, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
