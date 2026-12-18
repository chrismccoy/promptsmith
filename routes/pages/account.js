import { Router } from "express";
import {
  requireUser,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../guards.js";
import { InvalidCredentialsError } from "../../lib/errors.js";
import { MIN_PASSWORD_LENGTH } from "../../domain/policy.js";

export function createAccountRouter({ auth, config, investigations }) {
  const router = Router();

  function render(req, res, error = null) {
    return res.status(200).render("pages/account", {
      ...req.shell({ active: "account" }),
      minPassword: MIN_PASSWORD_LENGTH,
      disclosures: investigations.expiredFor(req.user.id),
      error,
    });
  }

  router.get("/account/password", requireUser(), (req, res) =>
    render(req, res),
  );

  router.post("/account/password", requireUser(), async (req, res) => {
    const current = String(req.body?.current ?? "");
    const next = String(req.body?.next ?? "");

    if (next.length < MIN_PASSWORD_LENGTH) {
      return render(
        req,
        res,
        `Please use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
      );
    }

    let token;
    try {
      ({ token } = await auth.changePassword(req.user.id, current, next));
    } catch (error) {
      if (!(error instanceof InvalidCredentialsError)) throw error;
      return render(req, res, "That is not your current password.");
    }

    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(config));
    return res.redirect("/account/password");
  });

  return router;
}
