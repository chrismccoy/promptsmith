import { Router } from "express";
import { requireAdmin, notFound } from "../guards.js";
import {
  SETTING_SCHEMAS,
  SETTING_INPUTS,
  readSettingField,
} from "../../domain/settings.js";
import {
  SETTING_LABELS,
  SETTING_GROUPS,
  carriedSettings,
} from "../../domain/settings-form.js";

export function createAdminSettingsRouter({ settings, mailer, config }) {
  const router = Router();

  router.use("/admin/settings", requireAdmin());
  router.use("/admin/maintenance", requireAdmin());

  function renderSettings(
    req,
    res,
    group,
    { error = null } = {},
    values = null,
  ) {
    const shown = values ?? settings.all();
    return res.status(200).render("pages/admin-settings", {
      ...req.shell(),
      values: shown,
      group,
      carried: carriedSettings(shown, group.key),
      keys: Object.keys(SETTING_SCHEMAS).filter(
        (key) => SETTING_LABELS[key].group === group.key,
      ),
      inputs: SETTING_INPUTS,
      labels: SETTING_LABELS,
      groups: SETTING_GROUPS,
      mail: {
        transport: mailer.describe(),
        enabled: config.mail.enabled,
        credentials: shown.mail_credentials,
        publicUrl: config.publicUrl,
      },
      error,
    });
  }

  function groupFor(slug) {
    if (!slug) return SETTING_GROUPS[0];
    return SETTING_GROUPS.find((candidate) => candidate.key === slug);
  }

  router.get("/admin/settings", (req, res) =>
    renderSettings(req, res, SETTING_GROUPS[0]),
  );

  router.get("/admin/settings/:group", (req, res) => {
    const group = groupFor(req.params.group);
    if (!group) return notFound(res);
    return renderSettings(req, res, group);
  });

  router.post("/admin/settings", (req, res) => {
    const body = req.body ?? {};
    const group = groupFor(body.group) ?? SETTING_GROUPS[0];

    const saved = settings.setAll(body, req.user.id);
    if (!saved.ok) {
      return renderSettings(
        req,
        res,
        group,
        { error: saved.error },
        postedValues(body),
      );
    }

    return res.redirect(
      group === SETTING_GROUPS[0]
        ? "/admin/settings"
        : `/admin/settings/${group.key}`,
    );
  });

  router.post("/admin/maintenance", (req, res) => {
    settings.set(
      "maintenance_mode",
      String(req.body?.on) === "true",
      req.user.id,
    );
    return res.redirect(
      sameHostPath(req, req.get("referer")) ?? "/admin/settings",
    );
  });

  return router;
}

function postedValues(body) {
  const values = {};
  for (const key of Object.keys(SETTING_SCHEMAS)) {
    values[key] =
      SETTING_INPUTS[key] === "boolean"
        ? readSettingField(key, body)
        : (body[key] ?? "");
  }
  return values;
}

function sameHostPath(req, url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.host !== req.get("host")) return null;
    if (parsed.pathname.startsWith("//")) return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}
