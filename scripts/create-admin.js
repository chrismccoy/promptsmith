import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { config } from "../config/index.js";
import { openDatabase } from "../db/database.js";
import { createUsersRepository } from "../db/users.repository.js";
import { hashPassword } from "../lib/password.js";

const GENERATED_PASSWORD_BYTES = 18;

export async function createFirstAdmin({ db, email, password }) {
  const address = String(email ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new Error(`not a usable email address: "${email ?? ""}"`);
  }

  const users = createUsersRepository(db);
  if (users.findByEmail(address)) {
    throw new Error(`an account for ${address} already exists`);
  }

  const generated = !password;
  const chosen =
    password || randomBytes(GENERATED_PASSWORD_BYTES).toString("base64url");

  const id = users.insertUser({
    email: address,
    passwordHash: await hashPassword(chosen),
    role: "admin",
  });

  return { user: users.findById(id), password: chosen, generated };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [email, typedPassword] = process.argv.slice(2);
  const password = process.env.ADMIN_PASSWORD || typedPassword;
  if (typedPassword && !process.env.ADMIN_PASSWORD) {
    console.warn(
      "create-admin: a password given as an argument is visible in shell history; " +
        "set ADMIN_PASSWORD or omit it to have one generated.",
    );
  }
  const db = openDatabase(config.db.file);
  try {
    const result = await createFirstAdmin({ db, email, password });
    console.log(`Created admin ${result.user.email}`);
    if (result.generated) {
      console.log(`Password: ${result.password}`);
      console.log("Store it now - it is not recoverable.");
    }
  } catch (error) {
    console.error(`create-admin: ${error.message}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
