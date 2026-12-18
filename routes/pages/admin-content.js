import { Router } from "express";
import { requireAdmin, notFound, confirmed } from "../guards.js";
import { CONTENT_KEYS, CONTENT_LABELS } from "../../domain/content/index.js";
import { CONTENT_PAGE_NAMES } from "../../domain/content/fields.js";
import {
  formFromDocument,
  contentFromForm,
} from "../../domain/content/form.js";
import {
  formSections,
  formCounts,
  partsOf,
  carriedFrom,
  addableLists,
} from "../../domain/content/sections.js";
import {
  withRowAdded,
  withRowRemoved,
  withRowMoved,
} from "../../domain/content/rows.js";
import { publicPage } from "../content-pages.js";

export function createAdminContentRouter({ content, settings }) {
  const router = Router();

  router.use("/admin/content", requireAdmin());

  router.param("key", (req, res, next, key) =>
    CONTENT_KEYS.includes(key) ? next() : notFound(res),
  );

  function shell(req, extra = {}) {
    return req.shell({ active: "content", ...extra });
  }

  function renderEditor(req, res, key, values, error = null, slug = null) {
    const all = formSections(key, values);
    const parts = partsOf(all);
    const part = parts.find((candidate) => candidate.slug === slug) ?? parts[0];
    if (!part) return notFound(res);

    const sections = all.filter((section) => section.part?.slug === part.slug);

    return res.status(200).render("pages/admin-content", {
      ...shell(req),
      contentKey: key,
      pageName: CONTENT_PAGE_NAMES[key],
      sections,
      carried: carriedFrom(all, values, part.slug),
      counts: formCounts(key, values),
      adds: addableLists(sections),
      parts,
      part,
      values,
      error,
    });
  }

  router.get("/admin/content", (req, res) =>
    res.status(200).render("pages/admin-content-list", {
      ...shell(req),
      pages: CONTENT_KEYS.map((key) => ({
        key,
        name: CONTENT_PAGE_NAMES[key],
        labels: CONTENT_LABELS[key],
        revisions: content.revisions(key).length,
      })),
    }),
  );

  router.get("/admin/content/:key", (req, res) => {
    const key = req.params.key;

    return renderEditor(
      req,
      res,
      key,
      formFromDocument(key, content.read(key)),
    );
  });

  router.get("/admin/content/:key/part/:part", (req, res) => {
    const key = req.params.key;

    const values = formFromDocument(key, content.read(key));
    const parts = partsOf(formSections(key, values));
    if (!parts.some((part) => part.slug === req.params.part))
      return notFound(res);

    if (parts[0]?.slug === req.params.part)
      return res.redirect(`/admin/content/${key}`);

    return renderEditor(req, res, key, values, null, req.params.part);
  });

  router.post("/admin/content/:key", (req, res) => {
    const key = req.params.key;

    const body = req.body ?? {};
    const checked = contentFromForm(key, body);
    if (!checked.ok)
      return renderEditor(req, res, key, body, checked.error, partOf(body));

    content.write(key, checked.value, {
      note: noteFrom(body),
      by: req.user.id,
    });
    const part = partOf(body);
    return res.redirect(
      part ? `/admin/content/${key}/part/${part}` : `/admin/content/${key}`,
    );
  });

  router.post("/admin/content/:key/preview", (req, res) => {
    const key = req.params.key;

    const body = req.body ?? {};
    const checked = contentFromForm(key, body);
    if (!checked.ok)
      return renderEditor(req, res, key, body, checked.error, partOf(body));

    const rendered = publicPage(key, checked.value, {
      maxPromptChars: settings.get("max_prompt_chars"),
    });
    if (!rendered) {
      return res
        .status(200)
        .render("pages/404", { notFound: checked.value, signedIn: true });
    }

    return res.status(200).render(rendered.template, {
      user: null,
      active: key,
      indexable: false,
      ...rendered.locals,
    });
  });

  router.post("/admin/content/:key/edit", (req, res) => {
    const key = req.params.key;

    return renderEditor(
      req,
      res,
      key,
      req.body ?? {},
      null,
      partOf(req.body ?? {}),
    );
  });

  function rowFrom(body) {
    const [list = "", index = "", direction = ""] = String(
      body?.row ?? "",
    ).split(":");
    return {
      list,
      index: Number(index),
      direction: direction === "up" ? "up" : "down",
    };
  }

  router.post("/admin/content/:key/rows/add", (req, res) => {
    const key = req.params.key;

    const values = req.body ?? {};
    const added = withRowAdded(key, values, rowFrom(values).list);
    if (!added) return notFound(res);

    return renderEditor(req, res, key, added, null, partOf(values));
  });

  router.post("/admin/content/:key/rows/move", (req, res) => {
    const key = req.params.key;

    const values = req.body ?? {};
    const { list, index, direction } = rowFrom(values);
    const moved = withRowMoved(key, values, list, index, direction);
    if (!moved) return notFound(res);

    return renderEditor(req, res, key, moved, null, partOf(values));
  });

  router.post("/admin/content/:key/rows/remove", (req, res) => {
    const key = req.params.key;

    const values = req.body ?? {};
    const { list, index } = rowFrom(values);
    const remaining = withRowRemoved(key, values, list, index);
    if (remaining === null) return notFound(res);

    if (!confirmed(req)) {
      const section = formSections(key, values).find(
        (candidate) => candidate.list === list && candidate.index === index,
      );
      return res.status(200).render("pages/admin-content-remove-row", {
        ...shell(req),
        contentKey: key,
        kind: (section?.title ?? "row").split(":")[0].toLowerCase(),
        name: section?.title ?? `row ${index + 1}`,
        values,
        action: `/admin/content/${key}/rows/remove`,
        list,
        index,
      });
    }

    return renderEditor(req, res, key, remaining, null, partOf(values));
  });

  function partOf(body) {
    const part = String(body?.part ?? "").trim();
    return part || null;
  }

  function noteFrom(body) {
    const note = String(body.note ?? "")
      .trim()
      .slice(0, 200);
    return note || null;
  }

  return router;
}
