import { Router } from "express";
import { requireAdmin, notFound, confirmed } from "../guards.js";
import {
  validateGiftCode,
  normaliseCode,
  GRANT_KINDS,
} from "../../domain/gift-codes.js";
import { isUniqueViolation } from "../../lib/errors.js";

const DUPLICATE = "A code with that text already exists.";
const IN_USE =
  "That code has been redeemed, so it cannot be deleted. Switch it off instead.";

export function createAdminGiftCodesRouter({ giftCodes }) {
  const router = Router();

  router.use("/admin/gift-codes", requireAdmin());

  function shell(req, extra = {}) {
    return req.shell({ active: "gift-codes", ...extra });
  }

  function renderList(req, res, { error = null } = {}) {
    return res.status(200).render("pages/admin-gift-codes", {
      ...shell(req),
      codes: giftCodes.listCodes(),
      error,
    });
  }

  function renderForm(req, res, { values, editing, error = null }) {
    return res.status(200).render("pages/admin-gift-code-form", {
      ...shell(req),
      values,
      editing,
      kinds: GRANT_KINDS,
      error,
    });
  }

  router.get("/admin/gift-codes", (req, res) => renderList(req, res));

  router.get("/admin/gift-codes/new", (req, res) =>
    renderForm(req, res, {
      editing: false,
      values: {
        code: "",
        grant_kind: "credits",
        grant_amount: "",
        max_redemptions: "",
        expires_at: "",
        enabled: true,
      },
    }),
  );

  router.post("/admin/gift-codes", (req, res) => {
    const checked = validateGiftCode(req.body ?? {});
    if (!checked.ok) {
      return renderForm(req, res, {
        editing: false,
        values: req.body ?? {},
        error: checked.error,
      });
    }

    try {
      giftCodes.create(checked.value, req.user.id);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return renderForm(req, res, {
        editing: false,
        values: req.body ?? {},
        error: DUPLICATE,
      });
    }
    return res.redirect("/admin/gift-codes");
  });

  router.get("/admin/gift-codes/:code", (req, res) => {
    const code = normaliseCode(req.params.code);
    const found = giftCodes.findByCode(code);
    if (!found) return notFound(res);

    return res.status(200).render("pages/admin-gift-code", {
      ...shell(req),
      code: found,
      redemptions: giftCodes.redemptionsOf(code),
    });
  });

  router.get("/admin/gift-codes/:code/edit", (req, res) => {
    const found = giftCodes.findByCode(normaliseCode(req.params.code));
    if (!found) return notFound(res);

    return renderForm(req, res, {
      editing: true,
      values: {
        code: found.code,
        grant_kind: found.grant_kind,
        grant_amount: found.grant_amount,
        max_redemptions: found.max_redemptions ?? "",
        expires_at: found.expires_at ? found.expires_at.slice(0, 10) : "",
        enabled: found.disabled_at === null,
      },
    });
  });

  router.post("/admin/gift-codes/:code", (req, res) => {
    const code = normaliseCode(req.params.code);
    if (!giftCodes.findByCode(code)) return notFound(res);

    const checked = validateGiftCode({ ...req.body, code });
    if (!checked.ok) {
      return renderForm(req, res, {
        editing: true,
        values: { ...(req.body ?? {}), code },
        error: checked.error,
      });
    }

    giftCodes.update(code, checked.value);
    return res.redirect("/admin/gift-codes");
  });

  router.get("/admin/gift-codes/:code/delete", (req, res) => {
    const found = giftCodes.findByCode(normaliseCode(req.params.code));
    if (!found) return notFound(res);

    return res.render("pages/confirm-delete", {
      ...shell(req),
      heading: "Delete this gift code?",
      consequence:
        "The code stops existing and could be created again by anyone. This is only possible while nobody has redeemed it - once somebody has, switch it off instead, so the record of who used it survives.",
      subject: found.code,
      action: `/admin/gift-codes/${found.code}/delete`,
      cancel: "/admin/gift-codes",
    });
  });

  router.post("/admin/gift-codes/:code/delete", (req, res) => {
    const code = normaliseCode(req.params.code);
    if (!giftCodes.findByCode(code)) return notFound(res);

    if (!confirmed(req))
      return res.redirect(`/admin/gift-codes/${code}/delete`);

    if (!giftCodes.deleteCode(code))
      return renderList(req, res, { error: IN_USE });

    return res.redirect("/admin/gift-codes");
  });

  return router;
}
