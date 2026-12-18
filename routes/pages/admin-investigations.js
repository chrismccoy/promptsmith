import { Router } from "express";
import { requireAdmin } from "../guards.js";
import { parsePage } from "../parse.js";

export function createAdminInvestigationsRouter({ investigations, settings }) {
  const router = Router();

  router.use("/admin/investigations", requireAdmin());

  router.get("/admin/investigations", (req, res) => {
    const perPage = settings.all().items_per_page;
    const pages = Math.max(1, Math.ceil(investigations.countAll() / perPage));
    const page = Math.min(parsePage(req.query.page), pages);
    return res.status(200).render("pages/admin-investigations", {
      ...req.shell({ active: "investigations" }),
      rows: investigations.listAll({
        limit: perPage,
        offset: (page - 1) * perPage,
      }),
      page,
      pages,
      pageLink: (n) =>
        n > 1 ? `/admin/investigations?page=${n}` : "/admin/investigations",
    });
  });

  return router;
}
