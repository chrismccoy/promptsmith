import { Router } from "express";
import { requireAdmin } from "../guards.js";

export function createAdminDashboardRouter({ users, credits, repository }) {
  const router = Router();

  router.use("/admin", requireAdmin());

  router.get("/admin", (req, res) => {
    res.render("pages/admin", {
      ...req.shell(),
      accounts: users.roleCounts(),
      ledger: credits.ledgerSiteTotals(),
      activity: repository.evaluationSiteTotals(),
    });
  });

  return router;
}
