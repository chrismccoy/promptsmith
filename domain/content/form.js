import { validateContent } from "./index.js";
import { CONTENT_FIELDS } from "./fields.js";
import { COUNT, at } from "./paths.js";

export function formFromDocument(key, document) {
  const fields = CONTENT_FIELDS[key];
  if (!fields) throw new Error(`no form for content key "${key}"`);

  const values = {};
  writeFields(fields, document, "", values);
  return values;
}
function writeFields(fields, node, prefix, values) {
  for (const field of fields) {
    const path = at(prefix, field.name);
    const value = node?.[field.name];

    if (field.kind === "group") {
      writeFields(field.fields, value ?? {}, path, values);
    } else if (field.kind === "list") {
      const rows = Array.isArray(value) ? value : [];
      values[at(path, COUNT)] = String(rows.length);
      if (field.choose) {
        values[at(path, "chosen")] = String(
          rows.findIndex((row) => row[field.choose.field]),
        );
      }
      rows.forEach((row, index) =>
        writeFields(field.item, row, `${path}.${index}`, values),
      );
    } else if (field.kind === "price") {
      const cents = Number(value ?? 0);
      values[path] = Number.isFinite(cents) ? toDollars(cents) : "";
    } else if (field.kind === "lines") {
      values[path] = Array.isArray(value)
        ? value.join("\n")
        : String(value ?? "");
    } else if (field.kind === "boolean") {
      if (value) values[path] = "on";
    } else {
      values[path] = String(value ?? "");
    }
  }
}
function text(body, name) {
  return String(body[name] ?? "").trim();
}
function rowCount(raw, field) {
  const count = Number(raw);
  if (!Number.isInteger(count) || count < field.min || count > field.max)
    return null;
  return count;
}
export function contentFromForm(key, body = {}) {
  const fields = CONTENT_FIELDS[key];
  if (!fields) return { ok: false, error: `${key} is not an editable page` };

  const problems = [];
  const document = readFields(fields, body ?? {}, "", problems);
  if (problems.length > 0) return { ok: false, error: problems[0] };

  return validateContent(key, document);
}
function readFields(fields, body, prefix, problems) {
  const node = {};

  for (const field of fields) {
    const path = at(prefix, field.name);

    if (field.kind === "group") {
      node[field.name] = readFields(field.fields, body, path, problems);
      continue;
    }

    if (field.kind === "list") {
      const count = rowCount(body[at(path, COUNT)], field);
      if (count === null) {
        problems.push(`the ${field.label.toLowerCase()} list was not readable`);
        node[field.name] = [];
        continue;
      }
      const chosen = field.choose
        ? String(body[at(path, "chosen")] ?? "")
        : null;
      node[field.name] = Array.from({ length: count }, (unused, index) => {
        const row = readFields(field.item, body, `${path}.${index}`, problems);
        if (field.choose) row[field.choose.field] = chosen === String(index);
        return row;
      });
      continue;
    }

    if (field.kind === "price") {
      const cents = toCents(body[path]);
      if (cents === null) {
        problems.push(
          `${path}: "${text(body, path)}" is not a price in whole dollars and cents`,
        );
      }
      node[field.name] = cents;
      continue;
    }

    if (field.kind === "lines") {
      node[field.name] = String(body[path] ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      continue;
    }

    if (field.kind === "boolean") {
      node[field.name] = body[path] !== undefined;
      continue;
    }

    if (field.kind === "number") {
      const raw = String(body[path] ?? "").trim();
      const number = raw === "" ? Number.NaN : Number(raw);
      node[field.name] = Number.isInteger(number) ? number : Number.NaN;
      continue;
    }

    node[field.name] = text(body, path);
  }

  return node;
}

const DOLLARS = /^\d+(\.\d{1,2})?$/;

export function toCents(dollars) {
  const typed = String(dollars ?? "").trim();
  if (!DOLLARS.test(typed)) return null;
  return Math.round(Number(typed) * 100);
}

export function toDollars(cents) {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
