import test from "node:test";
import assert from "node:assert/strict";
import * as taxonomy from "../../domain/taxonomy.js";
import * as grading from "../../domain/grading.js";
import * as contract from "../../domain/contract.js";
import * as modelOutput from "../../domain/model-output.js";
import * as settings from "../../domain/settings.js";
import * as settingsForm from "../../domain/settings-form.js";
import * as models from "../../domain/models.js";
import * as credits from "../../domain/credits.js";
import * as giftCodes from "../../domain/gift-codes.js";
import * as investigations from "../../domain/investigations.js";
import * as submissions from "../../domain/submissions.js";
import * as content from "../../domain/content/index.js";
import * as contentFields from "../../domain/content/fields.js";

const MODULES = {
  taxonomy,
  grading,
  contract,
  "model-output": modelOutput,
  settings,
  "settings-form": settingsForm,
  models,
  credits,
  "gift-codes": giftCodes,
  investigations,
  submissions,
  content,
  "content-fields": contentFields,
};

function isData(value) {
  if (typeof value !== "object" || value === null) return false;
  return !("safeParse" in value);
}

test("every object and array the domain exports is frozen", () => {
  const mutable = [];

  for (const [name, module] of Object.entries(MODULES)) {
    for (const [key, value] of Object.entries(module)) {
      if (!isData(value)) continue;
      if (!Object.isFrozen(value)) mutable.push(`${name}.${key}`);
    }
  }

  assert.deepEqual(
    mutable,
    [],
    "these are shared by reference and can be changed",
  );
});

test("the scoring vocabulary is frozen a level down as well", () => {
  for (const dimension of taxonomy.DIMENSIONS) {
    assert.ok(Object.isFrozen(dimension), `${dimension.key} is mutable`);
    assert.ok(
      Object.isFrozen(dimension.criteria),
      `${dimension.key} criteria are mutable`,
    );
  }
  for (const band of taxonomy.TIER_BANDS) {
    assert.ok(Object.isFrozen(band), `${band.tier} is mutable`);
  }
  for (const threshold of grading.GRADE_THRESHOLDS) {
    assert.ok(
      Object.isFrozen(threshold),
      `grade ${threshold.grade} is mutable`,
    );
  }
});

test("freezing is what stops a reader changing the scale", () => {
  assert.throws(() => {
    taxonomy.TIER_BANDS[0].min = 99;
  }, TypeError);

  assert.equal(taxonomy.TIER_BANDS[0].min, 1);
});
