import { guard } from "./guard.js";
import { newPublicId } from "../lib/tokens.js";

const INSERT_SUBMISSION = `
  INSERT INTO submissions (public_id, user_id, prompt, prompt_id, parent_id, state, ledger_id)
  VALUES (@public_id, @user_id, @prompt, @prompt_id, @parent_id, 'pending', @ledger_id)
`;

const SELECT_BY_PUBLIC = `
  SELECT submissions.*, evaluations.public_id AS evaluation_public_id
    FROM submissions
    LEFT JOIN evaluations ON evaluations.id = submissions.evaluation_id
   WHERE submissions.public_id = ?
`;
const SELECT_OWNER = "SELECT user_id FROM submissions WHERE id = ?";
const COUNT_FOR_USER =
  "SELECT count(*) AS n FROM submissions WHERE user_id = ?";

const SELECT_FOR_USER = `
  SELECT submissions.*, evaluations.public_id AS evaluation_public_id
    FROM submissions
    LEFT JOIN evaluations ON evaluations.id = submissions.evaluation_id
   WHERE submissions.user_id = ?
   ORDER BY submissions.id DESC
   LIMIT ? OFFSET ?
`;

const CLAIM_NEXT = `
  UPDATE submissions
     SET state = 'running', started_at = datetime('now')
   WHERE id IN (SELECT id FROM submissions WHERE state = 'pending' ORDER BY id LIMIT ?)
  RETURNING *
`;

const CLAIM_INTERRUPTED = `
  UPDATE submissions
     SET state = 'failed', failure = 'interrupted', finished_at = datetime('now')
   WHERE state = 'running'
  RETURNING *
`;

const MARK_DONE = `
  UPDATE submissions
     SET state = 'done', evaluation_id = @evaluation_id, finished_at = datetime('now')
   WHERE id = @id AND state IN ('pending', 'running')
`;

const MARK_FAILED = `
  UPDATE submissions
     SET state = 'failed', failure = @failure, finished_at = datetime('now')
   WHERE id = @id AND state IN ('pending', 'running')
`;

export function createSubmissionsRepository(db) {
  const insertSubmission = db.prepare(INSERT_SUBMISSION);
  const selectByPublic = db.prepare(SELECT_BY_PUBLIC);
  const selectOwner = db.prepare(SELECT_OWNER);
  const selectForUser = db.prepare(SELECT_FOR_USER);
  const countRows = db.prepare(COUNT_FOR_USER);
  const claimStatement = db.prepare(CLAIM_NEXT);
  const interruptedStatement = db.prepare(CLAIM_INTERRUPTED);
  const markDoneStatement = db.prepare(MARK_DONE);
  const markFailedStatement = db.prepare(MARK_FAILED);

  const create = guard(
    "record a submission",
    ({ userId, prompt, promptId = null, parentId = null, ledgerId = null }) => {
      const publicId = newPublicId();
      const { lastInsertRowid } = insertSubmission.run({
        public_id: publicId,
        user_id: userId,
        prompt,
        prompt_id: promptId,
        parent_id: parentId,
        ledger_id: ledgerId,
      });
      return { id: Number(lastInsertRowid), publicId };
    },
  );

  const findByPublicId = guard(
    "read a submission",
    (publicId) => selectByPublic.get(String(publicId ?? "")) ?? null,
  );

  const ownerOf = guard(
    "read a submission owner",
    (id) => selectOwner.get(id)?.user_id ?? null,
  );

  const listForUser = guard("list submissions", (userId, { limit, offset }) =>
    selectForUser.all(userId, limit, offset),
  );

  const countForUser = guard(
    "count submissions",
    (userId) => countRows.get(userId).n,
  );

  const claimNext = guard("claim submissions", (limit) =>
    limit > 0 ? claimStatement.all(limit) : [],
  );

  const interrupted = guard("recover interrupted submissions", () =>
    interruptedStatement.all(),
  );

  const markDone = guard(
    "finish a submission",
    (id, evaluationId) =>
      markDoneStatement.run({ id, evaluation_id: evaluationId }).changes > 0,
  );

  const markFailed = guard(
    "fail a submission",
    (id, failure) => markFailedStatement.run({ id, failure }).changes > 0,
  );

  return {
    create,
    findByPublicId,
    ownerOf,
    listForUser,
    countForUser,
    claimNext,
    interrupted,
    markDone,
    markFailed,
  };
}
