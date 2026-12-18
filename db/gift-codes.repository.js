import { guard } from "./guard.js";

const INSERT_CODE = `
  INSERT INTO gift_codes
    (code, grant_kind, grant_amount, max_redemptions, expires_at, disabled_at, created_by)
  VALUES
    (@code, @grant_kind, @grant_amount, @max_redemptions, @expires_at, @disabled_at, @created_by)
`;

const UPDATE_CODE = `
  UPDATE gift_codes
     SET grant_kind = @grant_kind,
         grant_amount = @grant_amount,
         max_redemptions = @max_redemptions,
         expires_at = @expires_at,
         disabled_at = @disabled_at
   WHERE code = @code
`;

const SELECT_CODE = "SELECT * FROM gift_codes WHERE code = ?";

const SELECT_REDEEMABLE = `
  SELECT * FROM gift_codes
   WHERE code = @code
     AND disabled_at IS NULL
     AND (expires_at IS NULL OR datetime(expires_at) > datetime(@now))
`;

const SELECT_CODES = `
  SELECT gift_codes.*,
         COALESCE(counted.n, 0) AS redemption_count
    FROM gift_codes
    LEFT JOIN (
      SELECT gift_code_id, count(*) AS n FROM gift_redemptions GROUP BY gift_code_id
    ) AS counted ON counted.gift_code_id = gift_codes.id
   ORDER BY gift_codes.id DESC
`;

const SELECT_REDEMPTIONS = `
  SELECT users.email, gift_redemptions.redeemed_at
    FROM gift_redemptions
    JOIN gift_codes ON gift_codes.id = gift_redemptions.gift_code_id
    JOIN users ON users.id = gift_redemptions.user_id
   WHERE gift_codes.code = ?
   ORDER BY gift_redemptions.id DESC
`;

const COUNT_REDEMPTIONS =
  "SELECT count(*) AS n FROM gift_redemptions WHERE gift_code_id = ?";

const SELECT_REDEEMED_BY =
  "SELECT 1 AS found FROM gift_redemptions WHERE gift_code_id = ? AND user_id = ?";

const INSERT_REDEMPTION = `
  INSERT INTO gift_redemptions (gift_code_id, user_id, ledger_id) VALUES (?, ?, ?)
`;

const DELETE_UNUSED_CODE = `
  DELETE FROM gift_codes
   WHERE code = ?
     AND NOT EXISTS (SELECT 1 FROM gift_redemptions WHERE gift_code_id = gift_codes.id)
`;

export function createGiftCodesRepository(db) {
  const insertCode = db.prepare(INSERT_CODE);
  const updateCode = db.prepare(UPDATE_CODE);
  const selectCode = db.prepare(SELECT_CODE);
  const selectRedeemable = db.prepare(SELECT_REDEEMABLE);
  const selectCodes = db.prepare(SELECT_CODES);
  const selectRedemptions = db.prepare(SELECT_REDEMPTIONS);
  const countRedemptionRows = db.prepare(COUNT_REDEMPTIONS);
  const selectRedeemedBy = db.prepare(SELECT_REDEEMED_BY);
  const insertRedemption = db.prepare(INSERT_REDEMPTION);
  const deleteUnused = db.prepare(DELETE_UNUSED_CODE);

  const create = guard(
    (v) => `create gift code ${v.code}`,
    (v, createdBy) =>
      Number(insertCode.run({ ...v, created_by: createdBy }).lastInsertRowid),
  );

  const update = guard(
    (code) => `update gift code ${code}`,
    (code, values) => updateCode.run({ ...values, code }).changes > 0,
  );

  const findByCode = guard(
    (code) => `read gift code ${code}`,
    (code) => selectCode.get(code) ?? null,
  );

  const findRedeemable = guard(
    (code) => `read gift code ${code}`,
    (code, now) => selectRedeemable.get({ code, now }) ?? null,
  );

  const listCodes = guard("list gift codes", () => selectCodes.all());

  const redemptionsOf = guard(
    (code) => `read redemptions of ${code}`,
    (code) => selectRedemptions.all(code),
  );

  const countRedemptions = guard(
    "count redemptions",
    (giftCodeId) => countRedemptionRows.get(giftCodeId).n,
  );

  const hasRedeemed = guard("read a redemption", (giftCodeId, userId) =>
    Boolean(selectRedeemedBy.get(giftCodeId, userId)),
  );

  const recordRedemption = guard(
    "record a redemption",
    (giftCodeId, userId, ledgerId) =>
      Number(
        insertRedemption.run(giftCodeId, userId, ledgerId).lastInsertRowid,
      ),
  );

  const deleteCode = guard(
    (code) => `delete gift code ${code}`,
    (code) => deleteUnused.run(code).changes > 0,
  );

  return {
    create,
    update,
    findByCode,
    findRedeemable,
    listCodes,
    redemptionsOf,
    countRedemptions,
    hasRedeemed,
    recordRedemption,
    deleteCode,
  };
}
