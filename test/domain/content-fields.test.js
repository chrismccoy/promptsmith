import test from "node:test";
import assert from "node:assert/strict";
import { CONTENT_KEYS, CONTENT_SCHEMAS } from "../../domain/content/index.js";
import {
  CONTENT_FIELDS,
  CONTENT_INTRO_LABELS,
  fieldNames,
  listField,
} from "../../domain/content/fields.js";

test("every content key is described, and nothing else is", () => {
  assert.deepEqual(
    Object.keys(CONTENT_FIELDS).sort(),
    [...CONTENT_KEYS].sort(),
  );
});

test("every described field exists in the schema it describes", () => {
  for (const key of CONTENT_KEYS) {
    assert.deepEqual(
      fieldNames(CONTENT_FIELDS[key]).sort(),
      Object.keys(CONTENT_SCHEMAS[key].shape).sort(),
      key,
    );
  }
});

test("every described field has a label", () => {
  for (const key of CONTENT_KEYS) {
    for (const field of CONTENT_FIELDS[key]) {
      assert.ok(field.label, `${key}.${field.name} has no label`);
      for (const inner of field.item ?? field.fields ?? []) {
        assert.ok(
          inner.label,
          `${key}.${field.name}.${inner.name} has no label`,
        );
      }
    }
  }
});

test("a list says what may be done to it", () => {
  const plans = listField("pricing", "plans");

  assert.equal(plans.ops, "full", "plans are the operator's to add and remove");
  assert.ok(plans.min >= 1 && plans.max <= 12);
  assert.ok(
    plans.item.some((field) => field.kind === "price"),
    "and one of them is money",
  );
});

test("a name that is not a list on that page is not a list", () => {
  assert.equal(listField("pricing", "heading"), undefined);
  assert.equal(listField("pricing", "nonsense"), undefined);
  assert.equal(listField("nonsense", "plans"), undefined);
});

test("every list has both names: one row, and the list itself", () => {
  const lists = [];
  const walk = (fields) => {
    for (const field of fields ?? []) {
      if (field.kind === "list") lists.push(field);
      walk(field.fields ?? field.item);
    }
  };
  for (const key of CONTENT_KEYS) walk(CONTENT_FIELDS[key]);

  assert.ok(lists.length >= 6, "there are lists to check");
  for (const list of lists) {
    assert.ok(list.plural, `${list.name} has no plural`);
    assert.notEqual(
      list.plural,
      list.label,
      `${list.name} names both the same`,
    );
  }
});

test("the first part of each editor says what it holds", () => {
  const labels = CONTENT_KEYS.map((key) => CONTENT_INTRO_LABELS[key]);

  assert.ok(labels.every(Boolean), "every page names its first part");
  assert.equal(
    new Set(labels).size,
    labels.length,
    "and no two say the same thing",
  );
});
