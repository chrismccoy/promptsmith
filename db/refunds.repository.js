import { guard } from "./guard.js";
import { DatabaseError } from "../lib/errors.js";

const DECISIONS = new Set(["approved", "declined"]);

const INSERT_REQUEST = `
  INSERT INTO refund_requests (user_id, payment_id, reason)
  VALUES (@user_id, @payment_id, @reason)
`;

const SELECT_REQUEST = "SELECT * FROM refund_requests WHERE id = ?";

const SELECT_PENDING = `
  SELECT
    r.*,
    u.email,
    p.kind,
    p.cents,
    p.credits,
    p.refunded_cents,
    p.stripe_invoice_id,
    p.stripe_payment_intent_id,
    p.created_at AS paid_at
  FROM refund_requests r
  JOIN users u    ON u.id = r.user_id
  JOIN payments p ON p.id = r.payment_id
  WHERE r.status = 'pending'
  ORDER BY r.id ASC
`;

const SELECT_FOR_USER =
  "SELECT * FROM refund_requests WHERE user_id = ? ORDER BY id DESC";

const COUNT_PENDING =
  "SELECT count(*) AS count FROM refund_requests WHERE status = 'pending'";

const DECIDE_REQUEST = `
  UPDATE refund_requests
     SET status           = @status,
         decision_note    = @note,
         decided_by       = @decided_by,
         decided_at       = CURRENT_TIMESTAMP,
         stripe_refund_id = @stripe_refund_id
   WHERE id = @id AND status = 'pending'
`;

export function createRefundsRepository(db) {
  const insert = db.prepare(INSERT_REQUEST);
  const selectOne = db.prepare(SELECT_REQUEST);
  const selectPending = db.prepare(SELECT_PENDING);
  const selectForUser = db.prepare(SELECT_FOR_USER);
  const countPendingRows = db.prepare(COUNT_PENDING);
  const decideRow = db.prepare(DECIDE_REQUEST);

  const create = guard(
    "raise a refund request",
    ({ userId, paymentId, reason }) => {
      const result = insert.run({
        user_id: userId,
        payment_id: paymentId,
        reason,
      });
      return Number(result.lastInsertRowid);
    },
  );

  const byId = guard("read a refund request", (id) => selectOne.get(id));

  const pending = guard("list pending refunds", () => selectPending.all());

  const forUser = guard("list an account's refund requests", (userId) =>
    selectForUser.all(userId),
  );

  const countPending = guard(
    "count pending refunds",
    () => countPendingRows.get().count,
  );

  const decide = guard(
    "decide a refund request",
    (id, { status, note = null, decidedBy = null, stripeRefundId = null }) => {
      if (!DECISIONS.has(status))
        throw new DatabaseError(`not a refund decision: ${status}`);
      return (
        decideRow.run({
          id,
          status,
          note,
          decided_by: decidedBy,
          stripe_refund_id: stripeRefundId,
        }).changes > 0
      );
    },
  );

  return { create, byId, pending, forUser, countPending, decide };
}
