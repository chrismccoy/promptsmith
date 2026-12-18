import { guard } from "./guard.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";

const SELECT_ALL = "SELECT key, value FROM settings";
const UPSERT = `
  INSERT INTO settings (key, value, updated_by) VALUES (@key, @value, @updated_by)
  ON CONFLICT(key) DO UPDATE SET
    value = excluded.value,
    updated_by = excluded.updated_by,
    updated_at = CURRENT_TIMESTAMP
`;

export function createSettingsRepository(db, { logger = CONSOLE_LOGGER } = {}) {
  const selectAll = db.prepare(SELECT_ALL);
  const upsert = db.prepare(UPSERT);

  const readAll = guard("read every setting", () => {
    const stored = {};
    for (const row of selectAll.all()) {
      try {
        stored[row.key] = JSON.parse(row.value);
      } catch (error) {
        logger.error(
          `[db] setting "${row.key}" holds unparseable JSON:`,
          error.message,
        );
      }
    }
    return stored;
  });

  const write = guard(
    (key) => `write setting "${key}"`,
    (key, value, updatedBy) => {
      upsert.run({
        key,
        value: JSON.stringify(value),
        updated_by: updatedBy ?? null,
      });
    },
  );

  const writeAllRows = db.transaction((entries, updatedBy) => {
    for (const [key, value] of Object.entries(entries))
      write(key, value, updatedBy);
  });

  const writeAll = guard("save every setting", (entries, updatedBy) => {
    writeAllRows(entries, updatedBy);
  });

  return { readAll, write, writeAll };
}
