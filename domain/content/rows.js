import { listField } from "./fields.js";
import { COUNT, at } from "./paths.js";

function rowsOf(field, list, values, count) {
  return Array.from({ length: count }, (unused, index) => {
    const row = {};
    for (const [name, value] of Object.entries(values)) {
      const prefix = `${list}.${index}.`;
      if (name.startsWith(prefix)) row[name.slice(prefix.length)] = value;
    }
    return row;
  });
}
function withRows(list, values, rows) {
  const rewritten = {};
  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith(`${list}.`)) rewritten[name] = value;
  }
  rewritten[at(list, COUNT)] = String(rows.length);
  rows.forEach((row, index) => {
    for (const [name, value] of Object.entries(row)) {
      if (value !== undefined) rewritten[`${list}.${index}.${name}`] = value;
    }
  });
  return rewritten;
}
export function withRowAdded(key, values, list) {
  const field = listField(key, list);
  if (!field || field.ops !== "full") return null;

  const count = Number(values[at(list, COUNT)]);
  if (!Number.isInteger(count) || count < 0 || count >= field.max) return null;

  const rows = rowsOf(field, list, values, count);
  const blank = {};
  for (const item of field.item) {
    if (item.kind === "boolean") continue;
    blank[item.name] =
      item.blank ?? (item.kind === "select" ? item.options[0] : "");
  }
  return withRows(list, values, [...rows, blank]);
}
export function withRowRemoved(key, values, list, index) {
  const field = listField(key, list);
  if (!field || field.ops !== "full") return null;

  const count = Number(values[at(list, COUNT)]);
  if (!Number.isInteger(count) || count <= field.min) return null;
  if (!Number.isInteger(index) || index < 0 || index >= count) return null;

  const rows = rowsOf(field, list, values, count).filter(
    (row, position) => position !== index,
  );
  const moved = withRows(list, values, rows);

  if (field.choose) {
    const chosen = Number(values[at(list, "chosen")]);
    moved[at(list, "chosen")] =
      chosen === index || !Number.isInteger(chosen)
        ? "0"
        : String(chosen > index ? chosen - 1 : chosen);
  }
  return moved;
}
export function withRowMoved(key, values, list, index, direction) {
  const field = listField(key, list);
  if (!field || field.ops === "fixed") return null;

  const count = Number(values[at(list, COUNT)]);
  if (!Number.isInteger(count) || !Number.isInteger(index)) return null;

  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || index >= count || target < 0 || target >= count)
    return values;

  const rows = rowsOf(field, list, values, count);
  [rows[index], rows[target]] = [rows[target], rows[index]];
  const moved = withRows(list, values, rows);

  if (field.choose) {
    const chosen = Number(values[at(list, "chosen")]);
    if (chosen === index) moved[at(list, "chosen")] = String(target);
    else if (chosen === target) moved[at(list, "chosen")] = String(index);
  }
  return moved;
}
