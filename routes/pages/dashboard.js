import { Router } from "express";
import { requireUser } from "../guards.js";

const RECENT = 5;

export function createDashboardRouter({ repository, credits, submissions }) {
  const router = Router();

  router.get("/dashboard", requireUser(), (req, res) => {
    const userId = req.user.id;
    const owner = { userId };

    const counts = req.counts();

    const totals = repository.userTotalsFor(userId) ?? {
      stored: 0,
      trashed: 0,
      lastAt: null,
      averageScore: null,
      tokens: 0,
    };

    return res.status(200).render("pages/dashboard", {
      ...req.shell({ active: "dashboard" }),
      counts,
      totals,
      ledger: credits.ledgerTotalsFor(userId) ?? {
        balance: 0,
        granted: 0,
        used: 0,
        submitted: 0,
      },
      submissionCount: submissions.countForUser(userId),
      recent: repository.listEvaluations({
        ...owner,
        limit: RECENT,
        offset: 0,
      }),
    });
  });

  return router;
}
