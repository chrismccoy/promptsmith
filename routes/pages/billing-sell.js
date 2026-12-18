import { Router } from "express";
import { notFound, requireUser, seeOther } from "../guards.js";
import { publicOrigin } from "../parse.js";
import {
  purchasable,
  sellableTopUp,
  switchDirection,
} from "../../domain/billing.js";
import { formatPrice } from "../../lib/format.js";
import { renderBilling, customerFor } from "../billing-view.js";

const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

export function createBillingSellRouter({
  checkout,
  stripe,
  billing,
  refunds,
  users,
  content,
  settings,
  config,
  logger,
}) {
  const router = Router();
  const view = { billing, refunds, content, settings };

  router.post("/billing/subscribe/:planId", requireUser(), async (req, res) => {
    if (!settings.get("payments_live")) return notFound(res);

    const pricing = content.read("pricing");
    const plan = pricing.plans.find((entry) => entry.id === req.params.planId);

    if (!purchasable(plan)) return notFound(res);

    const current = billing.subscriptionFor(req.user.id);
    if (current && !ENDED_STATUSES.has(current.status))
      return seeOther(res, "/billing/change");

    try {
      const { redirect } = await checkout.startSubscription(req.user, plan, {
        customerId: await customerFor(req.user, { stripe, users }),
        origin: publicOrigin(req, config),
      });
      return seeOther(res, redirect);
    } catch (error) {
      logger.error("[billing] could not start a subscription:", error);
      return renderBilling(req, res, view, {
        error:
          "Checkout could not be started just now. Please try again shortly.",
      });
    }
  });

  router.post("/billing/top-up", requireUser(), async (req, res) => {
    if (!settings.get("payments_live")) return notFound(res);

    const { topUp } = content.read("pricing");
    if (!sellableTopUp(topUp)) return notFound(res);

    try {
      const { redirect } = await checkout.startTopUp(req.user, topUp, {
        customerId: await customerFor(req.user, { stripe, users }),
        origin: publicOrigin(req, config),
      });
      return seeOther(res, redirect);
    } catch (error) {
      logger.error("[billing] could not start a top-up:", error);
      return renderBilling(req, res, view, {
        error:
          "That purchase could not be started just now. Please try again shortly.",
      });
    }
  });

  function alternativesTo(subscription) {
    const { plans } = content.read("pricing");
    return plans
      .filter((plan) => purchasable(plan) && plan.id !== subscription.plan_id)
      .map((plan) => ({
        ...plan,
        direction: switchDirection(subscription.cents, plan.cents),
      }));
  }

  router.get("/billing/change", requireUser(), (req, res) => {
    if (!settings.get("payments_live")) return notFound(res);

    const subscription = billing.subscriptionFor(req.user.id);
    if (!subscription) return seeOther(res, "/account/billing");

    return res.status(200).render("pages/account-billing-change", {
      ...req.shell({ active: "account" }),
      subscription,
      alternatives: alternativesTo(subscription),
      formatPrice,
    });
  });

  router.post("/billing/change/:planId", requireUser(), async (req, res) => {
    if (!settings.get("payments_live")) return notFound(res);

    const subscription = billing.subscriptionFor(req.user.id);
    if (!subscription) return seeOther(res, "/account/billing");

    const { plans } = content.read("pricing");
    const plan = plans.find((entry) => entry.id === req.params.planId);
    if (!purchasable(plan) || plan.id === subscription.plan_id)
      return notFound(res);

    const direction = switchDirection(subscription.cents, plan.cents);

    try {
      await checkout.changePlan(req.user, plan, {
        subscriptionId: subscription.stripe_subscription_id,
        direction,
      });
    } catch (error) {
      logger.error("[billing] could not change a plan:", error);
      return renderBilling(req, res, view, {
        error:
          "That change could not be made just now. Please try again shortly.",
      });
    }

    if (direction === "downgrade") {
      billing.upsertSubscription({ ...subscription, pending_plan_id: plan.id });
    }

    return seeOther(res, "/account/billing");
  });

  return router;
}
