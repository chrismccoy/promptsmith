import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations, SCHEMA_VERSION } from "./migrations.js";
import { DatabaseError } from "../lib/errors.js";

export function openDatabase(file, { logger } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  let version;
  try {
    version = runMigrations(db, logger);
  } catch (error) {
    db.close();
    throw error instanceof DatabaseError
      ? error
      : new DatabaseError(`could not migrate ${file}: ${error.message}`, {
          cause: error,
        });
  }
  if (version !== SCHEMA_VERSION) {
    db.close();
    throw new DatabaseError(
      `${file} is at schema version ${version}, and this build has no path from it. ` +
        `It predates the baseline; delete it and let it be recreated.`,
    );
  }
  return db;
}
