import { CONTENT_FIELDS, CONTENT_INTRO_LABELS } from "./fields.js";
import { COUNT, at } from "./paths.js";

export function formSections(key, values) {
  const fields = CONTENT_FIELDS[key];
  if (!fields) throw new Error(`no form for content key "${key}"`);

  const sections = [];
  const plain = [];

  for (const field of fields) {
    if (field.kind === "group" || field.kind === "list") {
      const part = { slug: field.name, label: field.plural ?? field.label };
      const before = sections.length;
      collect([field], "", values, sections, plain);
      for (let index = before; index < sections.length; index += 1)
        sections[index].part = part;
    } else {
      collect([field], "", values, sections, plain);
    }
  }

  if (plain.length > 0) {
    const label = CONTENT_INTRO_LABELS[key] ?? "The page";
    sections.unshift({
      title: label,
      fields: plain,
      part: { slug: "page", label },
    });
  }
  return sections;
}
export function partsOf(sections) {
  const parts = new Map();
  for (const section of sections) {
    if (section.part && !parts.has(section.part.slug))
      parts.set(section.part.slug, section.part);
  }
  return [...parts.values()];
}
const REQUEST_KEYS = new Set(["confirm", "part", "row", "note"]);

export function carriedFrom(sections, values, slug) {
  const shown = new Set(
    sections
      .filter((section) => section.part?.slug === slug)
      .flatMap((section) => section.fields.map((field) => field.name)),
  );
  return Object.entries(values)
    .filter(
      ([name]) =>
        !shown.has(name) &&
        !name.endsWith(`.${COUNT}`) &&
        !REQUEST_KEYS.has(name),
    )
    .map(([name, value]) => ({ name, value }));
}
function collect(fields, prefix, values, sections, plain) {
  for (const field of fields) {
    const path = at(prefix, field.name);

    if (field.kind === "group") {
      const inner = [];
      const nested = [];
      collect(field.fields, path, values, nested, inner);
      if (inner.length > 0)
        sections.push({ title: field.label, fields: inner });
      sections.push(...nested);
      continue;
    }

    if (field.kind === "list") {
      const count = Number(values[at(path, COUNT)]) || 0;
      for (let index = 0; index < count; index += 1) {
        const rowFields = [];
        collect(field.item, `${path}.${index}`, values, sections, rowFields);
        if (field.choose) {
          rowFields.push({
            name: at(path, "chosen"),
            label: field.choose.label,
            input: "radio",
            value: String(index),
          });
        }
        sections.push({
          title: `${field.label}: ${values[`${path}.${index}.${field.titleField}`] || index + 1}`,
          fields: rowFields,
          list: path,
          index,
          count,
          ops: field.ops,
          canAdd: field.ops === "full" && count < field.max,
          canRemove: field.ops === "full" && count > field.min,
          canMove: field.ops !== "fixed",
        });
      }
      continue;
    }

    plain.push({
      name: path,
      label: field.label,
      input: inputFor(field),
      ...(field.options ? { options: field.options } : {}),
    });
  }
}
function inputFor(field) {
  if (field.kind === "prose" || field.kind === "lines") return "textarea";
  if (field.kind === "price") return "price";
  if (field.kind === "number") return "number";
  if (field.kind === "select") return "select";
  if (field.kind === "boolean") return "checkbox";
  return "text";
}
export function formCounts(key, values) {
  return Object.keys(values)
    .filter((name) => name.endsWith(`.${COUNT}`))
    .sort()
    .map((name) => ({ name, value: values[name] }));
}
export function addableLists(sections) {
  const seen = new Map();
  for (const section of sections) {
    if (!section.canAdd || seen.has(section.list)) continue;
    const label = section.title.split(":")[0];
    seen.set(section.list, {
      list: section.list,
      label,
      help: `A new ${label.toLowerCase()} starts empty, and nothing changes on the page until you save.`,
    });
  }
  return [...seen.values()];
}
