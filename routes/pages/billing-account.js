import { Router } from "express";
import { notFound, requireUser, seeOther } from "../guards.js";
import { publicOrigin } from "../parse.js";
import { renderBilling } from "../billing-view.js";

export function createBillingAccountRouter({
  checkout,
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

  router.get("/account/billing", requireUser(), (req, res) =>
    renderBilling(req, res, view),
  );

  router.get("/billing/portal", requireUser(), async (req, res) => {
    const stored = users.findById(req.user.id)?.stripe_customer_id;
    if (!stored) return seeOther(res, "/account/billing");

    try {
      const { redirect } = await checkout.openPortal({
        customerId: stored,
        origin: publicOrigin(req, config),
      });
      return seeOther(res, redirect);
    } catch (error) {
      logger.error("[billing] could not open the portal:", error);
      return renderBilling(req, res, view, {
        error:
          "The billing portal could not be opened just now. Please try again shortly.",
      });
    }
  });

  router.get(
    "/account/billing/invoice/:paymentId",
    requireUser(),
    async (req, res) => {
      const id = Number(req.params.paymentId);
      const payment = Number.isInteger(id)
        ? billing.paymentById(id)
        : undefined;

      if (
        !payment ||
        payment.user_id !== req.user.id ||
        !payment.stripe_invoice_id
      ) {
        return notFound(res);
      }

      try {
        const url = await checkout.invoiceUrl(payment.stripe_invoice_id);
        if (!url) return notFound(res);
        return seeOther(res, url);
      } catch (error) {
        logger.error("[billing] could not fetch an invoice:", error);
        return renderBilling(req, res, view, {
          error: "That invoice could not be fetched just now.",
        });
      }
    },
  );

  return router;
}
