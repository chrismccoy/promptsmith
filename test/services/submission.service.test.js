import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createCreditsRepository } from "../../db/credits.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { createEvaluationService } from "../../db/../services/evaluation.service.js";
import { createSubmissionsRepository } from "../../db/submissions.repository.js";
import { createSubmissionService } from "../../services/submission.service.js";
import { createMemoryLogger } from "../../lib/logger.js";
import { GENERIC_MESSAGE } from "../../lib/errors.js";
import { makeModelOutput, makeUsage } from "../helpers/fixtures.js";

function tempWorld({ balance = 1, provider, notify, maxConcurrent } = {}) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "promptsmith-submission-service-"),
  );
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const logger = createMemoryLogger();
  const users = createUsersRepository(db);
  const alice = users.insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const credits = createCreditsRepository(db);
  if (balance > 0) credits.grant(alice, balance, "admin_grant");

  const repository = createEvaluationsRepository(db, { logger });
  const submissions = createSubmissionsRepository(db);
  const service = createEvaluationService({
    provider: provider ?? {
      evaluatePrompt: async () => ({
        output: makeModelOutput(),
        usage: makeUsage(),
      }),
    },
    repository,
    logger,
  });

  const submissionService = createSubmissionService({
    db,
    submissions,
    credits,
    service,
    settings: { get: () => "a-model" },
    logger,
    notify,
    maxConcurrent,
  });

  return {
    db,
    alice,
    credits,
    submissions,
    logger,
    submit: submissionService.submit,
    run: submissionService.run,
    recover: submissionService.recover,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function brokenWorld(db, credits, submissions) {
  return createSubmissionService({
    db,
    submissions,
    credits,
    service: { createEvaluation: async () => ({}) },
    settings: { get: () => "a-model" },
    logger: createMemoryLogger(),
  });
}

test("submitting reserves a credit and writes the row together", () => {
  const { submissions, credits, submit, alice, cleanup } = tempWorld({
    balance: 1,
  });
  try {
    const result = submit({ userId: alice, prompt: "write a haiku" });

    assert.equal(result.ok, true);
    assert.equal(credits.balance(alice), 0);
    const row = submissions.findByPublicId(result.publicId);
    assert.equal(row.state, "pending");
    assert.ok(row.ledger_id, "and the row knows which credit to give back");
  } finally {
    cleanup();
  }
});

test("no credits means no row, so nothing is left for a runner to pick up", () => {
  const { db, submit, alice, cleanup } = tempWorld({ balance: 0 });
  try {
    const result = submit({ userId: alice, prompt: "p" });

    assert.equal(result.ok, false);
    assert.equal(result.reason, "insufficient");
    assert.equal(db.prepare("SELECT count(*) n FROM submissions").get().n, 0);
  } finally {
    cleanup();
  }
});

test("twenty submissions against ten credits produce exactly ten rows", () => {
  const { db, submit, alice, cleanup } = tempWorld({ balance: 10 });
  try {
    const results = Array.from({ length: 20 }, () =>
      submit({ userId: alice, prompt: "p" }),
    );

    assert.equal(results.filter((r) => r.ok).length, 10);
    assert.equal(db.prepare("SELECT count(*) n FROM submissions").get().n, 10);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM credit_ledger WHERE reason = 'analysis'",
        )
        .get().n,
      10,
    );
  } finally {
    cleanup();
  }
});

test("a reservation that cannot become a row is rolled back, not left behind", () => {
  const { db, credits, submissions, submit, alice, cleanup } = tempWorld({
    balance: 1,
  });
  try {
    const broken = {
      ...submissions,
      create: () => {
        throw new Error("the disk is full");
      },
    };
    const service = brokenWorld(db, credits, broken);

    assert.throws(
      () => service.submit({ userId: alice, prompt: "p" }),
      /disk is full/,
    );

    assert.equal(credits.balance(alice), 1, "the credit was not taken");
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM credit_ledger WHERE reason = 'analysis'",
        )
        .get().n,
      0,
    );
  } finally {
    cleanup();
  }
});

test("a finished run settles the credit and links the review", async () => {
  const { submit, submissions, credits, alice, run, cleanup } = tempWorld({
    balance: 1,
  });
  try {
    const { publicId } = submit({ userId: alice, prompt: "write a haiku" });
    await run();

    const row = submissions.findByPublicId(publicId);
    assert.equal(row.state, "done");
    assert.ok(row.evaluation_id, "the review it produced");
    assert.equal(credits.balance(alice), 0, "spent, not refunded");
  } finally {
    cleanup();
  }
});

test("a provider failure refunds exactly once and stores only a safe message", async () => {
  const { submit, submissions, credits, alice, run, cleanup } = tempWorld({
    balance: 1,
    provider: {
      evaluatePrompt: async () => {
        throw new Error("the provider is down");
      },
    },
  });
  try {
    const { publicId } = submit({ userId: alice, prompt: "p" });
    await run();

    const row = submissions.findByPublicId(publicId);
    assert.equal(row.state, "failed");
    assert.equal(row.failure, GENERIC_MESSAGE);
    assert.equal(
      credits.balance(alice),
      1,
      "the analysis did not happen, so it is not charged",
    );
    assert.equal(
      credits.listEntries(alice).filter((entry) => entry.reason === "refund")
        .length,
      1,
      "refunded once",
    );
  } finally {
    cleanup();
  }
});

test("a row left running is failed and refunded at the next boot, once", () => {
  const { submissions, credits, alice, submit, recover, cleanup } = tempWorld({
    balance: 1,
  });
  try {
    const { publicId } = submit({ userId: alice, prompt: "p" });
    submissions.claimNext(1);

    assert.equal(recover(), 1);
    assert.equal(recover(), 0, "booting twice refunds once");

    assert.equal(submissions.findByPublicId(publicId).state, "failed");
    assert.equal(credits.balance(alice), 1);
    assert.equal(
      credits.listEntries(alice).filter((entry) => entry.reason === "refund")
        .length,
      1,
    );
  } finally {
    cleanup();
  }
});

test("a pending row at boot is run, not failed", async () => {
  const { submit, submissions, alice, recover, run, cleanup } = tempWorld({
    balance: 1,
  });
  try {
    const { publicId } = submit({ userId: alice, prompt: "p" });

    assert.equal(recover(), 0);
    assert.equal(
      submissions.findByPublicId(publicId).state,
      "pending",
      "nothing was attempted",
    );

    await run();
    assert.equal(submissions.findByPublicId(publicId).state, "done");
  } finally {
    cleanup();
  }
});

test("the concurrency cap holds", async () => {
  let inFlight = 0;
  let peak = 0;
  const { submit, alice, run, cleanup } = tempWorld({
    balance: 5,
    maxConcurrent: 2,
    provider: {
      evaluatePrompt: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return { output: makeModelOutput(), usage: makeUsage() };
      },
    },
  });
  try {
    for (let n = 0; n < 5; n += 1) submit({ userId: alice, prompt: `p${n}` });
    await run();

    assert.ok(peak <= 2, `two at a time, saw ${peak}`);
  } finally {
    cleanup();
  }
});

test("the runner works through everything, not just the first batch", async () => {
  const { submit, submissions, alice, run, cleanup } = tempWorld({
    balance: 5,
    maxConcurrent: 2,
  });
  try {
    for (let n = 0; n < 5; n += 1) submit({ userId: alice, prompt: `p${n}` });
    await run();

    const rows = submissions.listForUser(alice, { limit: 10, offset: 0 });
    assert.equal(rows.length, 5);
    assert.ok(
      rows.every((row) => row.state === "done"),
      "none left behind",
    );
  } finally {
    cleanup();
  }
});

test("a notify that throws does not change what happened", async () => {
  const { submit, submissions, alice, run, cleanup } = tempWorld({
    balance: 1,
    notify: {
      analysisReady: async () => {
        throw new Error("mail exploded");
      },
      analysisFailed: async () => {},
    },
  });
  try {
    const { publicId } = submit({ userId: alice, prompt: "p" });
    await run();

    assert.equal(
      submissions.findByPublicId(publicId).state,
      "done",
      "the review happened",
    );
  } finally {
    cleanup();
  }
});

test("a finished submission is told about, with its score and permalink", async () => {
  const told = [];
  const { submit, alice, run, cleanup } = tempWorld({
    balance: 1,
    notify: {
      analysisReady: async (userId, review) => told.push({ userId, ...review }),
      analysisFailed: async () => {},
    },
  });
  try {
    submit({ userId: alice, prompt: "write a haiku" });
    await run();

    assert.equal(told.length, 1);
    assert.equal(told[0].userId, alice);
    assert.equal(told[0].publicId.length, 12);
    assert.ok(typeof told[0].score === "number");
  } finally {
    cleanup();
  }
});
