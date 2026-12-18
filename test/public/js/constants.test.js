import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../../helpers/browser-modules.js";
import {
  DIMENSION_KEYS,
  TIERS,
  TIER_BANDS,
  NOT_APPLICABLE_LEVEL,
} from "../../../domain/taxonomy.js";
import { STRUCTURAL_RISK_KINDS } from "../../../domain/model-output.js";

const constants = await loadModule("constants");

test("every tier the server can send has a style and a blurb", () => {
  for (const tier of TIERS) {
    assert.ok(constants.TIER_CLASS[tier], `${tier} needs a family class`);
    assert.ok(constants.LEVEL_BLURBS[tier], `${tier} needs a blurb`);
    assert.ok(constants.PALETTE_TOKENS[tier], `${tier} needs a palette entry`);
  }
  assert.ok(
    constants.TIER_CLASS["N/A"],
    "N/A is a level the UI must style too",
  );
  assert.ok(constants.PALETTE_TOKENS["N/A"]);
});

test("the client and server agree on the not-applicable level", () => {
  assert.equal(
    constants.NOT_APPLICABLE,
    NOT_APPLICABLE_LEVEL,
    "the level the server sends must be the level the client styles and filters on",
  );
  assert.ok(
    constants.TIER_CLASS[NOT_APPLICABLE_LEVEL],
    "and it must have a style",
  );
  assert.ok(
    constants.PALETTE_TOKENS[NOT_APPLICABLE_LEVEL],
    "and a chart colour",
  );
});

test("the client tier order matches the server tier order", () => {
  assert.deepEqual([...constants.TIER_ORDER], TIERS);
  assert.deepEqual(
    [...constants.DEFAULT_TIER_BANDS].map((band) => band.tier),
    TIER_BANDS.map((band) => band.tier),
  );
  assert.deepEqual(
    [...constants.DEFAULT_TIER_BANDS].map((band) => band.label),
    TIER_BANDS.map((band) => band.label),
    "the offline fallback must not disagree with the bands the server publishes",
  );
});

test("the client dimension list matches the server list, key for key and in order", () => {
  assert.deepEqual(
    [...constants.DIMENSIONS].map((d) => d.key),
    DIMENSION_KEYS,
    "the intake copy and the chart labels are keyed off this, so order matters",
  );
  for (const dimension of [...constants.DIMENSIONS]) {
    assert.ok(
      dimension.short,
      `${dimension.key} needs a short name for the chart`,
    );
    assert.ok(
      dimension.title,
      `${dimension.key} needs a title for the intake list`,
    );
    assert.ok(dimension.blurb, `${dimension.key} needs intake copy`);
  }
});

test("short names are derived from the one dimension list, not kept beside it", () => {
  assert.deepEqual(
    Object.keys(constants.SHORT_NAMES),
    [...constants.DIMENSIONS].map((d) => d.key),
  );
  assert.equal(
    Object.keys(constants.SHORT_NAMES).length,
    DIMENSION_KEYS.length,
  );
});

test("every structural risk kind the schema accepts has a display label", () => {
  for (const kind of STRUCTURAL_RISK_KINDS) {
    assert.ok(constants.STRUCTURAL_RISK_LABEL[kind], `${kind} needs a label`);
  }
});

test("every nav entry names an icon that exists", () => {
  for (const [, , iconName] of [
    ...constants.NAV_INPUT,
    ...constants.NAV_RESULTS,
  ]) {
    assert.ok(constants.ICONS[iconName], `unknown icon "${iconName}"`);
  }
});

test("icon paths are non-empty path data, not markup", () => {
  for (const [name, d] of Object.entries(constants.ICONS)) {
    assert.match(d, /^M/, `${name} should be SVG path data`);
    assert.ok(!d.includes("<"), `${name} must be path data, not an element`);
  }
});

test("palette tokens resolve from the stylesheet and fall back when unset", () => {
  const resolved = constants.resolvePalette(constants.PALETTE_TOKENS, (name) =>
    name === "green" ? "#00ff00" : "",
  );
  assert.equal(resolved.Expert.face, "#00ff00", "a defined token wins");
  assert.equal(resolved.Expert.edge, "#2C8B41", "an unset token falls back");
  assert.equal(resolved.Novice.face, "#EF6B5C");
});

test("the flat chart-ink map resolves the same way", () => {
  const ink = constants.resolveTokenMap(constants.CHART_INK_TOKENS, () => "");
  assert.equal(ink.grid, "#EFE7D9");
  assert.equal(ink.gaugeEmpty, "#E5DBC8");
  assert.equal(typeof ink.label, "string");
});

test("scores always render to one decimal", () => {
  assert.equal(constants.formatScore(8), "8.0");
  assert.equal(constants.formatScore(8.44), "8.4");
  assert.equal(constants.formatScore(10), "10.0");
});

test("a missing dependency is a load error, not an undefined property", async () => {
  const { loadModule } = await import("../../helpers/browser-modules.js");
  await assert.rejects(
    () => loadModule("not-a-module"),
    /Cannot find module|ERR_MODULE_NOT_FOUND/,
  );
});
