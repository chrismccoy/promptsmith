import { Router } from "express";
import { notFound, requireUser, seeOther } from "../guards.js";
import { refundable } from "../../domain/billing.js";
import { formatPrice } from "../../lib/format.js";

export function createBillingRefundRouter({ billing, refunds, notify }) {
  const router = Router();

  function refundablePayment(req) {
    const id = Number(req.params.paymentId);
    const payment = Number.isInteger(id) ? billing.paymentById(id) : undefined;
    if (!payment || payment.user_id !== req.user.id) return null;
    if (!refundable(payment)) return null;
    return payment;
  }

  function renderRefund(req, res, payment, { error = null } = {}) {
    return res.status(200).render("pages/account-billing-refund", {
      ...req.shell({ active: "account" }),
      payment,
      formatPrice,
      error,
    });
  }

  router.get(
    "/account/billing/refund/:paymentId",
    requireUser(),
    (req, res) => {
      const payment = refundablePayment(req);
      if (!payment) return notFound(res);

      return renderRefund(req, res, payment);
    },
  );

  router.post(
    "/account/billing/refund/:paymentId",
    requireUser(),
    async (req, res) => {
      const payment = refundablePayment(req);
      if (!payment) return notFound(res);

      const reason = String(req.body?.reason ?? "").trim();
      if (!reason) {
        return renderRefund(req, res, payment, {
          error: "Please say why you are asking.",
        });
      }

      const waiting = refunds
        .forUser(req.user.id)
        .some(
          (request) =>
            request.payment_id === payment.id && request.status === "pending",
        );
      if (waiting) return seeOther(res, "/account/billing");

      refunds.create({ userId: req.user.id, paymentId: payment.id, reason });
      await notify.refundRequested({
        email: req.user.email,
        price: formatPrice(payment.cents),
        reason,
      });

      return seeOther(res, "/account/billing");
    },
  );

  return router;
}
