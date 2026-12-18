import { Router } from "express";
import { requireUser, notFound, readCookie } from "../guards.js";
import { HELD_COOKIE } from "./public.js";
import { mayRead } from "../../domain/ownership.js";
import { ownedId } from "../owned.js";
import { railScore } from "../../domain/rail-score.js";
import { compareEvaluations } from "../../domain/revisions.js";
import { embedJson } from "../../lib/embed-json.js";

export function createEvaluationPagesRouter({
  repository,
  credits,
  prompts,
  heldPrompts,
  settings,
}) {
  const router = Router();

  function revisionTarget(req) {
    if (req.query.revise === undefined) return { status: "none" };

    const id = ownedId(req.query.revise, {
      resolve: repository.findIdByPublicId,
      ownerOf: repository.findOwnerId,
      allows: (ownerId) => ownerId === req.user.id,
    });
    if (id === null) return { status: "refused" };

    const parent = repository.findEvaluation(id);
    if (!parent) return { status: "refused" };

    return {
      status: "found",
      parent: { publicId: parent.public_id, prompt: parent.prompt },
    };
  }

  router.get("/review/history", requireUser(), (req, res) => {
    const pageSize = settings.get("items_per_page");
    const asked = Number.parseInt(req.query.page ?? "1", 10);
    const owner = { userId: req.user.id };
    const total = repository.countEvaluations(owner);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page =
      Number.isInteger(asked) && asked >= 1 ? Math.min(asked, pages) : 1;

    return res.status(200).render("pages/history-clay", {
      user: req.user,
      credits: credits.balance(req.user.id),
      evaluations: repository.listEvaluations({
        ...owner,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
      total,
      page,
      pages,
      ...railScore(repository, req.user.id),
    });
  });

  router.get("/review", requireUser(), (req, res) => {
    const asked = revisionTarget(req);
    if (asked.status === "refused") return notFound(res);
    const revising = asked.status === "found" ? asked.parent : null;

    const held = heldPrompts.claim(
      readCookie(req.headers?.cookie, HELD_COOKIE),
    );
    if (held !== null) res.clearCookie(HELD_COOKIE, { path: "/" });

    return res.render("pages/submit", {
      prefill: held,
      user: req.user,
      credits: credits.balance(req.user.id),
      canShare: true,
      revising,
      saved: prompts.listForUser(req.user.id).map((entry) => ({
        public_id: entry.public_id,
        name: entry.name,
      })),
    });
  });

  router.get("/e/:id", requireUser(), (req, res) => {
    const id = ownedId(req.params.id, {
      resolve: repository.findIdByPublicId,
      ownerOf: repository.findOwnerId,
      allows: (ownerId) => mayRead(req.user, ownerId),
    });
    if (id === null) return notFound(res);

    const evaluation = repository.findEvaluation(id);

    const ownerId = repository.findOwnerId(id);
    const { line, truncated } = repository.revisionLine(id, ownerId);
    const children = repository.childrenOf(id, ownerId);
    const parentId = repository.parentIdOf(id);

    const parent =
      parentId === null
        ? null
        : (repository.findEvaluation(parentId) ??
          repository.findTrashed(parentId));

    const revisions =
      line.length > 1 || children.length > 0
        ? {
            line,
            truncated,
            children,
            current: id,
            comparison: parent ? compareEvaluations(evaluation, parent) : null,
          }
        : null;

    return res.render("pages/result", {
      revisions,
      user: req.user,
      credits: credits.balance(req.user.id),
      canShare: true,
      evaluation,
      embedded: embedJson(evaluation),
    });
  });

  return router;
}
