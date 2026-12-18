import { guard } from "./guard.js";
import { newPasswordToken } from "../lib/tokens.js";
import { toSqliteDatetime } from "../lib/sqlite-time.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const DEFAULT_TOKEN_DAYS = 7;

const INSERT_TOKEN = `
  INSERT INTO password_tokens (token, user_id, kind, expires_at)
  VALUES (?, ?, ?, ?)
`;

const SELECT_USABLE = `
  SELECT token, user_id, kind FROM password_tokens
  WHERE token = ? AND used_at IS NULL AND expires_at > ?
`;

const MARK_USED =
  "UPDATE password_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL";

const SELECT_OUTSTANDING = `
  SELECT token, kind FROM password_tokens
  WHERE user_id = ? AND used_at IS NULL AND expires_at > ?
  -- rowid, not id: the table is keyed by the token itself. rowid is insertion
  -- order, which is what "the most recent one" means here.
  ORDER BY rowid DESC LIMIT 1
`;

const REVOKE_FOR_USER = `
  UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL
`;

export function createPasswordTokensRepository(
  db,
  { now = () => new Date(), tokenDays = () => DEFAULT_TOKEN_DAYS } = {},
) {
  const insertToken = db.prepare(INSERT_TOKEN);
  const selectUsable = db.prepare(SELECT_USABLE);
  const markUsed = db.prepare(MARK_USED);
  const selectOutstanding = db.prepare(SELECT_OUTSTANDING);
  const revokeRows = db.prepare(REVOKE_FOR_USER);

  function stamp() {
    return toSqliteDatetime(now());
  }

  const outstandingLink = guard("read an outstanding link", (userId) =>
    selectOutstanding.get(userId, stamp()),
  );

  const mint = guard("mint a password token", (userId, kind) => {
    const token = newPasswordToken();
    const expiresAt = new Date(now().getTime() + tokenDays() * MS_PER_DAY);
    insertToken.run(token, userId, kind, toSqliteDatetime(expiresAt));
    return token;
  });

  const useOnce = db.transaction((token) => {
    const row = selectUsable.get(token, stamp());
    if (!row) return null;

    markUsed.run(stamp(), token);
    return { userId: row.user_id, kind: row.kind };
  });

  const consume = guard("consume a password token", (token) =>
    useOnce.immediate(token),
  );

  const spendAndApply = db.transaction((token, apply) => {
    const spent = useOnce(token);
    if (!spent) return null;
    return apply(spent);
  });

  const consumeWith = guard("consume a password token", (token, apply) =>
    spendAndApply.immediate(token, apply),
  );

  const kindOf = guard("read a password token", (token) => {
    const row = selectUsable.get(token, stamp());
    return row ? { userId: row.user_id, kind: row.kind } : null;
  });

  const outstandingFor = guard(
    "read password tokens",
    (userId) => outstandingLink(userId)?.kind ?? null,
  );

  const linkFor = guard(
    "read password tokens",
    (userId) => outstandingLink(userId)?.token ?? null,
  );

  const revokeFor = guard(
    "revoke password tokens",
    (userId) => revokeRows.run(stamp(), userId).changes,
  );

  return {
    mint,
    consume,
    consumeWith,
    kindOf,
    revokeFor,
    outstandingFor,
    linkFor,
    outstandingLink,
  };
}
