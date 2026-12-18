import { Router } from "express";
import { requireUser, notFound } from "../guards.js";
import { rateLimit } from "../../lib/rate-limit.js";
import { parseSlug } from "../parse.js";
import { ownedId } from "../owned.js";
import { isOutstanding, validateSubmission } from "../../domain/submissions.js";
import { mayInspect } from "../../domain/ownership.js";
import { grantsFor, grantOver, bannerFor } from "../investigating.js";

const REFRESH_SECONDS = 3;

export function createSubmissionsRouter({
  submissions,
  submissionService,
  prompts,
  repository,
  credits,
  settings,
  rateLimits,
  investigations,
  users,
  config,
}) {
  const router = Router();

  const limitSubmissions = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return { windowMs: all.rate_limit_window_ms, max: all.rate_limit_max };
    },
    message: "You have submitted too many prompts.",
    key: (req) => `submit:user:${req.user.id}`,
    onRefused: (req, res, text, resetAtSeconds) =>
      renderForm(req, res, {
        status: 429,
        error: text,
        retryAfter: resetAtSeconds,
        prompt: String(req.body?.prompt ?? ""),
      }),
  });

  function currentLimits() {
    const all = settings.all();
    return {
      maxPromptChars: all.max_prompt_chars,
      minPromptChars: config.limits.minPromptChars,
    };
  }

  function renderForm(
    req,
    res,
    { status = 200, error = null, prompt = "", retryAfter = null } = {},
  ) {
    return res.status(status).render("pages/submit-dashboard", {
      ...req.shell({ active: "submit" }),
      entries: prompts.listForUser(req.user.id),
      balance: credits.balance(req.user.id),
      maxPromptChars: currentLimits().maxPromptChars,
      prompt,
      retryAfter,
      error,
    });
  }

  router.get("/submit", requireUser(), (req, res) => renderForm(req, res));

  router.post("/submit", requireUser(), limitSubmissions, (req, res) => {
    const checked = validateSubmission(req.body ?? {}, currentLimits());
    if (!checked.ok) {
      return renderForm(req, res, {
        error: checked.error,
        prompt: String(req.body?.prompt ?? ""),
      });
    }

    let promptId = null;
    let prompt = checked.value.prompt;
    if (checked.value.promptId !== null) {
      promptId = ownedId(checked.value.promptId, {
        resolve: prompts.findIdByPublicId,
        ownerOf: prompts.ownerOf,
        allows: (ownerId) => ownerId === req.user.id,
      });
      if (promptId === null) return notFound(res);
      prompt = prompts.findById(promptId).body;
    }

    let parentId = null;
    if (checked.value.parentId !== null) {
      parentId = ownedId(checked.value.parentId, {
        resolve: repository.findIdByPublicId,
        ownerOf: repository.findOwnerId,
        allows: (ownerId) => ownerId === req.user.id,
      });
      if (parentId === null) return notFound(res);
    }

    const result = submissionService.submit({
      userId: req.user.id,
      prompt,
      promptId,
      parentId,
    });
    if (!result.ok) {
      return renderForm(req, res, {
        error: "You have no credits left, so this was not submitted.",
        prompt,
      });
    }

    setImmediate(() => submissionService.run());
    return res.redirect(`/submissions/${result.publicId}`);
  });

  router.get("/submissions", requireUser(), (req, res) =>
    res.render("pages/submissions", {
      ...req.shell({ active: "submit" }),
      rows: submissions.listForUser(req.user.id, {
        limit: settings.all().items_per_page,
        offset: 0,
      }),
    }),
  );

  router.get("/submissions/:id", requireUser(), (req, res) => {
    const slug = parseSlug(req.params.id);
    const row = slug === null ? null : submissions.findByPublicId(slug);

    const grants = grantsFor(req, investigations);
    if (!row || !mayInspect(req.user, row.user_id, grants))
      return notFound(res);

    const grant = grantOver(req, row.user_id, grants);

    const outstanding = isOutstanding(row.state);
    const headExtra = outstanding
      ? `<meta http-equiv="refresh" content="${REFRESH_SECONDS}" />`
      : "";

    return res.status(200).render("pages/submission", {
      ...req.shell({ active: "submit" }),
      row,
      outstanding,
      headExtra,
      ...bannerFor(grant, row.user_id, users),
    });
  });

  return router;
}
