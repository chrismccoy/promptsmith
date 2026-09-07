import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../db/database.js';
import { createUsersRepository } from '../../db/users.repository.js';
import { createEvaluationsRepository } from '../../db/evaluations.repository.js';
import { makeStoredRecord } from '../helpers/fixtures.js';

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptsmith-read-'));
  const db = openDatabase(path.join(dir, 'test.sqlite'));
  const userId = createUsersRepository(db).insertUser({
    email: 'a@example.com',
    passwordHash: 'x:y',
    role: 'user',
  });
  return {
    userId,
    repo: createEvaluationsRepository(db),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('the owner of an evaluation can be found without loading it', () => {
  const { repo, userId, cleanup } = tempRepo();
  try {
    const id = repo.insertEvaluation('a prompt', makeStoredRecord(), userId);
    assert.equal(repo.findOwnerId(id), userId);
  } finally {
    cleanup();
  }
});

test('an unknown evaluation has no owner', () => {
  const { repo, cleanup } = tempRepo();
  try {
    assert.equal(repo.findOwnerId(9999), null);
  } finally {
    cleanup();
  }
});

test('the owner is not part of the readable record', () => {
  const { repo, userId, cleanup } = tempRepo();
  try {
    const id = repo.insertEvaluation('a prompt', makeStoredRecord(), userId);
    assert.ok(
      !('user_id' in repo.findEvaluation(id)),
      'ownership is checked separately so it cannot leak into a shared page',
    );
  } finally {
    cleanup();
  }
});
