import { guard } from "./guard.js";

const MAX_DEPTH = 50;

const LINE_COLUMNS =
  "id, public_id, overall_score, grade, tier, created_at, deleted_at";

const SELECT_ANCESTORS = `
  WITH RECURSIVE line(id, depth) AS (
    SELECT id, 1 FROM evaluations WHERE id = @id AND user_id = @userId
    UNION ALL
    SELECT parent.id, line.depth + 1
      FROM line
      JOIN evaluations child ON child.id = line.id
      JOIN evaluations parent ON parent.id = child.parent_id
     WHERE parent.user_id = @userId
       AND line.depth < @maxDepth
  )
  SELECT ${LINE_COLUMNS}
    FROM evaluations
   WHERE id IN (SELECT id FROM line)
   ORDER BY id
`;

const SELECT_CHILDREN = `
  SELECT child.id, child.public_id, child.overall_score, child.grade, child.tier,
         child.created_at, child.deleted_at
    FROM evaluations child
    JOIN evaluations parent ON parent.id = child.parent_id
   WHERE child.parent_id = @id
     AND child.user_id = @userId
     AND parent.user_id = @userId
   ORDER BY child.id DESC
`;

export function createEvaluationsRevisions(db) {
  const selectAncestors = db.prepare(SELECT_ANCESTORS);
  const selectChildren = db.prepare(SELECT_CHILDREN);

  const ancestorsOf = guard(
    (id) => `read the revision line of evaluation ${id}`,
    (id, userId) => selectAncestors.all({ id, userId, maxDepth: MAX_DEPTH }),
  );

  const revisionLine = guard(
    (id) => `read the revision line of evaluation ${id}`,
    (id, userId) => {
      const rows = selectAncestors.all({ id, userId, maxDepth: MAX_DEPTH + 1 });
      const truncated = rows.length > MAX_DEPTH;
      return {
        line: truncated ? rows.slice(rows.length - MAX_DEPTH) : rows,
        truncated,
      };
    },
  );

  const childrenOf = guard(
    (id) => `read the revisions of evaluation ${id}`,
    (id, userId) => selectChildren.all({ id, userId }),
  );

  return { ancestorsOf, revisionLine, childrenOf };
}
