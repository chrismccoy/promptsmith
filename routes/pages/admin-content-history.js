import { Router } from "express";
import { requireAdmin, notFound, confirmed } from "../guards.js";
import { CONTENT_KEYS } from "../../domain/content/index.js";
import {
  documentCounts,
  CONTENT_PAGE_NAMES,
} from "../../domain/content/fields.js";

export function createAdminContentHistoryRouter({ content }) {
  const router = Router();

  router.use("/admin/content", requireAdmin());

  router.param("key", (req, res, next, key) =>
    CONTENT_KEYS.includes(key) ? next() : notFound(res),
  );

  router.get("/admin/content/:key/history", (req, res) => {
    const key = req.params.key;
    const current = content.read(key);

    return res.status(200).render("pages/admin-content-history", {
      ...req.shell({ active: "content" }),
      contentKey: key,
      pageName: CONTENT_PAGE_NAMES[key],
      revisions: content.revisions(key).map((revision) => ({
        ...revision,
        counts: documentCounts(key, revision.value),
      })),
      current,
      currentCounts: documentCounts(key, current),
    });
  });

  router.get("/admin/content/:key/restore/:id", (req, res) => {
    const found = revisionOf(req);
    if (!found) return notFound(res);

    return res.status(200).render("pages/admin-content-restore", {
      ...req.shell({ active: "content" }),
      contentKey: req.params.key,
      pageName: CONTENT_PAGE_NAMES[req.params.key],
      revision: found,
      counts: documentCounts(req.params.key, found.value),
      action: `/admin/content/${req.params.key}/restore/${found.id}`,
      cancel: `/admin/content/${req.params.key}/history`,
    });
  });

  router.post("/admin/content/:key/restore/:id", (req, res) => {
    const found = revisionOf(req);
    if (!found) return notFound(res);

    if (!confirmed(req)) {
      return res.redirect(
        `/admin/content/${req.params.key}/restore/${found.id}`,
      );
    }

    content.restore(found.id, { by: req.user.id });
    return res.redirect(`/admin/content/${req.params.key}/history`);
  });

  function revisionOf(req) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return null;

    return (
      content
        .revisions(req.params.key)
        .find((revision) => revision.id === id) ?? null
    );
  }

  return router;
}
