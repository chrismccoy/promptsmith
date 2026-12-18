import { guard } from "./guard.js";
import { newSessionToken } from "../lib/tokens.js";

const INSERT_SESSION =
  "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)";
const SELECT_SESSION =
  "SELECT * FROM sessions WHERE token = ? AND expires_at > ?";
const DELETE_SESSION = "DELETE FROM sessions WHERE token = ?";
const DELETE_FOR_USER = "DELETE FROM sessions WHERE user_id = ?";
const DELETE_EXPIRED = "DELETE FROM sessions WHERE expires_at <= ?";

export function createSessionsRepository(db, { now = () => new Date() } = {}) {
  const insert = db.prepare(INSERT_SESSION);
  const select = db.prepare(SELECT_SESSION);
  const remove = db.prepare(DELETE_SESSION);
  const removeForUser = db.prepare(DELETE_FOR_USER);
  const removeExpired = db.prepare(DELETE_EXPIRED);

  const stamp = (date) => date.toISOString();

  const createSession = guard("create session", (userId, expiresAt) => {
    const token = newSessionToken();
    insert.run(token, userId, stamp(expiresAt));
    return token;
  });

  const findSession = guard("read a session", (token) => {
    if (typeof token !== "string" || !token) return null;
    return select.get(token, stamp(now())) ?? null;
  });

  const deleteSession = guard(
    "revoke a session",
    (token) => remove.run(token).changes > 0,
  );

  const deleteUserSessions = guard(
    "revoke an account's sessions",
    (userId) => removeForUser.run(userId).changes,
  );

  const sweepExpired = guard(
    "sweep expired sessions",
    () => removeExpired.run(stamp(now())).changes,
  );

  return {
    createSession,
    findSession,
    deleteSession,
    deleteUserSessions,
    sweepExpired,
  };
}
