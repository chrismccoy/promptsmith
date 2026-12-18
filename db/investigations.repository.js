import { guard } from "./guard.js";
import { newPublicId } from "../lib/tokens.js";

const INSERT_INVESTIGATION = `
  INSERT INTO investigations (public_id, subject_user_id, opened_by, category, note, expires_at)
  VALUES (@public_id, @subject_user_id, @opened_by, @category, @note,
          datetime('now', @window))
`;

const SELECT_OPEN_FOR = `
  SELECT id, public_id, subject_user_id, category, opened_at, expires_at
    FROM investigations
   WHERE opened_by = ? AND expires_at > datetime('now')
`;

const SELECT_EXPIRED_FOR = `
  SELECT public_id, category, opened_at, expires_at
    FROM investigations
   WHERE subject_user_id = ? AND expires_at <= datetime('now')
   ORDER BY id DESC
`;

const SELECT_ALL = `
  SELECT investigations.*,
         subject.email AS subject_email,
         opener.email  AS opener_email
    FROM investigations
    JOIN users AS subject ON subject.id = investigations.subject_user_id
    LEFT JOIN users AS opener ON opener.id = investigations.opened_by
   ORDER BY investigations.id DESC
   LIMIT ? OFFSET ?
`;

const COUNT_ALL = "SELECT count(*) AS n FROM investigations";

export function createInvestigationsRepository(db) {
  const insertInvestigation = db.prepare(INSERT_INVESTIGATION);
  const selectOpenFor = db.prepare(SELECT_OPEN_FOR);
  const selectExpiredFor = db.prepare(SELECT_EXPIRED_FOR);
  const selectAll = db.prepare(SELECT_ALL);
  const countRows = db.prepare(COUNT_ALL);

  const open = guard(
    "open an investigation",
    ({ subjectId, openedBy, category, note, hours }) => {
      const publicId = newPublicId();
      const { lastInsertRowid } = insertInvestigation.run({
        public_id: publicId,
        subject_user_id: subjectId,
        opened_by: openedBy,
        category,
        note,
        window: `${hours} hours`,
      });
      return { id: Number(lastInsertRowid), publicId };
    },
  );

  const openFor = guard("read open investigations", (adminId) =>
    selectOpenFor.all(adminId),
  );

  const expiredFor = guard("read disclosed investigations", (subjectId) =>
    selectExpiredFor.all(subjectId),
  );

  const listAll = guard("list investigations", ({ limit, offset }) =>
    selectAll.all(limit, offset),
  );

  const countAll = guard("count investigations", () => countRows.get().n);

  return { open, openFor, expiredFor, listAll, countAll };
}
