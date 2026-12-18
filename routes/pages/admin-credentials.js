import { Router } from "express";
import { requireAdmin, notFound } from "../guards.js";
import { parseId } from "../parse.js";

export function createAdminCredentialsRouter({
  users,
  passwordTokens,
  notify,
}) {
  const router = Router();

  router.use("/admin/users", requireAdmin());

  function issueLink(kind) {
    return async (req, res) => {
      const id = parseId(req.params.id);
      if (id === null || !users.findById(id)) return notFound(res);

      passwordTokens.revokeFor(id);
      const token = passwordTokens.mint(id, kind);
      const sent = await (kind === "invite"
        ? notify.invited(id, { token, invitedBy: req.user.email })
        : notify.passwordReset(id, { token }));
      return res.redirect(
        sent ? `/admin/users/${id}` : `/admin/users/${id}?mail=unsent`,
      );
    };
  }

  router.post("/admin/users/:id/invite", issueLink("invite"));
  router.post("/admin/users/:id/reset", issueLink("reset"));

  return router;
}
