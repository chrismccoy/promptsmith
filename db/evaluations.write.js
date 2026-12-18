import { guard } from "./guard.js";
import {
  toEvaluationRow,
  toDimensionRow,
  DIMENSION_COLUMN_NAMES,
} from "./evaluation-rows.js";
import { newShareToken } from "../lib/tokens.js";

const INSERT_EVALUATION = `
  INSERT INTO evaluations
    (public_id, user_id, prompt, overall_score, grade, tier, summary, strengths, risks, top_improvement,
     structural_risks, model, prompt_tokens, completion_tokens, parent_id, prompt_id)
  VALUES
    (@public_id, @user_id, @prompt, @overall_score, @grade, @tier, @summary, @strengths, @risks,
     @top_improvement, @structural_risks, @model, @prompt_tokens, @completion_tokens, @parent_id,
     @prompt_id)
`;

const INSERT_DIMENSION = `
  INSERT INTO evaluation_dimensions
    (evaluation_id, ${DIMENSION_COLUMN_NAMES.join(", ")})
  VALUES
    (@evaluation_id, ${DIMENSION_COLUMN_NAMES.map((c) => `@${c}`).join(", ")})
`;

const SELECT_SHARE =
  "SELECT share_token, shared_at FROM evaluations WHERE id = ? AND deleted_at IS NULL";

const SET_SHARE = `
  UPDATE evaluations
  SET share_token = ?, shared_at = CURRENT_TIMESTAMP
  WHERE id = ? AND deleted_at IS NULL
`;

const CLEAR_SHARE =
  "UPDATE evaluations SET share_token = NULL, shared_at = NULL WHERE id = ?";

const TRASH_EVALUATION = `
  UPDATE evaluations
  SET deleted_at = CURRENT_TIMESTAMP, share_token = NULL, shared_at = NULL
  WHERE id = ? AND deleted_at IS NULL
`;

const RESTORE_EVALUATION =
  "UPDATE evaluations SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL";

const PURGE_EVALUATION =
  "DELETE FROM evaluations WHERE id = ? AND deleted_at IS NOT NULL";

const UNLINK_SUBMISSIONS =
  "UPDATE submissions SET evaluation_id = NULL WHERE evaluation_id = ?";

const SELECT_TRASHED_ID =
  "SELECT 1 FROM evaluations WHERE id = ? AND deleted_at IS NOT NULL";

export function createEvaluationsWriter(db) {
  const insertEvaluationRow = db.prepare(INSERT_EVALUATION);
  const insertDimensionRow = db.prepare(INSERT_DIMENSION);
  const selectShare = db.prepare(SELECT_SHARE);
  const setShare = db.prepare(SET_SHARE);
  const clearShare = db.prepare(CLEAR_SHARE);
  const trashRow = db.prepare(TRASH_EVALUATION);
  const restoreRow = db.prepare(RESTORE_EVALUATION);
  const purgeRow = db.prepare(PURGE_EVALUATION);
  const unlinkSubmissions = db.prepare(UNLINK_SUBMISSIONS);
  const selectTrashedId = db.prepare(SELECT_TRASHED_ID);
  const purgeTransaction = db.transaction((id) => {
    if (!selectTrashedId.get(id)) return false;
    unlinkSubmissions.run(id);
    return purgeRow.run(id).changes > 0;
  });

  const writeEvaluation = db.transaction(
    (prompt, record, userId, usage, parentId, promptId) => {
      const result = insertEvaluationRow.run(
        toEvaluationRow(prompt, record, userId, usage, parentId, promptId),
      );
      const evaluationId = Number(result.lastInsertRowid);
      for (const dimension of record.dimensions) {
        insertDimensionRow.run(toDimensionRow(evaluationId, dimension));
      }
      return evaluationId;
    },
  );

  const insertEvaluation = guard(
    "store evaluation",
    (prompt, record, userId, usage = null, parentId = null, promptId = null) =>
      writeEvaluation(prompt, record, userId, usage, parentId, promptId),
  );

  const shareEvaluation = guard(
    (id) => `share evaluation ${id}`,
    (id) => {
      const existing = selectShare.get(id);
      if (existing?.share_token) return existing.share_token;

      const token = newShareToken();
      if (setShare.run(token, id).changes === 0) return null;
      return token;
    },
  );

  const unshareEvaluation = guard(
    (id) => `revoke sharing on ${id}`,
    (id) => {
      clearShare.run(id);
    },
  );

  const trashEvaluation = guard(
    (id) => `trash evaluation ${id}`,
    (id) => trashRow.run(id).changes > 0,
  );

  const restoreEvaluation = guard(
    (id) => `restore evaluation ${id}`,
    (id) => restoreRow.run(id).changes > 0,
  );

  const purgeEvaluation = guard(
    (id) => `delete evaluation ${id}`,
    (id) => purgeTransaction(id),
  );

  return {
    insertEvaluation,
    shareEvaluation,
    unshareEvaluation,
    trashEvaluation,
    restoreEvaluation,
    purgeEvaluation,
  };
}
