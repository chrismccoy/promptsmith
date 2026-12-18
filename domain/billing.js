export function purchasable(plan) {
  if (!plan) return false;
  if (plan.enabled === false) return false;
  return plan.cents > 0 && plan.cadence !== "once";
}

export function creditsForInvoice(
  billingReason,
  { credits, previousCredits = 0 },
) {
  switch (billingReason) {
    case "subscription_create":
    case "subscription_cycle":
      return credits;
    case "subscription_update":
      return Math.max(0, credits - previousCredits);
    default:
      return 0;
  }
}

export function stripeInterval(cadence) {
  if (cadence !== "month" && cadence !== "year") {
    throw new Error(`${cadence} is not a recurring cadence`);
  }
  return cadence;
}

export function switchDirection(fromCents, toCents) {
  return toCents >= fromCents ? "upgrade" : "downgrade";
}

export function sellableTopUp(topUp) {
  if (!topUp) return false;
  return topUp.cents > 0 && topUp.credits > 0;
}

export const REFUND_WINDOW_DAYS = 90;

export function refundable(payment, now = new Date()) {
  if (!payment || !payment.created_at) return false;
  if (payment.refunded_cents >= payment.cents) return false;
  if (!payment.stripe_payment_intent_id) return false;

  const stamp = String(payment.created_at).replace(" ", "T");
  const paidAt = new Date(
    /(Z|[+-]\d{2}:?\d{2})$/.test(stamp) ? stamp : `${stamp}Z`,
  );
  if (Number.isNaN(paidAt.getTime())) return false;

  const days = (now.getTime() - paidAt.getTime()) / 86_400_000;
  return days <= REFUND_WINDOW_DAYS;
}
