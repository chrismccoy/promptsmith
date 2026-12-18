import { Router } from "express";
import { notFound, requireAdmin, seeOther } from "../guards.js";
import { formatPrice } from "../../lib/format.js";
import { parseId } from "../parse.js";

export function createAdminRefundsRouter({
  refunds,
  billing,
  credits,
  checkout,
  notify,
  db,
  logger,
}) {
  const router = Router();

  router.use("/admin/refunds", requireAdmin());

  const recordApproval = db.transaction(
    (request, payment, adminId, refundId) => {
      const decided = refunds.decide(request.id, {
        status: "approved",
        note: null,
        decidedBy: adminId,
        stripeRefundId: refundId,
      });
      if (!decided) return false;

      if (payment.credits > 0) {
        credits.clawback(
          request.user_id,
          payment.credits,
          "subscription_refund",
          `refund of payment ${payment.id}`,
        );
      }
      billing.setRefunded(payment.id, payment.cents);
      return true;
    },
  );

  router.get("/admin/refunds", (req, res) => renderQueue(req, res));

  function renderQueue(req, res, { status = 200, error = null } = {}) {
    res.status(status).render("pages/admin-refunds", {
      ...req.shell({ active: "refunds" }),
      requests: refunds.pending(),
      formatPrice,
      error,
    });
  }

  router.post("/admin/refunds/:id/approve", async (req, res) => {
    const request = refunds.byId(parseId(req.params.id));
    if (!request || request.status !== "pending") return notFound(res);

    const payment = billing.paymentById(request.payment_id);
    if (!payment) return notFound(res);

    let refundId;
    try {
      const issued = await checkout.refund(
        payment,
        payment.cents - payment.refunded_cents,
        {
          idempotencyKey: `refund-request-${request.id}`,
        },
      );
      refundId = issued.stripeRefundId;
    } catch (error) {
      logger.error("[refunds] could not refund at Stripe:", error);
      return renderQueue(req, res, {
        status: 502,
        error: `Stripe did not accept the refund for request ${request.id}: ${error.message}`,
      });
    }

    if (!recordApproval(request, payment, req.user.id, refundId)) {
      logger.warn(
        `[refunds] request ${request.id} was already decided; refund ${refundId} stands.`,
      );
      return seeOther(res, "/admin/refunds");
    }

    await notify.refundDecided(request.user_id, {
      approved: true,
      price: formatPrice(payment.cents),
      note: null,
    });

    return seeOther(res, "/admin/refunds");
  });

  router.post("/admin/refunds/:id/decline", async (req, res) => {
    const request = refunds.byId(parseId(req.params.id));
    if (!request || request.status !== "pending") return notFound(res);

    const payment = billing.paymentById(request.payment_id);
    if (!payment) return notFound(res);

    const note = String(req.body?.note ?? "").trim() || null;
    const decided = refunds.decide(request.id, {
      status: "declined",
      note,
      decidedBy: req.user.id,
      stripeRefundId: null,
    });
    if (!decided) return seeOther(res, "/admin/refunds");

    await notify.refundDecided(request.user_id, {
      approved: false,
      price: formatPrice(payment.cents),
      note,
    });

    return seeOther(res, "/admin/refunds");
  });

  return router;
}
