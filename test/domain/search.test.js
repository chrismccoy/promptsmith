import test from "node:test";
import assert from "node:assert/strict";
import {
  likePattern,
  FILTERABLE_GRADES,
  FILTERABLE_TIERS,
} from "../../domain/search.js";

test("a term matches anywhere in the text", () => {
  assert.equal(likePattern("agent"), "%agent%");
});

test("nothing typed is not a search", () => {
  for (const nothing of ["", "   ", null, undefined]) {
    assert.equal(likePattern(nothing), null, JSON.stringify(nothing));
  }
});

test("surrounding whitespace is not part of the term", () => {
  assert.equal(likePattern("  agent  "), "%agent%");
});

test("a wildcard typed by a user is a literal, not a wildcard", () => {
  assert.equal(likePattern("100%"), "%100\\%%");
  assert.equal(likePattern("a_b"), "%a\\_b%");
  assert.equal(likePattern("back\\slash"), "%back\\\\slash%");
});

test("a term made only of wildcards still matches literally", () => {
  assert.equal(
    likePattern("%"),
    "%\\%%",
    "a search for a percent sign finds percent signs",
  );
});

test("the filterable sets come from the taxonomy, not a second list", () => {
  assert.deepEqual([...FILTERABLE_GRADES], ["A", "B", "C", "D", "F"]);
  assert.deepEqual(
    [...FILTERABLE_TIERS],
    ["Novice", "Intermediate", "Advanced", "Expert"],
  );
});
