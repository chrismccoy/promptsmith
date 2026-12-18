import { Router } from "express";
import { requireUser, notFound, confirmed } from "../guards.js";
import { ownedId } from "../owned.js";
import { mayInspect } from "../../domain/ownership.js";
import { grantsFor, grantOver, bannerFor } from "../investigating.js";
import { validatePrompt } from "../../domain/prompts.js";

export function createPromptsRouter({
  prompts,
  settings,
  investigations,
  users,
}) {
  const router = Router();

  function accountAsked(req) {
    const raw = String(req.query?.account ?? "");
    if (!/^\d+$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function shell(req, extra = {}) {
    return req.shell({ active: "prompts", ...extra });
  }

  function ownEntry(req) {
    return ownedId(req.params.id, {
      resolve: prompts.findIdByPublicId,
      ownerOf: prompts.ownerOf,
      allows: (ownerId) => ownerId === req.user.id,
    });
  }

  function readableEntry(req) {
    const grants = grantsFor(req, investigations);
    const id = ownedId(req.params.id, {
      resolve: prompts.findIdByPublicId,
      ownerOf: prompts.ownerOf,
      allows: (ownerId) => mayInspect(req.user, ownerId, grants),
    });
    if (id === null) return null;

    return { id, grant: grantOver(req, prompts.ownerOf(id), grants) };
  }

  function currentLimits() {
    return { maxPromptChars: settings.all().max_prompt_chars };
  }

  function renderForm(req, res, { values, action, error = null }) {
    return res
      .status(200)
      .render("pages/prompt-form", { ...shell(req), values, action, error });
  }

  router.get("/prompts", requireUser(), (req, res) => {
    const asked = accountAsked(req);
    const grants = grantsFor(req, investigations);
    const subject =
      asked !== null && mayInspect(req.user, asked, grants)
        ? asked
        : req.user.id;
    const grant = grantOver(req, subject, grants);

    if (subject !== req.user.id && grant === null) return notFound(res);

    return res.render("pages/prompts", {
      ...shell(req),
      entries: prompts.listForUser(subject),
      ...bannerFor(grant, subject, users),
    });
  });

  router.get("/prompts/new", requireUser(), (req, res) =>
    renderForm(req, res, {
      values: { name: "", body: "" },
      action: "/prompts",
    }),
  );

  router.post("/prompts", requireUser(), (req, res) => {
    const checked = validatePrompt(req.body ?? {}, currentLimits());
    if (!checked.ok) {
      return renderForm(req, res, {
        values: req.body ?? {},
        action: "/prompts",
        error: checked.error,
      });
    }

    prompts.create(req.user.id, checked.value);
    return res.redirect("/prompts");
  });

  router.get("/prompts/:id", requireUser(), (req, res) => {
    const readable = readableEntry(req);
    if (readable === null) return notFound(res);

    const entry = prompts.findById(readable.id);
    return res.render("pages/prompt", {
      ...shell(req),
      entry,
      reviews: prompts.reviewsOf(readable.id),
      ...bannerFor(readable.grant, entry.user_id, users),
    });
  });

  router.get("/prompts/:id/edit", requireUser(), (req, res) => {
    const id = ownEntry(req);
    if (id === null) return notFound(res);

    const entry = prompts.findById(id);
    return renderForm(req, res, {
      values: entry,
      action: `/prompts/${entry.public_id}`,
    });
  });

  router.post("/prompts/:id", requireUser(), (req, res) => {
    const id = ownEntry(req);
    if (id === null) return notFound(res);

    const checked = validatePrompt(req.body ?? {}, currentLimits());
    if (!checked.ok) {
      return renderForm(req, res, {
        values: { ...req.body, public_id: req.params.id },
        action: `/prompts/${req.params.id}`,
        error: checked.error,
      });
    }

    prompts.update(id, req.user.id, checked.value);
    return res.redirect("/prompts");
  });

  router.get("/prompts/:id/delete", requireUser(), (req, res) => {
    const id = ownEntry(req);
    if (id === null) return notFound(res);

    const entry = prompts.findById(id);
    return res.render("pages/confirm-delete", {
      ...shell(req),
      heading: "Delete this saved prompt?",
      consequence:
        "The saved prompt is removed. Reviews made from it are not touched - they keep their own copy of the text and stay in your history; they simply stop being listed here.",
      subject: entry.name,
      action: `/prompts/${entry.public_id}/delete`,
      cancel: "/prompts",
    });
  });

  router.post("/prompts/:id/delete", requireUser(), (req, res) => {
    const id = ownEntry(req);
    if (id === null) return notFound(res);

    if (!confirmed(req))
      return res.redirect(`/prompts/${req.params.id}/delete`);

    prompts.deletePrompt(id, req.user.id);
    return res.redirect("/prompts");
  });

  return router;
}
