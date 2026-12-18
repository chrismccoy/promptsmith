import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createUsersRepository } from "../../db/users.repository.js";
import { createEvaluationsRepository } from "../../db/evaluations.repository.js";
import { makeStoredRecord } from "../helpers/fixtures.js";
import { gradeEvaluation } from "../../domain/grading.js";

function tempWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-search-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  const users = createUsersRepository(db);
  const alice = users.insertUser({
    email: "a@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const bob = users.insertUser({
    email: "b@example.com",
    passwordHash: "x:y",
    role: "user",
  });
  const repo = createEvaluationsRepository(db);

  const seed = (userId, prompt, score) => {
    const base = makeStoredRecord();
    return repo.insertEvaluation(
      prompt,
      { ...base, overall: gradeEvaluation({ ...base.overall, score }) },
      userId,
    );
  };

  seed(alice, "You are a support agent handling refunds", 9.2);
  seed(alice, "You are a triage bot for incident reports", 7.4);
  seed(alice, "Summarise the contract", 4.1);
  seed(alice, "A prompt about 100% coverage", 8.0);
  seed(bob, "A support agent prompt belonging to bob", 9.0);

  return {
    repo,
    alice,
    bob,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a search matches the prompt text", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const found = repo.listEvaluations({
      limit: 50,
      userId: alice,
      search: "%agent%",
    });

    assert.equal(found.length, 1);
    assert.match(found[0].prompt_preview, /support agent/);
  } finally {
    cleanup();
  }
});

test("a search never widens whose reviews you see", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const found = repo.listEvaluations({
      limit: 50,
      userId: alice,
      search: "%agent%",
    });
    assert.ok(
      !found.some((row) => row.prompt_preview.includes("bob")),
      "still scoped to alice",
    );
  } finally {
    cleanup();
  }
});

test("the count agrees with the listing about what matched", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    for (const search of ["%agent%", "%prompt%", "%nothing here%", null]) {
      const listed = repo.listEvaluations({
        limit: 50,
        userId: alice,
        search,
      }).length;
      const counted = repo.countEvaluations({ userId: alice, search });

      assert.equal(counted, listed, `search ${search}`);
    }
  } finally {
    cleanup();
  }
});

test("a wildcard in the stored prompt is found by searching for it", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const found = repo.listEvaluations({
      limit: 50,
      userId: alice,
      search: "%100\\%%",
    });

    assert.equal(
      found.length,
      1,
      "escaped, so it matches one prompt rather than all four",
    );
    assert.match(found[0].prompt_preview, /100%/);
  } finally {
    cleanup();
  }
});

test("a grade filter narrows to that grade", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const found = repo.listEvaluations({
      limit: 50,
      userId: alice,
      grade: "A",
    });

    assert.equal(found.length, 1);
    assert.equal(found[0].overall.grade, "A");
    assert.equal(repo.countEvaluations({ userId: alice, grade: "A" }), 1);
  } finally {
    cleanup();
  }
});

test("a level filter narrows to that band", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const found = repo.listEvaluations({
      limit: 50,
      userId: alice,
      tier: "Advanced",
    });

    assert.equal(found.length, 2, "the 7.4 and the 8.0");
    assert.equal(repo.countEvaluations({ userId: alice, tier: "Advanced" }), 2);
  } finally {
    cleanup();
  }
});

test("a grade and a level cut differently, and compose into a band", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    assert.equal(
      repo.listEvaluations({
        limit: 50,
        userId: alice,
        tier: "Advanced",
        grade: "B",
      }).length,
      1,
    );
    assert.equal(
      repo.listEvaluations({
        limit: 50,
        userId: alice,
        tier: "Advanced",
        grade: "C",
      }).length,
      1,
    );
    assert.equal(
      repo.listEvaluations({
        limit: 50,
        userId: alice,
        tier: "Expert",
        grade: "C",
      }).length,
      0,
    );
  } finally {
    cleanup();
  }
});

test("a search and a grade compose", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    assert.equal(
      repo.listEvaluations({
        limit: 50,
        userId: alice,
        search: "%you are%",
        grade: "A",
      }).length,
      1,
    );
    assert.equal(
      repo.listEvaluations({
        limit: 50,
        userId: alice,
        search: "%summarise%",
        grade: "A",
      }).length,
      0,
    );
  } finally {
    cleanup();
  }
});

test("a search pages over the matching rows, not all of them", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const first = repo.listEvaluations({
      limit: 1,
      userId: alice,
      search: "%you are%",
      offset: 0,
    });
    const second = repo.listEvaluations({
      limit: 1,
      userId: alice,
      search: "%you are%",
      offset: 1,
    });
    const third = repo.listEvaluations({
      limit: 1,
      userId: alice,
      search: "%you are%",
      offset: 2,
    });

    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.notEqual(
      second[0].id,
      first[0].id,
      "a different row, not the same one again",
    );
    assert.equal(third.length, 0, "two matched, so there is no third page");
  } finally {
    cleanup();
  }
});

test("the trash searches only the trash", () => {
  const { repo, alice, cleanup } = tempWorld();
  try {
    const [live] = repo.listEvaluations({
      limit: 1,
      userId: alice,
      search: "%agent%",
    });
    repo.trashEvaluation(live.id);

    assert.equal(
      repo.listEvaluations({ limit: 50, userId: alice, search: "%agent%" })
        .length,
      0,
    );
    assert.equal(
      repo.listTrashed({ limit: 50, userId: alice, search: "%agent%" }).length,
      1,
    );
    assert.equal(repo.countTrashed({ userId: alice, search: "%agent%" }), 1);
  } finally {
    cleanup();
  }
});

test("an admin listing every owner can still search", () => {
  const { repo, cleanup } = tempWorld();
  try {
    assert.equal(
      repo.listEvaluations({ limit: 50, userId: null, search: "%agent%" })
        .length,
      2,
    );
    assert.equal(
      repo.countEvaluations({ search: "%agent%" }),
      2,
      "both alice and bob",
    );
  } finally {
    cleanup();
  }
});
