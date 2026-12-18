import { Router } from "express";
import { MIN_PASSWORD_LENGTH } from "../../domain/policy.js";
import { SESSION_COOKIE, sessionCookieOptions, notFound } from "../guards.js";
import { hashPassword } from "../../lib/password.js";

export function createCredentialsRouter({
  auth,
  users,
  passwordTokens,
  config,
}) {
  const router = Router();

  function render(res, token, account, kind, error = null) {
    return res.status(200).render("pages/set-password", {
      token,
      email: account.email,
      kind,
      minPassword: MIN_PASSWORD_LENGTH,
      error,
    });
  }

  router.get("/set-password/:token", (req, res) => {
    const link = peek(req.params.token);
    if (!link) return notFound(res);

    return render(res, req.params.token, link.account, link.kind);
  });

  router.post("/set-password/:token", async (req, res) => {
    const link = peek(req.params.token);
    if (!link) return notFound(res);

    const password = String(req.body?.password ?? "");
    if (password.length < MIN_PASSWORD_LENGTH) {
      return render(
        res,
        req.params.token,
        link.account,
        link.kind,
        `Please use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
      );
    }

    const passwordHash = await hashPassword(password);
    const outcome = passwordTokens.consumeWith(req.params.token, (spent) => {
      const session = auth.applyPasswordHash(spent.userId, passwordHash);
      if (session) passwordTokens.revokeFor(spent.userId);
      return session;
    });
    if (!outcome) return notFound(res);

    res.cookie(SESSION_COOKIE, outcome.token, sessionCookieOptions(config));
    return res.redirect("/");
  });

  function peek(token) {
    const kind = passwordTokens.kindOf(token);
    if (!kind) return null;

    const account = users.findById(kind.userId);
    return account ? { account, kind: kind.kind } : null;
  }

  return router;
}
