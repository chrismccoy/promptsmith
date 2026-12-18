import { guard } from "./guard.js";
import { newPublicId } from "../lib/tokens.js";

const INSERT_PROMPT = `
  INSERT INTO prompts (public_id, user_id, name, body) VALUES (@public_id, @user_id, @name, @body)
`;

const UPDATE_PROMPT = `
  UPDATE prompts SET name = @name, body = @body, updated_at = CURRENT_TIMESTAMP
   WHERE id = @id AND user_id = @user_id
`;

const SELECT_PROMPT = "SELECT * FROM prompts WHERE id = ?";
const SELECT_ID_BY_PUBLIC = "SELECT id FROM prompts WHERE public_id = ?";
const SELECT_OWNER = "SELECT user_id FROM prompts WHERE id = ?";
const DELETE_PROMPT = "DELETE FROM prompts WHERE id = ? AND user_id = ?";
const COUNT_FOR_USER = "SELECT count(*) AS n FROM prompts WHERE user_id = ?";

const SELECT_FOR_USER = `
  SELECT prompts.*, COALESCE(counted.n, 0) AS review_count
    FROM prompts
    LEFT JOIN (
      SELECT prompt_id, count(*) AS n
        FROM evaluations
       WHERE prompt_id IS NOT NULL AND deleted_at IS NULL
       GROUP BY prompt_id
    ) AS counted ON counted.prompt_id = prompts.id
   WHERE prompts.user_id = ?
   ORDER BY prompts.id DESC
`;

const SELECT_REVIEWS = `
  SELECT public_id, overall_score, grade, tier, created_at
    FROM evaluations
   WHERE prompt_id = ? AND deleted_at IS NULL
   ORDER BY id DESC
`;

export function createPromptsRepository(db) {
  const insertPrompt = db.prepare(INSERT_PROMPT);
  const updatePrompt = db.prepare(UPDATE_PROMPT);
  const selectPrompt = db.prepare(SELECT_PROMPT);
  const selectIdByPublic = db.prepare(SELECT_ID_BY_PUBLIC);
  const selectOwner = db.prepare(SELECT_OWNER);
  const removePrompt = db.prepare(DELETE_PROMPT);
  const countRows = db.prepare(COUNT_FOR_USER);
  const selectForUser = db.prepare(SELECT_FOR_USER);
  const selectReviews = db.prepare(SELECT_REVIEWS);

  const create = guard("save a prompt", (userId, values) => {
    const publicId = newPublicId();
    insertPrompt.run({ public_id: publicId, user_id: userId, ...values });
    return publicId;
  });

  const update = guard(
    (id) => `update prompt ${id}`,
    (id, userId, values) =>
      updatePrompt.run({ id, user_id: userId, ...values }).changes > 0,
  );

  const findById = guard(
    (id) => `read prompt ${id}`,
    (id) => selectPrompt.get(id) ?? null,
  );

  const findIdByPublicId = guard(
    "resolve a prompt",
    (publicId) => selectIdByPublic.get(String(publicId ?? ""))?.id ?? null,
  );

  const ownerOf = guard(
    (id) => `read the owner of prompt ${id}`,
    (id) => selectOwner.get(id)?.user_id ?? null,
  );

  const listForUser = guard("list saved prompts", (userId) =>
    selectForUser.all(userId),
  );

  const countForUser = guard(
    "count saved prompts",
    (userId) => countRows.get(userId).n,
  );

  const deletePrompt = guard(
    (id) => `delete prompt ${id}`,
    (id, userId) => removePrompt.run(id, userId).changes > 0,
  );

  const reviewsOf = guard(
    (id) => `read the reviews of prompt ${id}`,
    (id) => selectReviews.all(id),
  );

  return {
    create,
    update,
    findById,
    findIdByPublicId,
    ownerOf,
    listForUser,
    countForUser,
    deletePrompt,
    reviewsOf,
  };
}
