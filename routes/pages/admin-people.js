import { Router } from "express";
import { requireAdmin, notFound, confirmed } from "../guards.js";
import { parseId, publicOrigin } from "../parse.js";
import { likePattern } from "../../domain/search.js";
import { MIN_PASSWORD_LENGTH } from "../../domain/policy.js";
import {
  INVESTIGATION_CATEGORIES,
  validateInvestigation,
} from "../../domain/investigations.js";
import { personRow } from "../people-row.js";
import { isUniqueViolation } from "../../lib/errors.js";
import { z } from "zod";

const MAIL_UNSENT =
  "The link was created, but its email was not sent (mail is off or failed). Pass on the link below.";

const emailSchema = z.email();

export function createAdminPeopleRouter({
  users,
  credits,
  repository,
  prompts,
  auth,
  passwordTokens,
  notify,
  investigations,
  config,
}) {
  const router = Router();

  router.use("/admin/users", requireAdmin());

  function withFigures(person) {
    return personRow(person, {
      ledger: credits.ledgerTotalsFor(person.id),
      activity: repository.userTotalsFor(person.id),
      link: passwordTokens.outstandingLink(person.id),
    });
  }

  function renderPerson(req, res, id, { error = null } = {}) {
    const person = users.findById(id);
    if (!person) return notFound(res);

    return res.status(200).render("pages/admin-user", {
      ...req.shell(),
      person: {
        ...withFigures(person),
        promptCount: prompts.countForUser(person.id),
      },
      categories: INVESTIGATION_CATEGORIES,
      adminCount: users.countAdmins(),
      minPassword: MIN_PASSWORD_LENGTH,
      publicUrl: publicOrigin(req, config),
      error,
    });
  }

  function renderPeople(req, res, { error = null } = {}) {
    const ledger = credits.ledgerTotals();
    const activity = repository.userTotals();
    const q = String(req.query?.q ?? "").trim();
    const people = users.listUsers({ search: likePattern(q) });

    return res.status(200).render("pages/admin-users", {
      ...req.shell(),
      q,
      totalAccounts: users.roleCounts().total,
      people: people.map((person) =>
        personRow(person, {
          ledger: ledger.get(person.id),
          activity: activity.get(person.id),
          link: passwordTokens.outstandingLink(person.id),
        }),
      ),
      adminCount: users.countAdmins(),
      minPassword: MIN_PASSWORD_LENGTH,
      publicUrl: publicOrigin(req, config),
      error,
    });
  }

  router.get("/admin/users", (req, res) => renderPeople(req, res));

  router.get("/admin/users/:id", (req, res) => {
    const id = parseId(req.params.id);
    if (id === null) return notFound(res);
    return renderPerson(req, res, id, {
      error: req.query.mail === "unsent" ? MAIL_UNSENT : null,
    });
  });

  router.post("/admin/users", async (req, res) => {
    const email = String(req.body?.email ?? "").trim();
    const role = String(req.body?.role ?? "user");

    if (role !== "user" && role !== "admin") {
      return renderPeople(req, res, {
        error: "Choose a role of user or admin.",
      });
    }
    if (!emailSchema.safeParse(email).success) {
      return renderPeople(req, res, { error: "Enter a valid email address." });
    }

    let account;
    try {
      account = await auth.invite({ email, role });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return renderPeople(req, res, {
        error: "That email already has an account.",
      });
    }

    const token = passwordTokens.mint(account.id, "invite");
    const sent = await notify.invited(account.id, {
      token,
      invitedBy: req.user.email,
    });
    return res.redirect(
      sent ? "/admin/users" : `/admin/users/${account.id}?mail=unsent`,
    );
  });

  router.post("/admin/users/:id/credits", (req, res) => {
    const id = parseId(req.params.id);
    if (id === null || !users.findById(id)) return notFound(res);

    const amount = Number(req.body?.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return renderPerson(req, res, id, {
        error: "A grant must be a whole number above zero.",
      });
    }

    credits.grant(id, amount, "admin_grant");
    return res.redirect(`/admin/users/${id}`);
  });

  router.get("/admin/users/:id/delete", (req, res) => {
    const id = parseId(req.params.id);
    const person = id === null ? undefined : users.findById(id);
    if (!person) return notFound(res);

    if (person.role === "admin" && users.countAdmins() <= 1) {
      return renderPerson(req, res, id, {
        error: "That is the last admin, so it cannot be deleted.",
      });
    }

    return res.render("pages/confirm-delete", {
      ...req.shell(),
      active: "people",
      heading: "Delete this account?",
      consequence:
        "The account and every review it owns are removed, including anything in its trash. Its ledger history goes with it. Nothing here can be recovered.",
      subject: person.email,
      action: `/admin/users/${id}/delete`,
      cancel: `/admin/users/${id}`,
    });
  });

  router.post("/admin/users/:id/balance", (req, res) => {
    const id = parseId(req.params.id);
    if (id === null || !users.findById(id)) return notFound(res);

    const target = Number(req.body?.target);
    if (!Number.isSafeInteger(target) || target < 0) {
      return renderPerson(req, res, id, {
        error: "A balance must be a whole number, zero or above.",
      });
    }

    const delta = target - credits.balance(id);
    if (delta === 0) return res.redirect(`/admin/users/${id}`);

    try {
      credits.adjust(id, delta, String(req.body?.note ?? "").trim() || null);
    } catch (error) {
      return renderPerson(req, res, id, {
        error: `That balance could not be set: ${error.message}`,
      });
    }
    return res.redirect(`/admin/users/${id}`);
  });

  router.post("/admin/users/:id/investigate", (req, res) => {
    const id = parseId(req.params.id);
    if (id === null || !users.findById(id)) return notFound(res);

    const checked = validateInvestigation(req.body ?? {}, {
      subjectId: id,
      openerId: req.user.id,
    });
    if (!checked.ok)
      return renderPerson(req, res, id, { error: checked.error });

    investigations.open({
      subjectId: id,
      openedBy: req.user.id,
      category: checked.value.category,
      note: checked.value.note,
      hours: checked.value.hours,
    });
    return res.redirect(`/admin/users/${id}`);
  });

  router.post("/admin/users/:id/delete", (req, res) => {
    const id = parseId(req.params.id);
    const person = id === null ? undefined : users.findById(id);
    if (!person) return notFound(res);

    if (person.role === "admin" && users.countAdmins() <= 1) {
      return renderPerson(req, res, id, {
        error: "That is the last admin, so it cannot be deleted.",
      });
    }

    if (!confirmed(req)) return res.redirect(`/admin/users/${id}/delete`);

    users.deleteUser(id);
    return res.redirect("/admin/users");
  });

  return router;
}
