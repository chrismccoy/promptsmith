import { GRANT_KINDS, normaliseCode } from "../domain/gift-codes.js";
import { toSqliteDatetime } from "../lib/sqlite-time.js";

export function createGiftService({
  db,
  giftCodes,
  credits,
  now = () => new Date(),
}) {
  const applyRedemption = db.transaction((code, userId) => {
    const found = giftCodes.findRedeemable(code, toSqliteDatetime(now()));
    if (!found) return { ok: false, reason: "unusable" };

    if (!GRANT_KINDS.includes(found.grant_kind))
      return { ok: false, reason: "unusable" };

    if (giftCodes.hasRedeemed(found.id, userId))
      return { ok: false, reason: "already" };

    if (
      found.max_redemptions !== null &&
      giftCodes.countRedemptions(found.id) >= found.max_redemptions
    ) {
      return { ok: false, reason: "unusable" };
    }

    const ledgerId = credits.grant(userId, found.grant_amount, "gift");
    giftCodes.recordRedemption(found.id, userId, ledgerId);

    return {
      ok: true,
      granted: found.grant_amount,
      balance: credits.balance(userId),
    };
  });

  function redeem(code, userId) {
    return applyRedemption.immediate(normaliseCode(code), userId);
  }

  return { redeem };
}
