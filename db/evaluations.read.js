import { guard } from "./guard.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";
import { fromEvaluationRow, overallFrom } from "./evaluation-rows.js";
import { FILTERABLE_GRADES, FILTERABLE_TIERS } from "../domain/search.js";
import { LIST_PREVIEW_CHARS } from "../domain/previews.js";

const SELECT_EVALUATION =
  "SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL";

const SELECT_OWNER =
  "SELECT user_id FROM evaluations WHERE id = ? AND deleted_at IS NULL";

const SELECT_OWNER_ANY = "SELECT user_id FROM evaluations WHERE id = ?";

const SELECT_PARENT = `
  SELECT child.parent_id
    FROM evaluations child
    JOIN evaluations parent ON parent.id = child.parent_id
   WHERE child.id = ? AND parent.user_id = child.user_id
`;

const DEFAULT_PAGE_SIZE = 20;

const SELECT_ID_BY_PUBLIC = "SELECT id FROM evaluations WHERE public_id = ?";

const SELECT_PUBLIC_BY_ID = "SELECT public_id FROM evaluations WHERE id = ?";

const SELECT_BY_SHARE_TOKEN =
  "SELECT * FROM evaluations WHERE share_token = ? AND deleted_at IS NULL";

const SELECT_TRASHED =
  "SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NOT NULL";

const SELECT_SHARE_STATE =
  "SELECT share_token, shared_at FROM evaluations WHERE id = ? AND deleted_at IS NULL";

const SELECT_DIMENSIONS = `
  SELECT * FROM evaluation_dimensions WHERE evaluation_id = ? ORDER BY id
`;

const LIST_COLUMNS =
  "id, public_id, overall_score, grade, tier, summary, prompt, created_at";

function criteriaClause({
  userId = null,
  trashed = false,
  search = null,
  grade = null,
  tier = null,
}) {
  const conditions = [
    trashed ? "deleted_at IS NOT NULL" : "deleted_at IS NULL",
  ];
  const params = {};

  if (userId !== null) {
    conditions.push("user_id = @userId");
    params.userId = userId;
  }
  if (search) {
    conditions.push("prompt LIKE @search ESCAPE '\\'");
    params.search = search;
  }
  if (grade && FILTERABLE_GRADES.includes(grade)) {
    conditions.push("grade = @grade");
    params.grade = grade;
  }
  if (tier && FILTERABLE_TIERS.includes(tier)) {
    conditions.push("tier = @tier");
    params.tier = tier;
  }

  return { clause: `WHERE ${conditions.join(" AND ")}`, params };
}

function toSummary(row) {
  return {
    id: row.id,
    public_id: row.public_id,
    created_at: row.created_at,
    overall: overallFrom(row),
    prompt_preview: (row.prompt ?? "").slice(0, LIST_PREVIEW_CHARS),
    prompt_chars: (row.prompt ?? "").length,
  };
}

export function createEvaluationsReader(db, { logger = CONSOLE_LOGGER } = {}) {
  const selectEvaluation = db.prepare(SELECT_EVALUATION);
  const selectDimensions = db.prepare(SELECT_DIMENSIONS);
  const selectOwner = db.prepare(SELECT_OWNER);
  const selectOwnerAny = db.prepare(SELECT_OWNER_ANY);
  const selectParent = db.prepare(SELECT_PARENT);
  const selectIdByPublic = db.prepare(SELECT_ID_BY_PUBLIC);
  const selectPublicById = db.prepare(SELECT_PUBLIC_BY_ID);
  const selectTrashed = db.prepare(SELECT_TRASHED);
  const statements = new Map();

  function cached(sql) {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  }

  const selectByShareToken = db.prepare(SELECT_BY_SHARE_TOKEN);
  const selectShareState = db.prepare(SELECT_SHARE_STATE);

  function readOne(statement, key) {
    const row = statement.get(key);
    return row
      ? fromEvaluationRow(row, selectDimensions.all(row.id), logger)
      : null;
  }

  const findEvaluation = guard(
    (id) => `read evaluation ${id}`,
    (id) => readOne(selectEvaluation, id),
  );

  const findOwnerId = guard(
    (id) => `read owner of evaluation ${id}`,
    (id, { includeTrashed = false } = {}) =>
      (includeTrashed ? selectOwnerAny : selectOwner).get(id)?.user_id ?? null,
  );

  const findIdByPublicId = guard(
    "resolve a permalink",
    (publicId) => selectIdByPublic.get(String(publicId ?? ""))?.id ?? null,
  );

  const publicIdOf = guard(
    (id) => `read the permalink of evaluation ${id}`,
    (id) => selectPublicById.get(id)?.public_id ?? null,
  );

  const parentIdOf = guard(
    (id) => `read the parent of evaluation ${id}`,
    (id) => selectParent.get(id)?.parent_id ?? null,
  );

  const findByShareToken = guard("read shared evaluation", (token) =>
    readOne(selectByShareToken, token),
  );

  const findShareState = guard("read share state", (id) => {
    const row = selectShareState.get(id);
    return row?.share_token
      ? { token: row.share_token, sharedAt: row.shared_at }
      : null;
  });

  const findTrashed = guard(
    (id) => `read trashed evaluation ${id}`,
    (id) => readOne(selectTrashed, id),
  );

  function listPage({
    trashed,
    limit = DEFAULT_PAGE_SIZE,
    userId = null,
    offset = 0,
    ...criteria
  }) {
    const { clause, params } = criteriaClause({ ...criteria, userId, trashed });
    const order = trashed
      ? "deleted_at DESC, id DESC"
      : "created_at DESC, id DESC";
    return cached(
      `SELECT ${LIST_COLUMNS} FROM evaluations ${clause}
       ORDER BY ${order} LIMIT @limit OFFSET @offset`,
    )
      .all({ ...params, limit, offset })
      .map(toSummary);
  }

  function countPage({ trashed, userId = null, ...criteria }) {
    const { clause, params } = criteriaClause({ ...criteria, userId, trashed });
    return cached(`SELECT count(*) AS count FROM evaluations ${clause}`).get(
      params,
    ).count;
  }

  const listTrashed = guard("list the trash", (scope) =>
    listPage({ ...scope, trashed: true }),
  );

  const countTrashed = guard("count the trash", (scope) =>
    countPage({ ...scope, trashed: true }),
  );

  const listEvaluations = guard("list evaluations", (scope) =>
    listPage({ ...scope, trashed: false }),
  );

  const countEvaluations = guard("count evaluations", (scope = {}) =>
    countPage({ ...scope, trashed: false }),
  );

  return {
    findEvaluation,
    findOwnerId,
    findIdByPublicId,
    publicIdOf,
    parentIdOf,
    findByShareToken,
    findShareState,
    findTrashed,
    listTrashed,
    countTrashed,
    listEvaluations,
    countEvaluations,
  };
}
