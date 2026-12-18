import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createApp } from "../server.js";
import { createConfig } from "../config/index.js";
import { createAppContext } from "../app/context.js";
import { openDatabase } from "../db/database.js";
import { signedInAgent } from "./helpers/auth.js";
import {
  makeModelOutput,
  makeStubClient,
  okResponse,
  makeStoredRecord,
} from "./helpers/fixtures.js";
import { createMemoryLogger } from "../lib/logger.js";
import { createMemoryMailer } from "../lib/mailer.js";
import { DatabaseError } from "../lib/errors.js";
import { createSubmissionService } from "../services/submission.service.js";
import { backdate, removeDatabaseFiles } from "../scripts/seed-demo.js";
import { startServer } from "../bin/serve.js";
import { ROOT_DIR } from "../lib/root.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-gaps-"));
const testConfig = createConfig({
  DATABASE_PATH: path.join(tmpDir, "test.sqlite"),
  OPENAI_API_KEY: "test-key-not-used",
  COOKIE_SECURE: "false",
  PUBLIC_URL: "http://promptsmith.test",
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
    client: makeStubClient(() => okResponse(makeModelOutput())),
    logger: createMemoryLogger(),
    mailer: createMemoryMailer(),
  });
  server = createApp(context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  admin = await signedInAgent(baseUrl, context, { role: "admin" });
  member = await signedInAgent(baseUrl, context, { credits: 5 });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function runNode(args, env) {
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT_DIR,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

test("seed --fresh removes the database and its -wal and -shm files", () => {
  const file = path.join(tmpDir, "fresh.sqlite");
  for (const name of [file, `${file}-wal`, `${file}-shm`])
    fs.writeFileSync(name, "stale");
  removeDatabaseFiles(file);
  for (const name of [file, `${file}-wal`, `${file}-shm`])
    assert.equal(fs.existsSync(name), false, name);
});

test("backdate refuses an inherited key such as constructor", () => {
  assert.throws(
    () => backdate(db, "constructor", 1, "2026-01-01 00:00:00"),
    /does not backdate/,
  );
});

test("SIGTERM shuts the server down and closes the database", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-signal-"));
  const own = createAppContext({
    config: createConfig({
      DATABASE_PATH: path.join(dir, "s.sqlite"),
      OPENAI_API_KEY: "k",
    }),
    client: {},
    logger: createMemoryLogger(),
    mailer: createMemoryMailer(),
  });
  try {
    const before = process.listenerCount("SIGTERM");
    const started = startServer({ port: 0, host: "127.0.0.1", context: own });
    await new Promise((resolve) => started.server.once("listening", resolve));
    assert.equal(process.listenerCount("SIGTERM"), before + 1);

    process.emit("SIGTERM", "SIGTERM");
    await started.shutdown();
    assert.equal(started.server.listening, false);
    assert.equal(own.db.open, false);
    assert.equal(
      process.listenerCount("SIGTERM"),
      before,
      "the handler removes itself",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a trashed review never reports a share, even with a token left on it", () => {
  const id = context.repository.insertEvaluation(
    "t",
    makeStoredRecord(),
    member.user.id,
  );
  context.repository.trashEvaluation(id);
  db.prepare(
    "UPDATE evaluations SET share_token = 'leftover' WHERE id = ?",
  ).run(id);
  assert.equal(context.repository.shareEvaluation(id), null);
});

test("a credit that cannot be linked still returns the stored evaluation", async () => {
  const original = context.credits.settle;
  context.credits.settle = () => {
    throw new DatabaseError("link failed");
  };
  try {
    const response = await fetch(`${baseUrl}/api/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: member.cookie },
      body: JSON.stringify({
        prompt: "A prompt that is long enough to evaluate.",
      }),
    });
    assert.equal(response.status, 200);
    assert.ok((await response.json()).public_id);
  } finally {
    context.credits.settle = original;
  }
});

test("a stored evaluation whose recording fails is not refunded or failed", async () => {
  const user = member.user.id;
  const ledgerId = context.credits.reserve(user);
  const row = context.submissions.create({
    userId: user,
    prompt: "p",
    ledgerId,
  });
  const balance = context.credits.balance(user);
  const told = [];
  const queue = createSubmissionService({
    db,
    submissions: {
      ...context.submissions,
      markDone: () => {
        throw new DatabaseError("write failed");
      },
    },
    credits: context.credits,
    service: {
      createEvaluation: async () => ({
        id: context.repository.insertEvaluation("p", makeStoredRecord(), user),
        overall: { score: 7 },
        public_id: "x",
      }),
    },
    settings: context.settings,
    logger: createMemoryLogger(),
    notify: {
      analysisFailed: async () => told.push("failed"),
      analysisReady: async () => told.push("ready"),
    },
  });
  await queue.run();
  assert.equal(
    context.submissions.findByPublicId(row.publicId).state,
    "running",
  );
  assert.equal(context.credits.balance(user), balance, "not refunded");
  assert.deepEqual(told, [], "no failure mail for a review that exists");
});

test("a reset link whose mail did not go out says so on the account page", async () => {
  context.settings.set("mail_enabled", false);
  const response = await fetch(
    `${baseUrl}/admin/users/${member.user.id}/reset`,
    {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: admin.cookie },
    },
  );
  assert.equal(response.status, 302);
  assert.equal(
    response.headers.get("location"),
    `/admin/users/${member.user.id}?mail=unsent`,
  );
});

test("the maintenance script closes a database it opened itself", () => {
  const file = path.join(tmpDir, "maint.sqlite");
  const probe = [
    "--input-type=module",
    "-e",
    `import fs from 'node:fs';
     const { runMaintenance } = await import('./scripts/maintenance.js');
     runMaintenance('status');
     console.log(fs.existsSync(${JSON.stringify(`${file}-wal`)}) ? 'wal-left' : 'closed');`,
  ];
  const { stdout } = runNode(probe, { DATABASE_PATH: file });
  assert.match(
    stdout,
    /closed/,
    "closing a WAL database removes its -wal file",
  );
});

test("create-admin reads ADMIN_PASSWORD, and warns about a password argument", () => {
  const file = path.join(tmpDir, "admins.sqlite");
  const fromEnv = runNode(["scripts/create-admin.js", "envadmin@example.com"], {
    DATABASE_PATH: file,
    ADMIN_PASSWORD: "a long enough password",
  });
  assert.equal(fromEnv.status, 0, fromEnv.stderr);
  assert.doesNotMatch(fromEnv.stdout, /Password:/, "not generated");

  const fromArg = runNode(
    [
      "scripts/create-admin.js",
      "argadmin@example.com",
      "another long password",
    ],
    {
      DATABASE_PATH: file,
      ADMIN_PASSWORD: "",
    },
  );
  assert.equal(fromArg.status, 0);
  assert.match(fromArg.stderr, /shell history/);
});
