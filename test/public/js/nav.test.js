import test from "node:test";
import assert from "node:assert/strict";
import { loadModuleWithDocument } from "../../helpers/browser-modules.js";

const nav = await loadModuleWithDocument("nav");

const at = (id, top) => ({ id, top });

test("the last section whose top has passed the band is the current one", () => {
  const sections = [at("a", -500), at("b", -100), at("c", 400)];
  assert.equal(
    nav.currentSectionId(sections, { band: 200, atBottom: false }),
    "b",
  );
});

test("before any section reaches the band, the first stays current", () => {
  const sections = [at("a", 300), at("b", 900)];
  assert.equal(
    nav.currentSectionId(sections, { band: 200, atBottom: false }),
    "a",
  );
});

test("at the bottom of the page the last section wins regardless of position", () => {
  const sections = [at("a", -900), at("b", -400), at("c", -50)];
  assert.equal(
    nav.currentSectionId(sections, { band: 200, atBottom: true }),
    "c",
  );
});

test("an empty section list has no current section", () => {
  assert.equal(nav.currentSectionId([], { band: 200, atBottom: false }), null);
  assert.equal(nav.currentSectionId([], { band: 200, atBottom: true }), null);
});

test("a section exactly on the band counts as reached", () => {
  assert.equal(
    nav.currentSectionId([at("a", -10), at("b", 200)], {
      band: 200,
      atBottom: false,
    }),
    "b",
  );
});
