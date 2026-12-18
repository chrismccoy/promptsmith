import { Router } from "express";
import { requireUser } from "../guards.js";
import { railScore } from "../../domain/rail-score.js";
import { rateLimit } from "../../lib/rate-limit.js";

const UNUSABLE = "That code cannot be redeemed.";
const ALREADY = "You have already redeemed that code.";

export function createGiftRouter({
  gift,
  credits,
  settings,
  repository,
  rateLimits,
}) {
  const router = Router();

  function fromDashboard(req) {
    return req.path === "/account/credits" || req.body?.from === "dashboard";
  }

  function render(
    req,
    res,
    { error = null, notice = null, status = 200 } = {},
  ) {
    if (!fromDashboard(req)) {
      return res.status(status).render("pages/redeem", {
        user: req.user,
        credits: credits.balance(req.user.id),
        ...railScore(repository, req.user.id),
        error,
        notice,
      });
    }

    return res.status(status).render("pages/account-credits", {
      ...req.shell({ active: "account" }),
      entries: credits.listEntries(req.user.id).slice().reverse(),
      error,
      notice,
    });
  }

  router.get("/redeem", requireUser(), (req, res) => render(req, res));
  router.get("/account/credits", requireUser(), (req, res) => render(req, res));

  const limitAttempts = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return { windowMs: all.gift_window_ms, max: all.gift_attempts };
    },
    message: "Too many attempts. Please wait a few minutes and try again.",
    key: (req) => `gift|${req.user.id}`,
    onRefused: (req, res, text) =>
      render(req, res, { error: text, status: 429 }),
  });

  router.post("/redeem", requireUser(), limitAttempts, (req, res) => {
    const result = gift.redeem(String(req.body?.code ?? ""), req.user.id);

    if (result.ok) {
      return render(req, res, {
        notice: `${result.granted} credits added. Your balance is now ${result.balance}.`,
      });
    }
    return render(req, res, {
      error: result.reason === "already" ? ALREADY : UNUSABLE,
    });
  });

  return router;
}
