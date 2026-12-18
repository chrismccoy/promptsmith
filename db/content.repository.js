import { guard } from "./guard.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";
import { contentDefaults, validateContent } from "../domain/content/index.js";

const SELECT_BLOCK = "SELECT value FROM content_blocks WHERE key = ?";

const INSERT_IF_ABSENT = `
  INSERT INTO content_blocks (key, value) VALUES (@key, @value)
  ON CONFLICT(key) DO NOTHING
`;

const UPSERT_BLOCK = `
  INSERT INTO content_blocks (key, value, updated_by) VALUES (@key, @value, @updated_by)
  ON CONFLICT(key) DO UPDATE SET
    value = excluded.value,
    updated_by = excluded.updated_by,
    updated_at = datetime('now')
`;

const INSERT_REVISION = `
  INSERT INTO content_revisions (key, value, note, created_by)
  VALUES (@key, @value, @note, @created_by)
`;

const SELECT_REVISIONS = `
  SELECT content_revisions.id, content_revisions.key, content_revisions.value,
         content_revisions.note, content_revisions.created_at,
         content_revisions.created_by, users.email AS created_by_email
    FROM content_revisions
    LEFT JOIN users ON users.id = content_revisions.created_by
   WHERE content_revisions.key = ?
   ORDER BY content_revisions.id DESC
`;

const SELECT_REVISION =
  "SELECT id, key, value FROM content_revisions WHERE id = ?";

export function createContentRepository(db, { logger = CONSOLE_LOGGER } = {}) {
  const selectBlock = db.prepare(SELECT_BLOCK);
  const insertIfAbsent = db.prepare(INSERT_IF_ABSENT);
  const upsertBlock = db.prepare(UPSERT_BLOCK);
  const insertRevision = db.prepare(INSERT_REVISION);
  const selectRevisions = db.prepare(SELECT_REVISIONS);
  const selectRevision = db.prepare(SELECT_REVISION);

  const cache = new Map();

  function read(key) {
    if (cache.has(key)) return cache.get(key);

    const fallback = contentDefaults()[key];
    const document = stored(key) ?? fallback;
    if (document !== undefined) cache.set(key, document);
    return document;
  }

  const stored = guard("read page content", (key) => {
    const row = selectBlock.get(key);
    if (!row) return null;

    let parsed;
    try {
      parsed = JSON.parse(row.value);
    } catch (error) {
      logger.error(
        `[db] content "${key}" holds unparseable JSON:`,
        error.message,
      );
      return null;
    }

    const checked = validateContent(key, parsed);
    if (!checked.ok) {
      logger.error(
        `[db] content "${key}" no longer satisfies its schema:`,
        checked.error,
      );
      return null;
    }
    return checked.value;
  });

  const saveRows = db.transaction((key, value, note, by) => {
    const previous = selectBlock.get(key);
    if (previous) {
      insertRevision.run({
        key,
        value: previous.value,
        note: note ?? null,
        created_by: by ?? null,
      });
    }
    upsertBlock.run({
      key,
      value: JSON.stringify(value),
      updated_by: by ?? null,
    });
  });

  const write = guard(
    (key) => `save content "${key}"`,
    (key, value, { note, by } = {}) => {
      saveRows(key, value, note, by);
      cache.delete(key);
    },
  );

  const revisions = guard(
    (key) => `read the history of "${key}"`,
    (key) =>
      selectRevisions.all(key).flatMap((row) => {
        try {
          return [{ ...row, value: JSON.parse(row.value) }];
        } catch (error) {
          logger.error(
            `[db] content revision ${row.id} holds unparseable JSON:`,
            error.message,
          );
          return [];
        }
      }),
  );

  const restore = guard(
    () => "restore a revision",
    (id, { by } = {}) => {
      const revision = selectRevision.get(id);
      if (!revision) return false;

      let parsed;
      try {
        parsed = JSON.parse(revision.value);
      } catch {
        logger.error(
          `[db] content revision ${id} holds unparseable JSON; not restored.`,
        );
        return false;
      }
      const checked = validateContent(revision.key, parsed);
      if (!checked.ok) {
        logger.error(
          `[db] content revision ${id} fails the current schema; not restored:`,
          checked.error,
        );
        return false;
      }

      saveRows(revision.key, checked.value, "restored an earlier version", by);
      cache.delete(revision.key);
      return true;
    },
  );

  const seed = guard(
    () => "seed page content",
    (defaults) => {
      for (const [key, value] of Object.entries(defaults)) {
        insertIfAbsent.run({ key, value: JSON.stringify(value) });
      }
    },
  );

  return { read, write, revisions, restore, seed };
}
