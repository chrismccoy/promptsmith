import { guard } from "./guard.js";

const INSERT_USER = `
  INSERT INTO users (email, password_hash, role) VALUES (@email, @password_hash, @role)
`;
const SELECT_BY_EMAIL = "SELECT * FROM users WHERE email = ?";
const SELECT_BY_ID = "SELECT * FROM users WHERE id = ?";
const SELECT_ALL = "SELECT * FROM users ORDER BY id DESC";
const SELECT_MATCHING = `
  SELECT * FROM users WHERE email LIKE @search ESCAPE '\\' ORDER BY id DESC
`;
const DELETE_USER = "DELETE FROM users WHERE id = ?";
const UPDATE_PASSWORD = "UPDATE users SET password_hash = ? WHERE id = ?";
const UPDATE_STRIPE_CUSTOMER =
  "UPDATE users SET stripe_customer_id = ? WHERE id = ?";
const COUNT_ADMINS = "SELECT count(*) AS count FROM users WHERE role = 'admin'";
const COUNT_ROLES = "SELECT role, count(*) AS count FROM users GROUP BY role";

function normaliseEmail(email) {
  return String(email ?? "")
    .trim()
    .toLowerCase();
}

export function createUsersRepository(db) {
  const insert = db.prepare(INSERT_USER);
  const selectByEmail = db.prepare(SELECT_BY_EMAIL);
  const selectById = db.prepare(SELECT_BY_ID);
  const selectAll = db.prepare(SELECT_ALL);
  const selectMatching = db.prepare(SELECT_MATCHING);
  const remove = db.prepare(DELETE_USER);
  const updatePasswordRow = db.prepare(UPDATE_PASSWORD);
  const updateStripeCustomer = db.prepare(UPDATE_STRIPE_CUSTOMER);
  const countAdminRows = db.prepare(COUNT_ADMINS);
  const countRoleRows = db.prepare(COUNT_ROLES);

  const insertUser = guard("create user", ({ email, passwordHash, role }) => {
    const result = insert.run({
      email: normaliseEmail(email),
      password_hash: passwordHash,
      role,
    });
    return Number(result.lastInsertRowid);
  });

  const findByEmail = guard(
    "read a user by email",
    (email) => selectByEmail.get(normaliseEmail(email)) ?? null,
  );

  const findById = guard("read a user", (id) => selectById.get(id) ?? null);

  const listUsers = guard("list users", ({ search = null } = {}) =>
    search ? selectMatching.all({ search }) : selectAll.all(),
  );

  const deleteUser = guard("delete a user", (id) => remove.run(id).changes > 0);

  const updatePassword = guard(
    "replace a password",
    (id, passwordHash) => updatePasswordRow.run(passwordHash, id).changes > 0,
  );

  const setStripeCustomer = guard(
    "attach a stripe customer",
    (id, customerId) => {
      return updateStripeCustomer.run(customerId, id).changes > 0;
    },
  );

  const countAdmins = guard("count admins", () => countAdminRows.get().count);

  const roleCounts = guard("count roles", () => {
    const rows = countRoleRows.all();
    return {
      total: rows.reduce((sum, row) => sum + row.count, 0),
      admins: rows.find((row) => row.role === "admin")?.count ?? 0,
    };
  });

  return {
    insertUser,
    findByEmail,
    findById,
    listUsers,
    deleteUser,
    updatePassword,
    setStripeCustomer,
    countAdmins,
    roleCounts,
  };
}
