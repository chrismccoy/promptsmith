import {
  purchasable,
  refundable,
  sellableTopUp,
  stripeInterval,
} from "../../domain/billing.js";
import { MARKET } from "../../lib/format.js";

export function hostedDriver({ stripe }) {
  async function startSubscription(user, plan, { customerId, origin }) {
    if (!purchasable(plan))
      throw new Error(`plan ${plan?.id} is not purchasable`);

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: MARKET.currency,
            unit_amount: plan.cents,
            recurring: { interval: stripeInterval(plan.cadence) },
            product_data: { name: plan.name },
          },
        },
      ],
      subscription_data: {
        metadata: {
          user_id: String(user.id),
          plan_id: plan.id,
          credits: String(plan.credits),
        },
      },
      client_reference_id: String(user.id),
      success_url: `${origin}/account/billing`,
      cancel_url: `${origin}/pricing`,
    });

    return { redirect: session.url };
  }

  async function startTopUp(user, topUp, { customerId, origin }) {
    if (!sellableTopUp(topUp)) throw new Error("the top-up is not for sale");

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: MARKET.currency,
            unit_amount: topUp.cents,
            product_data: { name: `${topUp.credits} credits` },
          },
        },
      ],
      invoice_creation: { enabled: true },
      metadata: {
        user_id: String(user.id),
        kind: "top_up",
        credits: String(topUp.credits),
      },
      client_reference_id: String(user.id),
      success_url: `${origin}/account/billing`,
      cancel_url: `${origin}/account/billing`,
    });

    return { redirect: session.url };
  }

  async function changePlan(user, plan, { subscriptionId, direction }) {
    if (!purchasable(plan))
      throw new Error(`plan ${plan?.id} is not purchasable`);

    const current = await stripe.subscriptions.retrieve(subscriptionId);
    const itemId = current.items?.data?.[0]?.id;
    if (!itemId)
      throw new Error(`subscription ${subscriptionId} has no item to replace`);

    await stripe.subscriptions.update(subscriptionId, {
      items: [
        {
          id: itemId,
          price_data: {
            currency: MARKET.currency,
            unit_amount: plan.cents,
            recurring: { interval: stripeInterval(plan.cadence) },
            product_data: { name: plan.name },
          },
        },
      ],
      proration_behavior: direction === "upgrade" ? "always_invoice" : "none",
      billing_cycle_anchor: "unchanged",
      metadata: {
        user_id: String(user.id),
        plan_id: plan.id,
        credits: String(plan.credits),
      },
    });
  }

  async function openPortal({ customerId, origin }) {
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/account/billing`,
    });
    return { redirect: session.url };
  }

  async function refund(payment, cents, { idempotencyKey } = {}) {
    if (!refundable(payment))
      throw new Error(`payment ${payment?.id} cannot be refunded`);

    const remaining = payment.cents - payment.refunded_cents;
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      throw new Error(
        `a refund must be a positive whole number of cents, got ${cents}`,
      );
    }
    if (cents > remaining) {
      throw new Error(`${cents} is more than remains on payment ${payment.id}`);
    }

    const created = await stripe.refunds.create(
      {
        payment_intent: payment.stripe_payment_intent_id,
        amount: cents,
        metadata: { payment_id: String(payment.id) },
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );

    return { stripeRefundId: created.id };
  }

  async function invoiceUrl(stripeInvoiceId) {
    const invoice = await stripe.invoices.retrieve(stripeInvoiceId);
    return invoice.invoice_pdf ?? null;
  }

  return {
    startSubscription,
    startTopUp,
    changePlan,
    refund,
    openPortal,
    invoiceUrl,
  };
}
