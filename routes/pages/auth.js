import { Router } from "express";
import { z } from "zod";
import { rateLimit } from "../../lib/rate-limit.js";
import {
  InvalidCredentialsError,
  isUniqueViolation,
} from "../../lib/errors.js";
import { SESSION_COOKIE, sessionCookieOptions, notFound } from "../guards.js";
import { MIN_PASSWORD_LENGTH } from "../../domain/policy.js";

const emailSchema = z.email();

export function safeNext(next) {
  if (
    typeof next !== "string" ||
    !next.startsWith("/") ||
    next.startsWith("//")
  )
    return "/";
  return next;
}

export function resetOffered(settings, config) {
  const all = settings.all();
  return Boolean(
    all.allow_password_reset &&
      all.mail_enabled &&
      all.mail_credentials &&
      all.mail_from &&
      config.publicUrl,
  );
}

export function createAuthRouter({
  auth,
  config,
  settings,
  credits,
  rateLimits,
  users,
  passwordTokens,
  notify,
}) {
  const router = Router();

  function setSessionCookie(res, token) {
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(config));
  }

  function requireOpenSignups(_req, res, next) {
    if (!settings.all().open_signups) return notFound(res);
    return next();
  }

  function renderLogin(
    req,
    res,
    { status = 200, error = null, email = "" } = {},
  ) {
    return res.status(status).render("pages/login", {
      error,
      email,
      next: req.query.next ?? "",
      openSignups: settings.all().open_signups,
      resetOffered: resetOffered(settings, config),
    });
  }

  router.get("/login", (req, res) => {
    if (req.user) return res.redirect("/");
    return renderLogin(req, res);
  });

  const limitLogins = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return { windowMs: all.login_window_ms, max: all.login_attempts };
    },
    message:
      "Too many sign-in attempts. Please wait a few minutes and try again.",
    key: (req) =>
      `${req.ip}|${String(req.body?.email ?? "")
        .trim()
        .toLowerCase()}`,
    onRefused: (req, res, text) =>
      renderLogin(req, res, {
        status: 429,
        error: text,
        email: String(req.body?.email ?? ""),
      }),
  });

  const limitResets = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return { windowMs: all.reset_window_ms, max: all.reset_attempts };
    },
    message:
      "Too many reset requests. Please wait a few minutes and try again.",
    key: (req) =>
      `reset|${req.ip}|${String(req.body?.email ?? "")
        .trim()
        .toLowerCase()}`,
    onRefused: (req, res, text) =>
      renderForgot(res, {
        status: 429,
        error: text,
        email: String(req.body?.email ?? ""),
      }),
  });

  router.post("/login", limitLogins, async (req, res) => {
    const email = String(req.body?.email ?? "");
    const password = String(req.body?.password ?? "");
    try {
      const { token } = await auth.signIn(email, password);
      setSessionCookie(res, token);
      return res.redirect(safeNext(req.query.next));
    } catch (error) {
      if (!(error instanceof InvalidCredentialsError)) throw error;
      return renderLogin(req, res, { error: error.publicMessage, email });
    }
  });

  router.get("/signup", requireOpenSignups, (req, res) => {
    if (req.user) return res.redirect("/");
    return res.render("pages/signup", {
      error: null,
      email: "",
      next: req.query.next ?? "",
      minPassword: MIN_PASSWORD_LENGTH,
    });
  });

  router.post("/signup", requireOpenSignups, async (req, res) => {
    const email = String(req.body?.email ?? "");
    const password = String(req.body?.password ?? "");

    const refuse = (message) =>
      res.status(200).render("pages/signup", {
        error: message,
        email,
        next: req.query.next ?? "",
        minPassword: MIN_PASSWORD_LENGTH,
      });

    if (password.length < MIN_PASSWORD_LENGTH) {
      return refuse(
        `Please use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
      );
    }

    const refusal = "That email cannot be used to register.";
    if (!emailSchema.safeParse(email.trim()).success) return refuse(refusal);

    let user;
    try {
      user = await auth.register({ email, password, role: "user" });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return refuse(refusal);
    }

    const startingCredits = settings.all().signup_credits;
    if (startingCredits > 0) credits.grant(user.id, startingCredits, "signup");

    const { token } = await auth.signIn(email, password);
    setSessionCookie(res, token);
    return res.redirect(safeNext(req.query.next));
  });

  function requireResetOffered(_req, res, next) {
    if (!resetOffered(settings, config)) return notFound(res);
    return next();
  }

  function renderForgot(
    res,
    { status = 200, error = null, email = "", sent = false } = {},
  ) {
    return res.status(status).render("pages/forgot-password", {
      error,
      email,
      sent,
      days: settings.all().password_token_days,
    });
  }

  router.get("/forgot-password", requireResetOffered, (req, res) => {
    if (req.user) return res.redirect("/");
    return renderForgot(res);
  });

  router.post(
    "/forgot-password",
    requireResetOffered,
    limitResets,
    async (req, res) => {
      const email = String(req.body?.email ?? "").trim();

      const answer = () => renderForgot(res, { email, sent: true });

      const account = users.findByEmail(email);
      if (!account) return answer();

      if (account.role === "admin") return answer();

      passwordTokens.revokeFor(account.id);
      const token = passwordTokens.mint(account.id, "reset");
      notify.passwordReset(account.id, { token }).catch(() => false);

      return answer();
    },
  );

  router.post("/logout", (req, res) => {
    if (req.sessionToken) auth.signOut(req.sessionToken);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    return res.redirect("/login");
  });

  return router;
}
