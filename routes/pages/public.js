import { Router } from "express";
import { rateLimit } from "../../lib/rate-limit.js";
import {
  validateContact,
  MAX_SUBJECT,
  MAX_MESSAGE,
} from "../../domain/contact.js";
import { formatPrice } from "../../lib/format.js";
import { MAX_ENABLED_PLANS } from "../../domain/content/index.js";
import { purchasable, sellableTopUp } from "../../domain/billing.js";
import { validatePromptBody } from "../parse.js";
import { readCookie, notFound } from "../guards.js";
import { HOLD_MINUTES } from "../../domain/policy.js";
import { startContent } from "../../domain/content/defaults.js";

export const HELD_COOKIE = "held";

export function createPublicRouter({
  heldPrompts,
  settings,
  content,
  notify,
  rateLimits,
  config,
}) {
  const router = Router();

  function heldCookieOptions() {
    return {
      httpOnly: true,
      sameSite: "lax",
      secure: config.session.cookieSecure,
      maxAge: HOLD_MINUTES * 60 * 1000,
      path: "/",
    };
  }

  router.get("/", (req, res) => {
    if (req.user) return res.redirect("/review");

    return res.status(200).render("pages/landing", {
      user: null,
      active: "review",
      indexable: true,
      maxPromptChars: settings.get("max_prompt_chars"),
      error: null,
      content: content.read("landing"),
    });
  });

  router.post("/review", (req, res) => {
    if (req.user) return res.redirect("/review");

    const limits = {
      maxPromptChars: settings.get("max_prompt_chars"),
      minPromptChars: config.limits.minPromptChars,
    };
    const checked = validatePromptBody(
      { prompt: String(req.body?.prompt ?? "") },
      limits,
    );
    if (!checked.ok) {
      return res.status(200).render("pages/landing", {
        user: null,
        active: "review",
        indexable: true,
        maxPromptChars: limits.maxPromptChars,
        error: checked.error,
        typed: String(req.body?.prompt ?? ""),
        content: content.read("landing"),
      });
    }

    res.cookie(
      HELD_COOKIE,
      heldPrompts.hold(checked.value),
      heldCookieOptions(),
    );
    return res.redirect("/start");
  });

  router.get("/start", (req, res) => {
    if (req.user) return res.redirect("/review");

    const held = heldPrompts.peek(readCookie(req.headers?.cookie, HELD_COOKIE));

    return res.status(200).render("pages/start", {
      user: null,
      active: "review",
      indexable: false,
      held,
      content: startContent(Boolean(held)),
    });
  });

  router.get("/pricing", (req, res) => {
    const pricing = content.read("pricing");
    return res.status(200).render("pages/pricing", {
      user: req.user ?? null,
      active: "pricing",
      indexable: true,
      plans: pricing.plans.filter((plan) => plan.enabled),
      maxPlans: MAX_ENABLED_PLANS,
      canSubscribe: config.payments.enabled && settings.get("payments_live"),
      canBuyCredits:
        config.payments.enabled &&
        settings.get("payments_live") &&
        sellableTopUp(pricing.topUp),
      purchasable,
      formatPrice,
      content: pricing,
    });
  });

  router.get("/questions", (req, res) => {
    const questions = content.read("questions");
    return res.status(200).render("pages/questions", {
      user: req.user ?? null,
      active: "questions",
      indexable: true,
      questions: questions.entries,
      content: questions,
    });
  });

  router.get("/help", (req, res) => {
    const help = content.read("help");
    return res.status(200).render("pages/help", {
      user: req.user ?? null,
      active: "help",
      indexable: true,
      topics: help.topics,
      content: help,
    });
  });

  function requireContactAddress(req, res, next) {
    const mail = settings.all();
    if (mail.mail_enabled && mail.mail_operator && mail.mail_from)
      return next();
    return notFound(res);
  }

  function renderContact(
    req,
    res,
    { status = 200, error = null, sent = null, retryAfter = null } = {},
  ) {
    return res.status(status).render("pages/contact", {
      user: req.user ?? null,
      active: "contact",
      indexable: true,
      error,
      sent,
      retryAfter,
      typed: {
        email: String(req.body?.email ?? ""),
        subject: String(req.body?.subject ?? ""),
        message: String(req.body?.message ?? ""),
      },
      limits: { subject: MAX_SUBJECT, message: MAX_MESSAGE },
      content: content.read("contact"),
    });
  }

  const limitMessages = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return {
        windowMs: all.contact_rate_window_ms,
        max: all.contact_rate_max,
      };
    },
    message: "Too many messages from this address.",
    key: (req) => `contact:${req.ip ?? "unknown"}`,
    onRefused: (req, res, text, resetAtSeconds) =>
      renderContact(req, res, {
        status: 429,
        error: text,
        retryAfter: resetAtSeconds,
      }),
  });

  router.get("/contact", requireContactAddress, (req, res) =>
    renderContact(req, res),
  );

  router.post(
    "/contact",
    requireContactAddress,
    limitMessages,
    async (req, res) => {
      const checked = validateContact(req.body);
      if (!checked.ok) return renderContact(req, res, { error: checked.error });

      const delivered = await notify.contactReceived({
        from: checked.value.email,
        subject: checked.value.subject,
        body: checked.value.message,
      });
      if (!delivered) {
        return renderContact(req, res, {
          error: "That could not be sent just now. Please try again shortly.",
        });
      }

      return res.status(200).render("pages/contact", {
        user: req.user ?? null,
        active: "contact",
        indexable: true,
        error: null,
        sent: checked.value.email,
        retryAfter: null,
        typed: { email: "", subject: "", message: "" },
        limits: { subject: MAX_SUBJECT, message: MAX_MESSAGE },
        content: content.read("contact"),
      });
    },
  );

  return router;
}
