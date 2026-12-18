import { InvalidCredentialsError } from "../lib/errors.js";
import { randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "../lib/password.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function createAuthService({
  users,
  sessions,
  sessionDays,
  now = () => new Date(),
}) {
  function issueSession(userId) {
    return sessions.createSession(
      userId,
      new Date(now().getTime() + sessionDays * MS_PER_DAY),
    );
  }

  async function register({ email, password, role }) {
    const passwordHash = await hashPassword(password);
    return users.findById(users.insertUser({ email, passwordHash, role }));
  }

  async function signIn(email, password) {
    const user = users.findByEmail(email);
    if (!user) {
      await hashPassword(password);
      throw new InvalidCredentialsError("no account for that email");
    }

    if (!(await verifyPassword(password, user.password_hash))) {
      throw new InvalidCredentialsError("wrong password");
    }

    return { token: issueSession(user.id), user };
  }

  function signOut(token) {
    return sessions.deleteSession(token);
  }

  function loadSession(token) {
    const session = sessions.findSession(token);
    if (!session) return null;

    const user = users.findById(session.user_id);
    if (!user) return null;

    return { user, session };
  }

  async function changePassword(userId, current, next) {
    const user = users.findById(userId);
    if (!user || !(await verifyPassword(current, user.password_hash))) {
      throw new InvalidCredentialsError(
        `wrong current password for user ${userId}`,
      );
    }

    users.updatePassword(userId, await hashPassword(next));
    sessions.deleteUserSessions(userId);

    return { token: issueSession(userId) };
  }

  async function invite({ email, role }) {
    const unusable = await hashPassword(randomBytes(32).toString("base64url"));
    return users.findById(
      users.insertUser({ email, passwordHash: unusable, role }),
    );
  }

  async function setPassword(userId, password) {
    return applyPasswordHash(userId, await hashPassword(password));
  }

  function applyPasswordHash(userId, passwordHash) {
    if (!users.findById(userId)) return null;
    users.updatePassword(userId, passwordHash);
    sessions.deleteUserSessions(userId);

    return { token: issueSession(userId) };
  }

  return {
    signIn,
    signOut,
    register,
    loadSession,
    changePassword,
    invite,
    setPassword,
    applyPasswordHash,
  };
}
