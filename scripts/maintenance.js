import { pathToFileURL } from "node:url";
import { config } from "../config/index.js";
import { openDatabase } from "../db/database.js";
import { createSettingsRepository } from "../db/settings.repository.js";
import { createSettingsService } from "../domain/settings.js";

const COMMANDS = Object.freeze(["on", "off", "status"]);

export function runMaintenance(command, { db } = {}) {
  if (!COMMANDS.includes(command)) {
    throw new Error(`Say one of: ${COMMANDS.join(", ")}.`);
  }

  const database = db ?? openDatabase(config.db.file);
  let state;
  try {
    const settings = createSettingsService({
      repository: createSettingsRepository(database),
      config,
    });

    if (command !== "status")
      settings.set("maintenance_mode", command === "on");

    state = settings.get("maintenance_mode") === true;
  } finally {
    if (!db) database.close();
  }
  return {
    state,
    message: state
      ? "Maintenance mode is ON. Visitors see the maintenance page; administrators do not."
      : "Maintenance mode is OFF. The site is serving normally.",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(runMaintenance(process.argv[2] ?? "status").message);
  } catch (failure) {
    console.error(failure.message);
    process.exitCode = 1;
  }
}
