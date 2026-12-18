import { refundable, sellableTopUp } from "../domain/billing.js";
import { formatPrice } from "../lib/format.js";

export function renderBilling(
  req,
  res,
  { billing, refunds, content, settings },
  { error = null } = {},
) {
  const subscription = billing.subscriptionFor(req.user.id) ?? null;
  const pricing = content.read("pricing");

  return res.status(200).render("pages/account-billing", {
    ...req.shell({ active: "account" }),
    subscription,
    plan: subscription
      ? (pricing.plans.find((entry) => entry.id === subscription.plan_id) ??
        null)
      : null,
    pendingPlan: subscription?.pending_plan_id
      ? (pricing.plans.find(
          (entry) => entry.id === subscription.pending_plan_id,
        ) ?? null)
      : null,
    payments: billing.paymentsFor(req.user.id),
    awaiting: new Set(
      refunds
        .forUser(req.user.id)
        .filter((request) => request.status === "pending")
        .map((request) => request.payment_id),
    ),
    refundable,
    topUp: pricing.topUp,
    canBuy: settings.get("payments_live") && sellableTopUp(pricing.topUp),
    formatPrice,
    error,
  });
}

export async function customerFor(user, { stripe, users }) {
  const stored = users.findById(user.id)?.stripe_customer_id;
  if (stored) return stored;

  const customer = await stripe.customers.create(
    {
      email: user.email,
      metadata: { user_id: String(user.id) },
    },
    { idempotencyKey: `customer-user-${user.id}` },
  );
  users.setStripeCustomer(user.id, customer.id);
  return customer.id;
}
