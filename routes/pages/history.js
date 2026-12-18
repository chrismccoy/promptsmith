import { Router } from "express";
import { requireUser, notFound, confirmed } from "../guards.js";
import { mayRead } from "../../domain/ownership.js";
import { ownedId } from "../owned.js";
import {
  parseSlug,
  parseCriteria,
  parsePage,
  criteriaPath,
  pathCriteria,
} from "../parse.js";
import { FILTERABLE_GRADES, FILTERABLE_TIERS } from "../../domain/search.js";
import { CONFIRM_PREVIEW_CHARS } from "../../domain/previews.js";

export function createHistoryRouter({ repository, settings }) {
  const router = Router();

  function actOn(req, { includeTrashed = false } = {}) {
    return ownedId(req.params.id, {
      resolve: repository.findIdByPublicId,
      ownerOf: (id) => repository.findOwnerId(id, { includeTrashed }),
      allows: (ownerId) => mayRead(req.user, ownerId),
    });
  }

  function renderListing(req, res, { base, template, trashed, query }) {
    const page = parsePage(query.page);
    const pageSize = settings.get("items_per_page");
    const criteria = parseCriteria(query);
    const scoped = { userId: req.user.id, ...criteria };

    const countRows = trashed
      ? repository.countTrashed
      : repository.countEvaluations;
    const listRows = trashed
      ? repository.listTrashed
      : repository.listEvaluations;

    const counts = req.counts();
    const total = countRows(scoped);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const scope = { ...scoped, limit: pageSize, offset: (page - 1) * pageSize };

    return res.render(template, {
      ...req.shell(),
      evaluations: listRows(scope),
      total,
      page,
      pages,
      criteria,
      pageLink: (number) => criteriaPath(base, criteria, number),
      grades: FILTERABLE_GRADES,
      tiers: FILTERABLE_TIERS,
      totalUnfiltered: trashed ? counts.trash : counts.history,
    });
  }

  function listing(base, template, trashed) {
    router.get(base, requireUser(), (req, res) => {
      const asked = Object.keys(req.query).length > 0;
      if (asked) {
        const criteria = parseCriteria(req.query);
        return res.redirect(
          criteriaPath(base, criteria, parsePage(req.query.page)),
        );
      }
      return renderListing(req, res, { base, template, trashed, query: {} });
    });

    router.get(`${base}/*filters`, requireUser(), (req, res) => {
      const segments = [].concat(req.params.filters ?? []);
      const query = pathCriteria(segments);
      if (!query) return notFound(res);

      return renderListing(req, res, { base, template, trashed, query });
    });
  }

  listing("/history", "pages/history", false);
  listing("/trash", "pages/trash", true);

  router.get("/e/:id/delete", requireUser(), (req, res) => {
    const id = actOn(req);
    if (id === null) return notFound(res);

    const doomed = repository.findEvaluation(id);
    if (!doomed) return notFound(res);

    return res.render("pages/confirm-delete", {
      ...req.shell({ active: "history" }),
      heading: "Move this to the trash?",
      consequence:
        "It leaves your history and any share link it had stops working. You can restore it from the trash, though a revoked share link never works again.",
      subject: doomed.prompt.slice(0, CONFIRM_PREVIEW_CHARS),
      action: `/e/${doomed.public_id}/delete`,
      cancel: req.query.from === "review" ? "/review/history" : "/history",
      verb: "Yes, move it to the trash",
      reversible: true,
      from: req.query.from === "review" ? "review" : "",
    });
  });

  router.post("/e/:id/delete", requireUser(), (req, res) => {
    const id = actOn(req);
    if (id === null) return notFound(res);

    if (!confirmed(req)) {
      const from = req.body?.from === "review" ? "?from=review" : "";
      return res.redirect(`/e/${req.params.id}/delete${from}`);
    }

    repository.trashEvaluation(id);
    return res.redirect(
      req.body?.from === "review" ? "/review/history" : "/history",
    );
  });

  router.post("/e/:id/restore", requireUser(), (req, res) => {
    const id = actOn(req, { includeTrashed: true });
    if (id === null) return notFound(res);

    repository.restoreEvaluation(id);
    return res.redirect("/trash");
  });

  router.get("/e/:id/purge", requireUser(), (req, res) => {
    const id = actOn(req, { includeTrashed: true });
    if (id === null) return notFound(res);

    const doomed = repository.findTrashed(id);
    if (!doomed) return notFound(res);

    return res.render("pages/confirm-delete", {
      ...req.shell({ active: "trash" }),
      heading: "Delete this permanently?",
      consequence:
        "The review, its scores and the prompt it was made from are removed for good. The credit it cost is not returned.",
      subject: doomed.prompt.slice(0, CONFIRM_PREVIEW_CHARS),
      action: `/e/${doomed.public_id}/purge`,
      cancel: "/trash",
    });
  });

  router.post("/e/:id/purge", requireUser(), (req, res) => {
    const id = actOn(req, { includeTrashed: true });
    if (id === null) return notFound(res);
    if (!confirmed(req)) return res.redirect(`/e/${req.params.id}/purge`);

    if (!repository.purgeEvaluation(id)) return notFound(res);
    return res.redirect("/trash");
  });

  return router;
}
