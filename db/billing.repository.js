import { guard } from "./guard.js";

const UPSERT_SUBSCRIPTION = `
  INSERT INTO subscriptions
    (user_id, plan_id, cents, cadence, credits, stripe_subscription_id,
     status, current_period_end, cancel_at_period_end, pending_plan_id)
  VALUES
    (@user_id, @plan_id, @cents, @cadence, @credits, @stripe_subscription_id,
     @status, @current_period_end, @cancel_at_period_end, @pending_plan_id)
  ON CONFLICT (stripe_subscription_id) DO UPDATE SET
    plan_id              = excluded.plan_id,
    cents                = excluded.cents,
    cadence              = excluded.cadence,
    credits              = excluded.credits,
    status               = excluded.status,
    current_period_end   = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    pending_plan_id      = excluded.pending_plan_id,
    updated_at           = CURRENT_TIMESTAMP
`;

const SELECT_SUBSCRIPTION_FOR = `
  SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1
`;

const SELECT_SUBSCRIPTION_BY_STRIPE =
  "SELECT * FROM subscriptions WHERE stripe_subscription_id = ?";

const INSERT_PAYMENT = `
  INSERT INTO payments
    (user_id, subscription_id, kind, stripe_invoice_id,
     stripe_payment_intent_id, cents, credits)
  VALUES
    (@user_id, @subscription_id, @kind, @stripe_invoice_id,
     @stripe_payment_intent_id, @cents, @credits)
`;

const SELECT_PAYMENTS_FOR =
  "SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC";

const SELECT_PAYMENT = "SELECT * FROM payments WHERE id = ?";

const SELECT_PAYMENT_BY_INVOICE =
  "SELECT * FROM payments WHERE stripe_invoice_id = ?";

const SELECT_PAYMENT_BY_INTENT =
  "SELECT * FROM payments WHERE stripe_payment_intent_id = ?";

const SET_REFUNDED = "UPDATE payments SET refunded_cents = ? WHERE id = ?";

export function createBillingRepository(db) {
  const upsert = db.prepare(UPSERT_SUBSCRIPTION);
  const selectFor = db.prepare(SELECT_SUBSCRIPTION_FOR);
  const selectByStripe = db.prepare(SELECT_SUBSCRIPTION_BY_STRIPE);
  const insertPayment = db.prepare(INSERT_PAYMENT);
  const selectPayments = db.prepare(SELECT_PAYMENTS_FOR);
  const selectPayment = db.prepare(SELECT_PAYMENT);
  const selectByInvoice = db.prepare(SELECT_PAYMENT_BY_INVOICE);
  const selectByIntent = db.prepare(SELECT_PAYMENT_BY_INTENT);
  const setRefundedRow = db.prepare(SET_REFUNDED);

  const upsertSubscription = guard("store a subscription", (record) => {
    const pending =
      "pending_plan_id" in record
        ? record.pending_plan_id
        : (selectByStripe.get(record.stripe_subscription_id)?.pending_plan_id ??
          null);
    upsert.run({ ...record, pending_plan_id: pending });
    return selectByStripe.get(record.stripe_subscription_id).id;
  });

  const subscriptionFor = guard("read a subscription", (userId) =>
    selectFor.get(userId),
  );

  const subscriptionByStripeId = guard(
    "read a subscription by stripe id",
    (stripeId) => selectByStripe.get(stripeId),
  );

  const recordPayment = guard("record a payment", (record) => {
    const result = insertPayment.run({
      subscription_id: null,
      stripe_invoice_id: null,
      stripe_payment_intent_id: null,
      ...record,
    });
    return Number(result.lastInsertRowid);
  });

  const paymentsFor = guard("list payments", (userId) =>
    selectPayments.all(userId),
  );

  const paymentById = guard("read a payment", (id) => selectPayment.get(id));

  const paymentByInvoice = guard("read a payment by invoice", (invoiceId) =>
    selectByInvoice.get(invoiceId),
  );

  const paymentByIntent = guard("read a payment by intent", (intentId) =>
    selectByIntent.get(intentId),
  );

  const setRefunded = guard(
    "record a refund",
    (paymentId, cents) => setRefundedRow.run(cents, paymentId).changes > 0,
  );

  return {
    upsertSubscription,
    subscriptionFor,
    subscriptionByStripeId,
    recordPayment,
    paymentsFor,
    paymentById,
    paymentByInvoice,
    paymentByIntent,
    setRefunded,
  };
}
