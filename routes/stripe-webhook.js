import express, { Router } from "express";
import { creditsForInvoice } from "../domain/billing.js";
import { formatPrice } from "../lib/format.js";

function toIso(seconds) {
  if (!seconds) return null;
  return new Date(seconds * 1000).toISOString().replace("T", " ").slice(0, 19);
}

export function createStripeWebhookRouter({
  stripe,
  config,
  db,
  billing,
  webhookEvents,
  credits,
  users,
  notify,
  logger,
}) {
  const router = Router();

  const settleInvoice = db.transaction((event, invoice, plan) => {
    if (!webhookEvents.remember(event.id, event.type)) return 0;

    const previous = billing.subscriptionByStripeId(invoice.subscription);
    const subscriptionId = billing.upsertSubscription({
      user_id: plan.userId,
      plan_id: plan.planId,
      cents: plan.cents,
      cadence: plan.cadence,
      credits: plan.credits,
      stripe_subscription_id: invoice.subscription,
      status: plan.status,
      current_period_end: plan.periodEnd,
      cancel_at_period_end: previous?.cancel_at_period_end ?? 0,
      pending_plan_id:
        previous?.pending_plan_id === plan.planId
          ? null
          : (previous?.pending_plan_id ?? null),
    });

    const granted = creditsForInvoice(invoice.billing_reason, {
      credits: plan.credits,
      previousCredits: previous?.credits ?? 0,
    });

    billing.recordPayment({
      user_id: plan.userId,
      subscription_id: subscriptionId,
      kind: "subscription",
      stripe_invoice_id: invoice.id,
      stripe_payment_intent_id: invoice.payment_intent ?? null,
      cents: invoice.amount_paid,
      credits: granted,
    });

    if (granted > 0) credits.grant(plan.userId, granted, "subscription");
    return granted;
  });

  const settleTopUp = db.transaction((event, session, bought) => {
    if (!webhookEvents.remember(event.id, event.type)) return 0;

    billing.recordPayment({
      user_id: bought.userId,
      subscription_id: null,
      kind: "top_up",
      stripe_invoice_id: session.invoice ?? null,
      stripe_payment_intent_id: session.payment_intent ?? null,
      cents: session.amount_total,
      credits: bought.credits,
    });

    if (bought.credits > 0)
      credits.grant(bought.userId, bought.credits, "top_up");
    return bought.credits;
  });

  const syncSubscription = db.transaction((event, subscription) => {
    if (!webhookEvents.remember(event.id, event.type)) return false;

    const local = billing.subscriptionByStripeId(subscription.id);
    if (!local) return true;

    billing.upsertSubscription({
      ...local,
      status: subscription.status ?? local.status,
      current_period_end:
        toIso(subscription.current_period_end) ?? local.current_period_end,
      cancel_at_period_end:
        subscription.cancel_at_period_end === undefined
          ? local.cancel_at_period_end
          : Number(Boolean(subscription.cancel_at_period_end)),
    });
    return true;
  });

  const recordRefunded = db.transaction((event, payment, cents) => {
    if (!webhookEvents.remember(event.id, event.type)) return;
    billing.setRefunded(payment.id, cents);
  });

  const rememberOnly = db.transaction((event) => {
    webhookEvents.remember(event.id, event.type);
  });

  function accountFrom(metadata, describe) {
    const userId = Number(metadata?.user_id);
    if (Number.isInteger(userId) && userId > 0) return userId;
    logger.warn(`[stripe] ${describe} has no account in its metadata.`);
    return null;
  }

  async function sendReceipt(userId, granted, { planName, cents }) {
    if (granted <= 0) return;
    try {
      await notify.paymentReceived(userId, {
        planName,
        price: formatPrice(cents),
        credits: granted,
      });
    } catch (error) {
      logger.error(
        `[stripe] receipt for account ${userId} was not sent:`,
        error,
      );
    }
  }

  async function onInvoicePaid(event, invoice) {
    if (!invoice.subscription) {
      rememberOnly(event);
      return;
    }

    const subscription = await stripe.subscriptions.retrieve(
      invoice.subscription,
    );
    const metadata = subscription.metadata ?? {};
    const userId = accountFrom(metadata, `invoice ${invoice.id}`);
    if (userId === null) return;

    if (subscription.customer)
      users.setStripeCustomer(userId, subscription.customer);

    const granted = settleInvoice(event, invoice, {
      userId,
      planId: metadata.plan_id ?? "unknown",
      credits: Number(metadata.credits ?? 0),
      cents: invoice.amount_paid,
      cadence:
        subscription.items?.data?.[0]?.price?.recurring?.interval ?? "month",
      status: subscription.status,
      periodEnd: toIso(subscription.current_period_end),
    });

    await sendReceipt(userId, granted, {
      planName: metadata.plan_id ?? "your plan",
      cents: invoice.amount_paid,
    });
  }

  async function onSessionCompleted(event, session) {
    if (session.mode !== "payment") {
      rememberOnly(event);
      return;
    }

    const metadata = session.metadata ?? {};
    const userId = accountFrom(metadata, `session ${session.id}`);
    if (userId === null) return;

    if (session.customer) users.setStripeCustomer(userId, session.customer);

    const granted = settleTopUp(event, session, {
      userId,
      credits: Number(metadata.credits ?? 0),
    });

    await sendReceipt(userId, granted, {
      planName: `${granted} credits`,
      cents: session.amount_total,
    });
  }

  async function onPaymentFailed(event, invoice) {
    const local = billing.subscriptionByStripeId(invoice.subscription);
    const fresh = syncSubscription(event, {
      id: invoice.subscription,
      status: "past_due",
    });
    if (!local || !fresh) return;
    try {
      await notify.paymentFailed(local.user_id);
    } catch (error) {
      logger.error(
        `[stripe] payment-failed notice for account ${local.user_id} failed:`,
        error,
      );
    }
  }

  function onChargeRefunded(event, charge) {
    const payment = charge.payment_intent
      ? billing.paymentByIntent(charge.payment_intent)
      : undefined;
    if (!payment) {
      rememberOnly(event);
      return;
    }

    recordRefunded(event, payment, charge.amount_refunded);
  }

  async function handle(event) {
    const object = event.data.object;

    switch (event.type) {
      case "invoice.paid":
        return onInvoicePaid(event, object);
      case "checkout.session.completed":
        return onSessionCompleted(event, object);
      case "invoice.payment_failed":
        return onPaymentFailed(event, object);
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return syncSubscription(event, {
          ...object,
          status:
            event.type === "customer.subscription.deleted"
              ? "canceled"
              : object.status,
        });
      case "charge.refunded":
        return onChargeRefunded(event, object);
      default:
        return rememberOnly(event);
    }
  }

  router.post(
    "/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
      let event;
      try {
        event = stripe.webhooks.constructEvent(
          req.body,
          req.get("stripe-signature") ?? "",
          config.payments.webhookSecret,
        );
      } catch (error) {
        logger.warn(`[stripe] refused a delivery: ${error.message}`);
        return res.status(400).json({ error: "Invalid signature." });
      }

      try {
        await handle(event);
      } catch (error) {
        logger.error(`[stripe] ${event.type} failed:`, error);
        return res.status(500).json({ error: "Could not handle that event." });
      }

      return res.status(200).json({ received: true });
    },
  );

  return router;
}
