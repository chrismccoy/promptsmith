import { guard } from "./guard.js";

const SELECT_USER_TOTALS = `
  SELECT
    user_id,
    COUNT(CASE WHEN deleted_at IS NULL THEN 1 END)                       AS stored,
    COUNT(CASE WHEN deleted_at IS NOT NULL THEN 1 END)                   AS trashed,
    MAX(CASE WHEN deleted_at IS NULL THEN created_at END)                AS last_at,
    ROUND(AVG(CASE WHEN deleted_at IS NULL THEN overall_score END), 1)   AS average_score,
    COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS tokens
  FROM evaluations
  GROUP BY user_id
`;

const SELECT_TOTALS_FOR = `
  SELECT
    COUNT(*)                                                             AS rows,
    COUNT(CASE WHEN deleted_at IS NULL THEN 1 END)                       AS stored,
    COUNT(CASE WHEN deleted_at IS NOT NULL THEN 1 END)                   AS trashed,
    MAX(CASE WHEN deleted_at IS NULL THEN created_at END)                AS last_at,
    ROUND(AVG(CASE WHEN deleted_at IS NULL THEN overall_score END), 1)   AS average_score,
    COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS tokens
  FROM evaluations
  WHERE user_id = ?
`;

const SELECT_SITE_EVALUATIONS = `
  SELECT
    COUNT(CASE WHEN deleted_at IS NULL THEN 1 END)                       AS stored,
    COUNT(CASE WHEN deleted_at IS NOT NULL THEN 1 END)                   AS trashed,
    COUNT(CASE WHEN deleted_at IS NULL
                AND created_at >= datetime('now', '-7 days') THEN 1 END) AS recent,
    COUNT(share_token)                                                   AS shared,
    ROUND(AVG(CASE WHEN deleted_at IS NULL THEN overall_score END), 1)   AS average_score,
    COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS tokens
  FROM evaluations
`;

export function createEvaluationsMetrics(db) {
  const selectUserTotals = db.prepare(SELECT_USER_TOTALS);
  const selectTotalsFor = db.prepare(SELECT_TOTALS_FOR);

  function totalsFrom(row) {
    return {
      stored: row.stored,
      trashed: row.trashed,
      lastAt: row.last_at,
      averageScore: row.average_score,
      tokens: row.tokens,
    };
  }
  const selectSiteEvaluations = db.prepare(SELECT_SITE_EVALUATIONS);

  const userTotals = guard(
    "read account totals",
    () =>
      new Map(
        selectUserTotals.all().map((row) => [row.user_id, totalsFrom(row)]),
      ),
  );

  const userTotalsFor = guard("read account totals", (userId) => {
    const row = selectTotalsFor.get(userId);
    return row.rows > 0 ? totalsFrom(row) : undefined;
  });

  const evaluationSiteTotals = guard("read site totals", () => {
    const row = selectSiteEvaluations.get();
    return {
      stored: row.stored,
      trashed: row.trashed,
      recent: row.recent,
      shared: row.shared,
      averageScore: row.average_score,
      tokens: row.tokens,
    };
  });

  return { userTotals, userTotalsFor, evaluationSiteTotals };
}
